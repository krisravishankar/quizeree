/**
 * Leaderboard test for issue #9 — runs against the real Neon database via the
 * actual exported serverless handler (same pattern as scoring.test.ts).
 *
 * Scenario (13 participants > 10, three questions, varied AND tied scores):
 *   - 8 "H" participants answer all three questions correctly,
 *   - 5 "L" participants answer only question 1 correctly,
 *   - "H0" is the uniquely fastest correct responder on every question, so it
 *     earns the fastest bonus three times (score 33); the other seven H sit at
 *     30 (a 7-way tie); the five L sit at 10 (a 5-way tie).
 *
 * Because ranks are dense/shared, the OLD leaderboard (rank <= 10) would return
 * all 13 rows, worst-first. The fixed GetLeaderboard must:
 *   - return EXACTLY 10 rows (cap holds despite tied ranks),
 *   - order best-score-first,
 *   - break score ties deterministically by earliest correct activity, then
 *     name. Response createdOnUtc timestamps are seeded so that, within the
 *     30-point tie, H2 has an EARLIER first-correct time than H1 even though the
 *     name "H1" sorts before "H2" — proving the tiebreak is firstCorrectAt, not
 *     name.
 *
 * Expected top-10 order: H0, H2, H1, H3, H4, H5, H6, H7, L0, L1.
 * (L2, L3, L4 are correctly dropped by the cap.)
 *
 * All rows created here are removed in a finally block.
 *
 * Run: DATABASE_URL must be set (loaded from api/.env below).
 *   npx tsx leaderboard.test.ts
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

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ok: ${message}`);
}

const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const roomCode = `T9${suffix}`.slice(0, 40);

// Deterministic base for seeded response timestamps (well in the past).
const BASE_MS = Date.UTC(2020, 0, 1, 0, 0, 0);

/**
 * Per-participant plan. `timeIndex` drives the seeded first-correct timestamp
 * (earlier timeIndex => earlier correct activity). Note H2's timeIndex (1) is
 * earlier than H1's (2): a name-based tiebreak would order H1 first, but the
 * correct firstCorrectAt tiebreak orders H2 first.
 */
interface Plan {
  label: string;
  name: string;
  timeIndex: number;
  correctQuestionIdx: number[]; // which of the 3 questions answered correctly
}

const plans: Plan[] = [
  { label: 'H0', timeIndex: 0, correctQuestionIdx: [0, 1, 2] },
  { label: 'H1', timeIndex: 2, correctQuestionIdx: [0, 1, 2] },
  { label: 'H2', timeIndex: 1, correctQuestionIdx: [0, 1, 2] },
  { label: 'H3', timeIndex: 3, correctQuestionIdx: [0, 1, 2] },
  { label: 'H4', timeIndex: 4, correctQuestionIdx: [0, 1, 2] },
  { label: 'H5', timeIndex: 5, correctQuestionIdx: [0, 1, 2] },
  { label: 'H6', timeIndex: 6, correctQuestionIdx: [0, 1, 2] },
  { label: 'H7', timeIndex: 7, correctQuestionIdx: [0, 1, 2] },
  { label: 'L0', timeIndex: 8, correctQuestionIdx: [0] },
  { label: 'L1', timeIndex: 9, correctQuestionIdx: [0] },
  { label: 'L2', timeIndex: 10, correctQuestionIdx: [0] },
  { label: 'L3', timeIndex: 11, correctQuestionIdx: [0] },
  { label: 'L4', timeIndex: 12, correctQuestionIdx: [0] },
].map((p) => ({ ...p, name: `${p.label}-${suffix}` }));

const EXPECTED_ORDER = [
  'H0',
  'H2',
  'H1',
  'H3',
  'H4',
  'H5',
  'H6',
  'H7',
  'L0',
  'L1',
];

let roomId: number | undefined;
const questionIds: number[] = [];
const answerIds: number[] = [];
const participantIds: number[] = [];

try {
  console.log(`Setting up room ${roomCode} with ${plans.length} participants ...`);

  const [room] = await db
    .insert(quizRooms)
    .values({
      name: `leaderboard-test-${suffix}`,
      roomCode,
      adminCode: '0000',
      startedAtUtc: new Date(),
    })
    .returning();
  roomId = room.id;

  // Three questions, each with a correct answer "A" and a wrong answer "B".
  const correctAnswerIds: number[] = [];
  for (let q = 0; q < 3; q += 1) {
    const [question] = await db
      .insert(questions)
      .values({ questionText: `Q${q + 1}?`, quizRoomId: roomId })
      .returning();
    questionIds.push(question.id);

    const [correct] = await db
      .insert(answers)
      .values({ answerText: 'A', questionId: question.id })
      .returning();
    const [wrong] = await db
      .insert(answers)
      .values({ answerText: 'B', questionId: question.id })
      .returning();
    answerIds.push(correct.id, wrong.id);
    correctAnswerIds.push(correct.id);

    await db
      .update(questions)
      .set({ correctAnswerId: correct.id })
      .where(eq(questions.id, question.id));
  }

  // Insert participants and their correct responses.
  const idByLabel = new Map<string, number>();
  for (const plan of plans) {
    const [participant] = await db
      .insert(participants)
      .values({ name: plan.name, quizRoomId: roomId })
      .returning();
    participantIds.push(participant.id);
    idByLabel.set(plan.label, participant.id);

    for (const q of plan.correctQuestionIdx) {
      // Seeded createdOnUtc: earlier timeIndex => earlier first-correct time.
      // Question 0 is each participant's earliest, so firstCorrectAt tracks
      // timeIndex. H0 is uniquely fastest (responseTime 1) on every question.
      const createdOnUtc = new Date(BASE_MS + (plan.timeIndex * 10 + q) * 1000);
      const responseTime = plan.label === 'H0' ? 1 : 1000 + plan.timeIndex * 10 + q;
      await db.insert(responses).values({
        questionId: questionIds[q],
        answerId: correctAnswerIds[q],
        participantId: participant.id,
        responseTime,
        createdOnUtc,
      });
    }
  }

  console.log('Invoking StopQuiz via the real handler ...');
  const stopRes = mockRes();
  await handler(mockReq('POST', `/api/quizrooms/${roomCode}/stopquiz`), stopRes.res);
  assert(
    stopRes.statusCode === 200,
    `StopQuiz responded 200 (got ${stopRes.statusCode})`,
  );

  // Sanity: confirm the seeded scores (33 for H0, 30 for other H, 10 for L).
  const scored = await db
    .select({ id: participants.id, name: participants.name, score: participants.score })
    .from(participants)
    .where(inArray(participants.id, participantIds));
  const scoreByLabel = new Map<string, number>();
  for (const p of scored) {
    const label = p.name.split('-')[0];
    scoreByLabel.set(label, p.score);
  }
  console.log(
    'Scores:',
    [...scoreByLabel.entries()].map(([l, s]) => `${l}=${s}`).join(', '),
  );
  assert(scoreByLabel.get('H0') === 33, `H0 = 33 (got ${scoreByLabel.get('H0')})`);
  for (const l of ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7']) {
    assert(scoreByLabel.get(l) === 30, `${l} = 30 (got ${scoreByLabel.get(l)})`);
  }
  for (const l of ['L0', 'L1', 'L2', 'L3', 'L4']) {
    assert(scoreByLabel.get(l) === 10, `${l} = 10 (got ${scoreByLabel.get(l)})`);
  }

  console.log('Invoking GetLeaderboard via the real handler ...');
  const lbRes = mockRes();
  await handler(
    mockReq('GET', `/api/quizrooms/${roomCode}/getleaderboard`),
    lbRes.res,
  );
  assert(
    lbRes.statusCode === 200,
    `GetLeaderboard responded 200 (got ${lbRes.statusCode})`,
  );

  const board = lbRes.jsonBody as { name: string; score: number; rank: number }[];
  assert(Array.isArray(board), 'leaderboard is an array');

  // 1) Cap: exactly 10 rows even though 13 participants share only 3 ranks.
  assert(participantIds.length === 13, `seeded 13 participants (got ${participantIds.length})`);
  assert(board.length === 10, `exactly 10 rows returned (got ${board.length})`);

  // 2) Shape: every row carries name/score/rank as the frontend expects.
  assert(
    board.every(
      (r) => typeof r.name === 'string' && typeof r.score === 'number' && typeof r.rank === 'number',
    ),
    'every row has string name, number score, number rank',
  );

  // 3) Best-first: scores are non-increasing down the list.
  const nonIncreasing = board.every(
    (r, i) => i === 0 || board[i - 1].score >= r.score,
  );
  assert(nonIncreasing, 'scores are non-increasing (best-score-first)');
  assert(board[0].score === 33, `top row is the 33-point leader (got ${board[0].score})`);

  // 4) Deterministic order incl. the firstCorrectAt tiebreak (H2 before H1).
  const actualLabels = board.map((r) => r.name.split('-')[0]);
  console.log('Leaderboard order:', actualLabels.join(', '));
  assert(
    JSON.stringify(actualLabels) === JSON.stringify(EXPECTED_ORDER),
    `order is ${EXPECTED_ORDER.join(', ')} (got ${actualLabels.join(', ')})`,
  );
  const h2 = actualLabels.indexOf('H2');
  const h1 = actualLabels.indexOf('H1');
  assert(
    h2 >= 0 && h1 >= 0 && h2 < h1,
    'tie broken by earliest correct activity, not name (H2 before H1)',
  );

  // 5) Cap drops the lowest tie members (L2/L3/L4 excluded).
  assert(
    !actualLabels.some((l) => ['L2', 'L3', 'L4'].includes(l)),
    'L2/L3/L4 excluded by the top-10 cap',
  );

  console.log('\nPASS: leaderboard returns exactly the top 10, best-first, deterministic.');
} catch (err) {
  console.error('\nTEST FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  console.log('Cleaning up test rows ...');
  try {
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
    }
    if (answerIds.length) {
      await db.delete(answers).where(inArray(answers.id, answerIds));
    }
    if (participantIds.length) {
      await db
        .delete(participants)
        .where(inArray(participants.id, participantIds));
    }
    if (questionIds.length) {
      await db.delete(questions).where(inArray(questions.id, questionIds));
    }
    if (roomId !== undefined) {
      await db.delete(quizRooms).where(eq(quizRooms.id, roomId));
    }
    console.log('Cleanup done.');
  } catch (cleanupErr) {
    console.error(
      'Cleanup error:',
      cleanupErr instanceof Error ? cleanupErr.message : cleanupErr,
    );
  }
}
