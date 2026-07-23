/**
 * End-to-end flow test for issue #11 — drives the ENTIRE game lifecycle through
 * the real exported serverless handler (no direct table writes for the flow
 * itself), against the real Neon database. This is the authoritative E2E for the
 * app because the live deployment is behind Vercel Deployment Protection (SSO).
 *
 * Two full flows are exercised end to end:
 *
 *   A) self_paced       Create -> PostQuestion x2 -> PostParticipant (12) ->
 *                       StartQuiz -> PostResponse (per participant/question) ->
 *                       StopQuiz -> GetLeaderboard -> GetParticipantResult ->
 *                       GetSolution.
 *
 *   B) creator_controlled  Create -> PostQuestion x2 -> PostParticipant (3) ->
 *                       StartQuiz -> AdvanceQuestion (null->0->1, admin-guarded)
 *                       -> PostResponse -> StopQuiz -> GetLeaderboard ->
 *                       GetParticipantResult -> GetSolution.
 *
 * Assertions cover the two behaviours issue #11 must confirm end to end:
 *   - the +1 fastest-correct bonus (a correct answer scores 10; the fastest
 *     correct response to a question scores 11),
 *   - the top-10, best-score-first leaderboard (flow A seeds 12 participants so
 *     the LIMIT 10 cap is observable), plus the row shape the frontend expects.
 *
 * Everything created here is removed in a finally block (per room).
 *
 * Run: DATABASE_URL must be set (loaded from api/.env below).
 *   npx tsx e2e.test.ts
 */
import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(here, '.env') });

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set (expected in api/.env).');
  process.exit(1);
}

// Import AFTER env is loaded — db/client.ts reads DATABASE_URL at module init.
const { db } = await import('./db/client');
const { quizRooms, questions, answers, participants, responses } = await import(
  './db/schema'
);
const { eq, inArray } = await import('drizzle-orm');
const handlerModule = await import('./[[...route]]');
const handler = handlerModule.default;

// --- Minimal VercelRequest/VercelResponse doubles ---------------------------

function mockReq(method: string, url: string, body: unknown = {}) {
  return { method, url, body } as unknown as import('@vercel/node').VercelRequest;
}

interface MockRes {
  statusCode: number;
  jsonBody: unknown;
  res: import('@vercel/node').VercelResponse;
}

function mockRes(): MockRes {
  const state: MockRes = { statusCode: 0, jsonBody: undefined } as MockRes;
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(body: unknown) {
      state.jsonBody = body;
      return res;
    },
    send() {
      return res;
    },
  };
  state.res = res as unknown as import('@vercel/node').VercelResponse;
  return state;
}

/** Invoke the handler and return { status, body } for one request. */
async function call(
  method: string,
  url: string,
  body: unknown = {},
): Promise<{ status: number; body: unknown }> {
  const rs = mockRes();
  await handler(mockReq(method, url, body), rs.res);
  return { status: rs.statusCode, body: rs.jsonBody };
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ok: ${message}`);
}

/** FK-safe teardown of everything belonging to a room. */
async function cleanupRoom(roomId: number): Promise<void> {
  const qs = await db
    .select({ id: questions.id })
    .from(questions)
    .where(eq(questions.quizRoomId, roomId));
  const questionIds = qs.map((q) => q.id);
  const ps = await db
    .select({ id: participants.id })
    .from(participants)
    .where(eq(participants.quizRoomId, roomId));
  const participantIds = ps.map((p) => p.id);

  if (participantIds.length) {
    await db
      .delete(responses)
      .where(inArray(responses.participantId, participantIds));
  }
  if (questionIds.length) {
    await db
      .update(questions)
      .set({ correctAnswerId: null })
      .where(inArray(questions.id, questionIds));
    await db.delete(answers).where(inArray(answers.questionId, questionIds));
  }
  if (participantIds.length) {
    await db
      .delete(participants)
      .where(inArray(participants.id, participantIds));
  }
  if (questionIds.length) {
    await db.delete(questions).where(inArray(questions.id, questionIds));
  }
  await db.delete(quizRooms).where(eq(quizRooms.id, roomId));
}

// Shapes returned by the handlers we consume.
interface CreatedRoom {
  id: number;
  roomCode: string;
  adminCode: string;
  timerMode: string;
  questionDurationSeconds: number;
}
interface CreatedQuestion {
  id: number;
  questionText: string;
  correctAnswerId: number | null;
}
interface LeaderboardRow {
  name: string;
  score: number;
  rank: number;
}
interface ParticipantResult {
  score: number;
  rank: number;
}
interface SolutionRow {
  questionText: string;
  selectedAnswerText: string | null;
  correctAnswerText: string | null;
  score: number;
}

/**
 * Create a question via PostQuestion and return its id plus the ids of its
 * correct and first wrong answers. We read the answer ids back from the DB
 * because PostQuestion returns only the question (mirroring the frontend, which
 * re-fetches answers via GetQuizRoomFor*). This is inspection, not flow setup.
 */
async function postQuestion(
  roomCode: string,
  text: string,
): Promise<{ questionId: number; correctAnswerId: number; wrongAnswerId: number }> {
  const r = await call('POST', `/api/questions/${roomCode}/postquestion`, {
    questionText: text,
    answers: [
      { answerText: `${text} — right`, isCorrect: true },
      { answerText: `${text} — wrong`, isCorrect: false },
    ],
  });
  assert(r.status === 200, `PostQuestion "${text}" -> 200 (got ${r.status})`);
  const q = r.body as CreatedQuestion;
  assert(
    typeof q.id === 'number' && q.correctAnswerId !== null,
    `PostQuestion persisted a correct answer (id=${q.id}, correct=${q.correctAnswerId})`,
  );
  const ans = await db
    .select({ id: answers.id })
    .from(answers)
    .where(eq(answers.questionId, q.id));
  const wrongId = ans.map((a) => a.id).find((id) => id !== q.correctAnswerId);
  return {
    questionId: q.id,
    correctAnswerId: q.correctAnswerId as number,
    wrongAnswerId: wrongId as number,
  };
}

const createdRoomIds: number[] = [];

try {
  // =========================================================================
  // FLOW A — self_paced, 12 participants (exercises the top-10 cap).
  // =========================================================================
  console.log('\n=== FLOW A: self_paced ===');

  const createA = await call('POST', '/api/quizrooms/Create', {
    timerMode: 'self_paced',
  });
  assert(createA.status === 200, `Create(self_paced) -> 200 (got ${createA.status})`);
  const roomA = createA.body as CreatedRoom;
  createdRoomIds.push(roomA.id);
  const codeA = roomA.roomCode;
  assert(
    roomA.timerMode === 'self_paced',
    `room A timerMode=self_paced (got ${roomA.timerMode})`,
  );
  console.log(`  room A ${codeA}`);

  // Two questions.
  const qA1 = await postQuestion(codeA, 'A-Q1');
  const qA2 = await postQuestion(codeA, 'A-Q2');

  // 12 participants: 8 "high" answer both questions correctly, 4 "low" answer
  // only Q1 correctly. "P00" is the uniquely fastest correct responder on BOTH
  // questions, so it earns the +1 bonus twice (score 22); the other 7 high sit
  // at 20; the 4 low sit at 10.
  const HIGH = 8;
  const LOW = 4;
  const TOTAL = HIGH + LOW;
  const names: string[] = [];
  for (let i = 0; i < TOTAL; i += 1) {
    const name = `P${String(i).padStart(2, '0')}-${roomA.roomCode}`;
    names.push(name);
    const pr = await call('POST', `/api/participants/${codeA}/postparticipant`, {
      name,
    });
    assert(pr.status === 200, `join ${name} -> 200 (got ${pr.status})`);
    assert(pr.body !== 'exists', `join ${name} was a fresh insert`);
  }
  // Duplicate-name join is rejected with the sentinel 'exists'.
  const dup = await call('POST', `/api/participants/${codeA}/postparticipant`, {
    name: names[0],
  });
  assert(dup.body === 'exists', 'duplicate-name join returns "exists"');

  // Start the quiz (self_paced): startedAtUtc is required by GetSolution.
  const startA = await call('POST', `/api/quizrooms/${codeA}/startquiz`);
  assert(startA.status === 200, `StartQuiz(A) -> 200 (got ${startA.status})`);
  const activeA = await call('GET', `/api/quizrooms/${codeA}/isquizactive`);
  assert(activeA.body === true, 'IsQuizActive(A) true after StartQuiz');

  // Responses. P00 answers in 1ms (fastest on every question). Everyone else
  // gets a distinct, larger responseTime so P00 is the unique minimum.
  for (let i = 0; i < TOTAL; i += 1) {
    const name = names[i];
    const isP00 = i === 0;
    const t1 = isP00 ? 1 : 1000 + i;
    // All 12 answer Q1 correctly.
    const rq1 = await call(
      'POST',
      `/api/responses/${codeA}/${name}/postresponse`,
      { questionId: qA1.questionId, answerId: qA1.correctAnswerId, responseTime: t1 },
    );
    assert(rq1.status === 200, `PostResponse ${name} Q1 -> 200 (got ${rq1.status})`);
    // Only the 8 high answer Q2 correctly.
    if (i < HIGH) {
      const t2 = isP00 ? 1 : 2000 + i;
      const rq2 = await call(
        'POST',
        `/api/responses/${codeA}/${name}/postresponse`,
        { questionId: qA2.questionId, answerId: qA2.correctAnswerId, responseTime: t2 },
      );
      assert(rq2.status === 200, `PostResponse ${name} Q2 -> 200 (got ${rq2.status})`);
    }
  }
  // Duplicate response for the same (participant, question) is ignored.
  await call('POST', `/api/responses/${codeA}/${names[1]}/postresponse`, {
    questionId: qA1.questionId,
    answerId: qA1.wrongAnswerId,
    responseTime: 9,
  });

  // Stop -> scores.
  const stopA = await call('POST', `/api/quizrooms/${codeA}/stopquiz`);
  assert(stopA.status === 200, `StopQuiz(A) -> 200 (got ${stopA.status})`);

  // GetLeaderboard: exactly 10 rows (12 seeded), best-first, right shape.
  const lbA = await call('GET', `/api/quizrooms/${codeA}/getleaderboard`);
  assert(lbA.status === 200, `GetLeaderboard(A) -> 200 (got ${lbA.status})`);
  const boardA = lbA.body as LeaderboardRow[];
  assert(Array.isArray(boardA), 'leaderboard A is an array');
  assert(boardA.length === 10, `top-10 cap: exactly 10 rows from 12 (got ${boardA.length})`);
  assert(
    boardA.every(
      (r) =>
        typeof r.name === 'string' &&
        typeof r.score === 'number' &&
        typeof r.rank === 'number',
    ),
    'every leaderboard row has string name, number score, number rank',
  );
  const nonIncreasingA = boardA.every(
    (r, i) => i === 0 || boardA[i - 1].score >= r.score,
  );
  assert(nonIncreasingA, 'leaderboard A best-score-first (non-increasing)');
  assert(
    boardA[0].name === names[0] && boardA[0].score === 22,
    `top of board is P00 with 22 (fastest bonus x2) (got ${boardA[0].name}=${boardA[0].score})`,
  );
  assert(boardA[0].rank === 1, `P00 rank is 1 (got ${boardA[0].rank})`);
  // The 4 low participants (score 10) cannot all fit; at least the 8 high do.
  assert(
    boardA.filter((r) => r.score === 20).length === HIGH - 1,
    `seven 20-point participants present (got ${boardA.filter((r) => r.score === 20).length})`,
  );

  // GetParticipantResult: the fastest bonus is visible per participant.
  const resP00 = (
    await call('GET', `/api/quizrooms/${codeA}/${names[0]}/getparticipantresult`)
  ).body as ParticipantResult;
  assert(resP00.score === 22, `P00 result score = 22 (got ${resP00.score})`);
  assert(resP00.rank === 1, `P00 result rank = 1 (got ${resP00.rank})`);
  const resHigh = (
    await call('GET', `/api/quizrooms/${codeA}/${names[1]}/getparticipantresult`)
  ).body as ParticipantResult;
  assert(resHigh.score === 20, `a non-fastest high scores 20 (10+10) (got ${resHigh.score})`);
  const resLow = (
    await call('GET', `/api/quizrooms/${codeA}/${names[HIGH]}/getparticipantresult`)
  ).body as ParticipantResult;
  assert(resLow.score === 10, `a low participant scores 10 (got ${resLow.score})`);

  // GetSolution: per-response scores prove correct=10 vs fastest-correct=11.
  const solP00 = (
    await call('GET', `/api/quizrooms/${codeA}/${names[0]}/getsolution`)
  ).body as SolutionRow[];
  assert(solP00.length === 2, `P00 solution has 2 questions (got ${solP00.length})`);
  assert(
    solP00.every((s) => s.selectedAnswerText === s.correctAnswerText),
    'P00 selected the correct answer on every question',
  );
  assert(
    solP00.every((s) => s.score === 11),
    `P00 scored 11 on each question (fastest-correct = 11) (got ${solP00.map((s) => s.score).join(',')})`,
  );
  const solHigh = (
    await call('GET', `/api/quizrooms/${codeA}/${names[1]}/getsolution`)
  ).body as SolutionRow[];
  assert(
    solHigh.every((s) => s.score === 10),
    `a non-fastest high scored 10 per correct answer (got ${solHigh.map((s) => s.score).join(',')})`,
  );
  console.log('  FLOW A passed.');

  // =========================================================================
  // FLOW B — creator_controlled, admin-guarded AdvanceQuestion.
  // =========================================================================
  console.log('\n=== FLOW B: creator_controlled ===');

  const createB = await call('POST', '/api/quizrooms/Create', {
    timerMode: 'creator_controlled',
    questionDurationSeconds: 20,
  });
  assert(createB.status === 200, `Create(creator_controlled) -> 200 (got ${createB.status})`);
  const roomB = createB.body as CreatedRoom;
  createdRoomIds.push(roomB.id);
  const codeB = roomB.roomCode;
  const adminB = roomB.adminCode;
  assert(
    roomB.timerMode === 'creator_controlled',
    `room B timerMode=creator_controlled (got ${roomB.timerMode})`,
  );
  assert(
    roomB.questionDurationSeconds === 20,
    `room B questionDurationSeconds=20 (got ${roomB.questionDurationSeconds})`,
  );
  console.log(`  room B ${codeB} (admin ${adminB})`);

  const qB1 = await postQuestion(codeB, 'B-Q1');
  const qB2 = await postQuestion(codeB, 'B-Q2');

  // Three participants; "Xavier" is fastest on both questions.
  const bNames = [`Xavier-${codeB}`, `Yvonne-${codeB}`, `Zoe-${codeB}`];
  for (const name of bNames) {
    const pr = await call('POST', `/api/participants/${codeB}/postparticipant`, {
      name,
    });
    assert(pr.status === 200, `join ${name} -> 200 (got ${pr.status})`);
  }

  const startB = await call('POST', `/api/quizrooms/${codeB}/startquiz`);
  assert(startB.status === 200, `StartQuiz(B) -> 200 (got ${startB.status})`);

  // AdvanceQuestion: wrong admin code is rejected (403) and does not advance.
  const badAdv = await call('POST', `/api/quizrooms/${codeB}/advancequestion`, {
    adminCode: `${adminB}-wrong`,
  });
  assert(badAdv.status === 403, `AdvanceQuestion wrong admin -> 403 (got ${badAdv.status})`);

  // Correct admin code advances null -> 0, then 0 -> 1.
  const adv0 = await call('POST', `/api/quizrooms/${codeB}/advancequestion`, {
    adminCode: adminB,
  });
  assert(adv0.status === 200, `AdvanceQuestion #1 -> 200 (got ${adv0.status})`);
  assert(
    (adv0.body as { currentQuestionIndex: number }).currentQuestionIndex === 0,
    'AdvanceQuestion #1 moved index null -> 0',
  );
  const adv1 = await call('POST', `/api/quizrooms/${codeB}/advancequestion`, {
    adminCode: adminB,
  });
  assert(
    (adv1.body as { currentQuestionIndex: number }).currentQuestionIndex === 1,
    'AdvanceQuestion #2 moved index 0 -> 1',
  );
  const stateB = await call('GET', `/api/quizrooms/${codeB}/getroomstate`);
  assert(
    (stateB.body as { currentQuestionIndex: number }).currentQuestionIndex === 1,
    'GetRoomState reflects index 1 (wrong-admin attempt did not advance)',
  );

  // Responses: all three answer both questions correctly; Xavier fastest.
  for (let i = 0; i < bNames.length; i += 1) {
    const name = bNames[i];
    const fast = i === 0;
    await call('POST', `/api/responses/${codeB}/${name}/postresponse`, {
      questionId: qB1.questionId,
      answerId: qB1.correctAnswerId,
      responseTime: fast ? 1 : 500 + i,
    });
    await call('POST', `/api/responses/${codeB}/${name}/postresponse`, {
      questionId: qB2.questionId,
      answerId: qB2.correctAnswerId,
      responseTime: fast ? 1 : 900 + i,
    });
  }

  const stopB = await call('POST', `/api/quizrooms/${codeB}/stopquiz`);
  assert(stopB.status === 200, `StopQuiz(B) -> 200 (got ${stopB.status})`);

  const lbB = (await call('GET', `/api/quizrooms/${codeB}/getleaderboard`))
    .body as LeaderboardRow[];
  assert(lbB.length === 3, `leaderboard B has 3 rows (got ${lbB.length})`);
  assert(
    lbB[0].name === bNames[0] && lbB[0].score === 22,
    `Xavier tops board with 22 (11+11) (got ${lbB[0].name}=${lbB[0].score})`,
  );
  assert(
    lbB.every((r, i) => i === 0 || lbB[i - 1].score >= r.score),
    'leaderboard B best-score-first',
  );

  const resX = (
    await call('GET', `/api/quizrooms/${codeB}/${bNames[0]}/getparticipantresult`)
  ).body as ParticipantResult;
  assert(resX.score === 22, `Xavier result = 22 (got ${resX.score})`);
  const resY = (
    await call('GET', `/api/quizrooms/${codeB}/${bNames[1]}/getparticipantresult`)
  ).body as ParticipantResult;
  assert(resY.score === 20, `Yvonne result = 20 (correct, not fastest) (got ${resY.score})`);

  const solX = (
    await call('GET', `/api/quizrooms/${codeB}/${bNames[0]}/getsolution`)
  ).body as SolutionRow[];
  assert(
    solX.every((s) => s.score === 11),
    `Xavier scored 11 on each question (got ${solX.map((s) => s.score).join(',')})`,
  );
  const solY = (
    await call('GET', `/api/quizrooms/${codeB}/${bNames[1]}/getsolution`)
  ).body as SolutionRow[];
  assert(
    solY.every((s) => s.score === 10),
    `Yvonne scored 10 on each question (got ${solY.map((s) => s.score).join(',')})`,
  );
  console.log('  FLOW B passed.');

  console.log('\nPASS: full self_paced + creator_controlled flows, +1 fastest bonus, top-10 leaderboard.');
} catch (err) {
  console.error('\nTEST FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  console.log('Cleaning up test rows ...');
  for (const roomId of createdRoomIds) {
    try {
      await cleanupRoom(roomId);
    } catch (cleanupErr) {
      console.error(
        `Cleanup error (room ${roomId}):`,
        cleanupErr instanceof Error ? cleanupErr.message : cleanupErr,
      );
    }
  }
  console.log('Cleanup done.');
}
