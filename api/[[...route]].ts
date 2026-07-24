import type { VercelRequest, VercelResponse } from '@vercel/node';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './db/client.js';
import {
  answers,
  participants,
  questions,
  quizRooms,
  responses,
} from './db/schema.js';

/**
 * Catch-all serverless function that ports the original .NET Web API
 * controllers (QuizRooms, Questions, Participants, Responses) to Node +
 * Drizzle over Neon.
 *
 * The .NET routing was case-INSENSITIVE, and the React frontend mixes casing
 * freely (`quizrooms` and `QuizRooms`, `startquiz` and `StartQuiz`,
 * `postResponse`, `PostParticipant`, ...). We reproduce that by matching the
 * static path segments case-insensitively while preserving the *raw* case of
 * captured parameters (roomCode / username / adminCode). This matters because
 * the ported queries mirror the .NET string comparisons exactly — some are
 * case-sensitive (`RoomCode == roomCode`) and some are not
 * (`RoomCode.ToLower() == roomCode.ToLower()`).
 *
 * `api/health.ts` and `api/db-check.ts` remain separate static functions and
 * take precedence over this catch-all on Vercel.
 */

/** Points awarded for any correct answer. */
const POINTS = 10;

/**
 * Extra points for the fastest correct response to a question (issue #8).
 * A correct answer scores POINTS (10); the fastest correct response earns an
 * additional FASTEST_BONUS (1), for 11 total — deliberately distinct from the
 * base points so the two rewards can be tuned independently.
 */
const FASTEST_BONUS = 1;

// --- small response helpers -------------------------------------------------

function sendJson(res: VercelResponse, status: number, body: unknown): void {
  res.status(status).json(body);
}

function sendEmpty(res: VercelResponse, status: number): void {
  res.status(status).send('');
}

// --- utilities --------------------------------------------------------------

function randomString(length: number, numeric = false): string {
  const chars = numeric
    ? '0123456789'
    : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

type QuizRoomRow = typeof quizRooms.$inferSelect;

/** Shape returned to the frontend for a quiz room (mirrors QuizRoomDto). */
function toQuizRoomDto(room: QuizRoomRow): {
  id: number;
  name: string;
  roomCode: string;
  adminCode: string | null;
  startedAtUtc: Date | null;
  stoppedAtUtc: Date | null;
  isReady: boolean;
} {
  return {
    id: room.id,
    name: room.name,
    roomCode: room.roomCode,
    adminCode: room.adminCode,
    startedAtUtc: room.startedAtUtc,
    stoppedAtUtc: room.stoppedAtUtc,
    isReady: room.isReady,
  };
}

async function findRoomByCodeExact(
  roomCode: string,
): Promise<QuizRoomRow | undefined> {
  const rows = await db
    .select()
    .from(quizRooms)
    .where(eq(quizRooms.roomCode, roomCode));
  return rows[0];
}

async function findRoomByCodeCi(
  roomCode: string,
): Promise<QuizRoomRow | undefined> {
  const rows = await db
    .select()
    .from(quizRooms)
    .where(sql`lower(${quizRooms.roomCode}) = ${roomCode.toLowerCase()}`);
  return rows[0];
}

// --- QuizRooms handlers -----------------------------------------------------

/** Valid values for the `timer_mode` enum (mirrors db/schema.ts). */
const TIMER_MODES = ['self_paced', 'creator_controlled'] as const;
type TimerMode = (typeof TIMER_MODES)[number];

/** Optional timer settings accepted at room-create / ready time (issue #6). */
interface TimerSettingsInput {
  timerMode?: string | null;
  questionDurationSeconds?: number | string | null;
}

/**
 * Normalise optional timer settings from a request body into a partial update
 * for `quiz_rooms`. Only well-formed values are applied; anything missing or
 * invalid is omitted so the column defaults (`self_paced`, 30) stand.
 */
function timerSettingsUpdate(input: TimerSettingsInput): {
  timerMode?: TimerMode;
  questionDurationSeconds?: number;
} {
  const update: { timerMode?: TimerMode; questionDurationSeconds?: number } = {};

  if (
    typeof input.timerMode === 'string' &&
    (TIMER_MODES as readonly string[]).includes(input.timerMode)
  ) {
    update.timerMode = input.timerMode as TimerMode;
  }

  if (
    input.questionDurationSeconds !== undefined &&
    input.questionDurationSeconds !== null
  ) {
    const duration = Number(input.questionDurationSeconds);
    if (Number.isFinite(duration) && duration > 0) {
      update.questionDurationSeconds = Math.floor(duration);
    }
  }

  return update;
}

async function createRoom(
  res: VercelResponse,
  input: TimerSettingsInput,
): Promise<void> {
  const inserted = await db
    .insert(quizRooms)
    .values({
      roomCode: randomString(6),
      adminCode: randomString(4, true),
      name: `Quizeree_${new Date().toISOString()}`,
      ...timerSettingsUpdate(input),
    })
    .returning();
  sendJson(res, 200, inserted[0]);
}

async function getRoomForParticipant(
  res: VercelResponse,
  roomCode: string,
  username: string,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 404);
    return;
  }

  const participantRows = await db
    .select()
    .from(participants)
    .where(
      and(
        eq(participants.quizRoomId, room.id),
        sql`lower(${participants.name}) = ${username.toLowerCase()}`,
      ),
    );
  const participant = participantRows[0];
  if (!participant) {
    sendEmpty(res, 404);
    return;
  }

  const respondedRows = await db
    .select({ questionId: responses.questionId })
    .from(responses)
    .where(eq(responses.participantId, participant.id));
  const answered = new Set(respondedRows.map((r) => r.questionId));

  const questionRows = await db
    .select()
    .from(questions)
    .where(eq(questions.quizRoomId, room.id))
    .orderBy(asc(questions.id));

  const answerRows = questionRows.length
    ? await db
        .select()
        .from(answers)
        .where(
          inArray(
            answers.questionId,
            questionRows.map((q) => q.id),
          ),
        )
        .orderBy(asc(answers.id))
    : [];

  const questionDtos = questionRows
    .filter((q) => !answered.has(q.id))
    .map((q) => ({
      id: q.id,
      questionText: q.questionText,
      answers: answerRows
        .filter((a) => a.questionId === q.id)
        .map((a) => ({ id: a.id, answerText: a.answerText, isCorrect: null })),
    }));

  sendJson(res, 200, {
    quizRoom: toQuizRoomDto(room),
    questions: questionDtos,
  });
}

async function getRoomForAdmin(
  res: VercelResponse,
  roomCode: string,
  adminCode: string,
): Promise<void> {
  const rows = await db
    .select()
    .from(quizRooms)
    .where(
      and(eq(quizRooms.roomCode, roomCode), eq(quizRooms.adminCode, adminCode)),
    );
  const room = rows[0];
  if (!room) {
    sendEmpty(res, 404);
    return;
  }

  const questionRows = await db
    .select()
    .from(questions)
    .where(eq(questions.quizRoomId, room.id))
    .orderBy(asc(questions.id));

  const answerRows = questionRows.length
    ? await db
        .select()
        .from(answers)
        .where(
          inArray(
            answers.questionId,
            questionRows.map((q) => q.id),
          ),
        )
        .orderBy(asc(answers.id))
    : [];

  const questionDtos = questionRows.map((q) => ({
    id: q.id,
    questionText: q.questionText,
    answers: answerRows
      .filter((a) => a.questionId === q.id)
      .map((a) => ({
        id: a.id,
        answerText: a.answerText,
        isCorrect: a.id === q.correctAnswerId,
      })),
  }));

  sendJson(res, 200, {
    quizRoom: toQuizRoomDto(room),
    questions: questionDtos,
  });
}

async function isQuizActive(
  res: VercelResponse,
  roomCode: string,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }
  sendJson(res, 200, room.startedAtUtc !== null && room.stoppedAtUtc === null);
}

async function isQuizReady(
  res: VercelResponse,
  roomCode: string,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }
  sendJson(res, 200, room.isReady);
}

async function startQuiz(res: VercelResponse, roomCode: string): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }
  if (room.startedAtUtc === null) {
    await db
      .update(quizRooms)
      .set({
        startedAtUtc: new Date(),
        stoppedAtUtc: null,
        lastUpdatedOnUtc: new Date(),
      })
      .where(eq(quizRooms.id, room.id));
  }
  sendEmpty(res, 200);
}

async function readyQuiz(
  res: VercelResponse,
  roomCode: string,
  input: TimerSettingsInput,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }
  // Persist any timer settings the creator supplied on the ready call (they may
  // also be set at Create). Applied even if the room is already ready so the
  // creator can adjust before starting.
  const timerUpdate = timerSettingsUpdate(input);
  if (!room.isReady || Object.keys(timerUpdate).length > 0) {
    await db
      .update(quizRooms)
      .set({ isReady: true, ...timerUpdate, lastUpdatedOnUtc: new Date() })
      .where(eq(quizRooms.id, room.id));
  }
  sendEmpty(res, 200);
}

/**
 * Creator-controlled question advance (issue #6). Guarded by the room's admin
 * code, mirroring GetQuizRoomForAdmin: the room is looked up by both roomCode
 * AND adminCode, so a wrong (or missing) admin code matches no row and the
 * request is rejected with 403.
 *
 * Sets `current_question_started_at_utc = now()` and moves
 * `current_question_index` to `questionIndex` when a valid one is provided,
 * otherwise increments it (null -> 0). Only meaningful in `creator_controlled`
 * mode, but the endpoint does not hard-fail other modes — the client
 * (getRoomState) is the arbiter of which fields matter.
 */
interface AdvanceQuestionInput {
  adminCode?: string | null;
  questionIndex?: number | string | null;
}

async function advanceQuestion(
  res: VercelResponse,
  roomCode: string,
  input: AdvanceQuestionInput,
): Promise<void> {
  const adminCode = input.adminCode ?? '';
  const rows = await db
    .select()
    .from(quizRooms)
    .where(
      and(eq(quizRooms.roomCode, roomCode), eq(quizRooms.adminCode, adminCode)),
    );
  const room = rows[0];
  if (!room) {
    // Wrong/missing admin code (or unknown room): reject like an auth failure.
    sendJson(res, 403, { error: 'Invalid admin code' });
    return;
  }

  let nextIndex: number;
  if (
    input.questionIndex !== undefined &&
    input.questionIndex !== null &&
    Number.isFinite(Number(input.questionIndex)) &&
    Number(input.questionIndex) >= 0
  ) {
    nextIndex = Math.floor(Number(input.questionIndex));
  } else {
    nextIndex = room.currentQuestionIndex === null
      ? 0
      : room.currentQuestionIndex + 1;
  }

  const now = new Date();
  const updated = await db
    .update(quizRooms)
    .set({
      currentQuestionIndex: nextIndex,
      currentQuestionStartedAtUtc: now,
      lastUpdatedOnUtc: now,
    })
    .where(eq(quizRooms.id, room.id))
    .returning();

  const saved = updated[0];
  sendJson(res, 200, {
    timerMode: saved.timerMode,
    questionDurationSeconds: saved.questionDurationSeconds,
    currentQuestionIndex: saved.currentQuestionIndex,
    currentQuestionStartedAtUtc: saved.currentQuestionStartedAtUtc,
  });
}

/**
 * Anonymous polling endpoint (issue #6). Returns the room's timer state so
 * clients can drive the active question. The server is the source of truth for
 * the current question in creator-controlled mode.
 */
async function getRoomState(
  res: VercelResponse,
  roomCode: string,
): Promise<void> {
  const room = await findRoomByCodeCi(roomCode);
  if (!room) {
    sendEmpty(res, 404);
    return;
  }
  sendJson(res, 200, {
    timerMode: room.timerMode,
    questionDurationSeconds: room.questionDurationSeconds,
    currentQuestionIndex: room.currentQuestionIndex,
    currentQuestionStartedAtUtc: room.currentQuestionStartedAtUtc,
    startedAtUtc: room.startedAtUtc,
    stoppedAtUtc: room.stoppedAtUtc,
    isActive: room.startedAtUtc !== null && room.stoppedAtUtc === null,
  });
}

/**
 * Ports StopQuiz scoring from the .NET controller:
 *   - a correct answer scores POINTS (10),
 *   - the fastest correct responder to a question earns an additional
 *     FASTEST_BONUS (1), for 11 total (issue #8 — was +10, now +1),
 *   - ranks are assigned by descending score and the leaderboard is then read
 *     back in descending-rank order (issue #9 will fix that ordering).
 *
 * Tie behaviour (fastest bonus): the bonus is keyed off the *minimum* correct
 * response time per question, and every correct response whose responseTime
 * equals that minimum receives +1. So if two participants tie for the fastest
 * correct response, they BOTH get the bonus. This matches the original .NET
 * behaviour (`response.ResponseTime == fastestResponseTime`) and rewards all
 * genuinely-tied-fastest answers rather than arbitrarily picking one.
 *
 * Do not "fix" the leaderboard ordering here (issue #9).
 */
async function stopQuiz(res: VercelResponse, roomCode: string): Promise<void> {
  const room = await findRoomByCodeCi(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }

  if (room.stoppedAtUtc === null) {
    const questionRows = await db
      .select({ id: questions.id, correctAnswerId: questions.correctAnswerId })
      .from(questions)
      .where(eq(questions.quizRoomId, room.id));

    const participantRows = await db
      .select()
      .from(participants)
      .where(eq(participants.quizRoomId, room.id));

    const participantIds = participantRows.map((p) => p.id);
    const responseRows = participantIds.length
      ? await db
          .select()
          .from(responses)
          .where(inArray(responses.participantId, participantIds))
      : [];

    // Fastest correct response time per question (across all participants).
    const fastestByQuestion = new Map<number, number>();
    for (const r of responseRows) {
      const q = questionRows.find((x) => x.id === r.questionId);
      if (q && q.correctAnswerId !== null && r.answerId === q.correctAnswerId) {
        const current = fastestByQuestion.get(r.questionId);
        if (current === undefined || r.responseTime < current) {
          fastestByQuestion.set(r.questionId, r.responseTime);
        }
      }
    }

    const responseScoreUpdates: { id: number; score: number }[] = [];
    const participantScoreUpdates: { id: number; score: number }[] = [];

    for (const participant of participantRows) {
      const participantResponses = responseRows
        .filter((r) => r.participantId === participant.id)
        .sort(
          (a, b) => a.createdOnUtc.getTime() - b.createdOnUtc.getTime(),
        );

      const answeredQuestions = new Set<number>();
      let participantScore = participant.score;

      for (const response of participantResponses) {
        const question = questionRows.find((q) => q.id === response.questionId);
        if (!question) {
          continue;
        }

        if (
          !answeredQuestions.has(response.questionId) &&
          question.correctAnswerId === response.answerId
        ) {
          let responseScore = response.score + POINTS;

          // Fastest-correct bonus: +1 (FASTEST_BONUS), not +POINTS (issue #8).
          // All responses tied at the minimum time receive it (see header).
          const fastest = fastestByQuestion.get(response.questionId);
          if (response.responseTime === fastest) {
            responseScore += FASTEST_BONUS;
          }

          participantScore += responseScore;
          answeredQuestions.add(response.questionId);
          responseScoreUpdates.push({ id: response.id, score: responseScore });
        }
      }

      participantScoreUpdates.push({
        id: participant.id,
        score: participantScore,
      });
    }

    // Rank: group by descending score, incrementing rank per distinct score.
    const scoreById = new Map(
      participantScoreUpdates.map((p) => [p.id, p.score]),
    );
    const ordered = [...participantRows].sort(
      (a, b) => (scoreById.get(b.id) ?? 0) - (scoreById.get(a.id) ?? 0),
    );
    const rankById = new Map<number, number>();
    let rank = 1;
    let previousScore: number | null = null;
    for (const participant of ordered) {
      const score = scoreById.get(participant.id) ?? 0;
      if (previousScore !== null && score !== previousScore) {
        rank += 1;
      }
      rankById.set(participant.id, rank);
      previousScore = score;
    }

    const now = new Date();
    await Promise.all([
      ...responseScoreUpdates.map((u) =>
        db
          .update(responses)
          .set({ score: u.score, lastUpdatedOnUtc: now })
          .where(eq(responses.id, u.id)),
      ),
      ...participantScoreUpdates.map((u) =>
        db
          .update(participants)
          .set({
            score: u.score,
            rank: rankById.get(u.id) ?? 0,
            lastUpdatedOnUtc: now,
          })
          .where(eq(participants.id, u.id)),
      ),
    ]);

    await db
      .update(quizRooms)
      .set({ stoppedAtUtc: now, lastUpdatedOnUtc: now })
      .where(eq(quizRooms.id, room.id));
  }

  sendEmpty(res, 200);
}

/**
 * Top-10 leaderboard (issue #9).
 *
 * The original .NET query ordered by descending *rank* and filtered
 * `rank <= 10`. Because ranks are dense and shared on ties, that could return
 * MORE than 10 rows and listed the worst-of-the-top-ten first (rank 10 before
 * rank 1) — the frontend had to re-sort to compensate.
 *
 * This version is correct on its own:
 *   - orders by **score descending** (best first, i.e. ascending rank),
 *   - applies a deterministic tiebreak for equal scores — earliest correct
 *     activity (min createdOnUtc over that participant's correct responses,
 *     NULLS LAST so participants with no correct answer sort after those who
 *     have one), then name ascending, then id ascending,
 *   - caps the result to **at most 10 rows** via SQL `LIMIT 10`, so tied ranks
 *     can never overflow the top ten.
 *
 * The returned shape ({ id, name, score, rank }) is unchanged.
 */
async function getLeaderboard(
  res: VercelResponse,
  roomCode: string,
): Promise<void> {
  // Earliest timestamp among this participant's *correct* responses. Used only
  // as a tiebreak between equal scores; not returned to the client.
  const firstCorrectAt = sql`(
    select min(r.created_on_utc)
    from responses r
    join questions q on q.id = r.question_id
    where r.participant_id = ${participants.id}
      and r.answer_id = q.correct_answer_id
  )`;

  const rows = await db
    .select({
      name: participants.name,
      score: participants.score,
      rank: participants.rank,
    })
    .from(participants)
    .innerJoin(quizRooms, eq(participants.quizRoomId, quizRooms.id))
    .where(sql`lower(${quizRooms.roomCode}) = ${roomCode.toLowerCase()}`)
    .orderBy(
      desc(participants.score),
      sql`${firstCorrectAt} asc nulls last`,
      asc(participants.name),
      asc(participants.id),
    )
    .limit(10);

  const leaderboard = rows.map((p) => ({
    id: null,
    name: p.name,
    score: p.score,
    rank: p.rank,
  }));

  sendJson(res, 200, leaderboard);
}

async function getParticipantResult(
  res: VercelResponse,
  roomCode: string,
  username: string,
): Promise<void> {
  const rows = await db
    .select({
      score: participants.score,
      rank: participants.rank,
    })
    .from(participants)
    .innerJoin(quizRooms, eq(participants.quizRoomId, quizRooms.id))
    .where(
      and(
        sql`lower(${quizRooms.roomCode}) = ${roomCode.toLowerCase()}`,
        sql`lower(${participants.name}) = ${username.toLowerCase()}`,
      ),
    )
    .limit(1);

  const participant = rows[0];
  if (!participant) {
    sendEmpty(res, 404);
    return;
  }

  sendJson(res, 200, {
    id: null,
    name: null,
    score: participant.score,
    rank: participant.rank,
  });
}

async function getSolution(
  res: VercelResponse,
  roomCode: string,
  username: string,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }
  if (room.startedAtUtc === null || room.stoppedAtUtc === null) {
    sendEmpty(res, 400);
    return;
  }

  const participantRows = await db
    .select()
    .from(participants)
    .where(
      and(
        eq(participants.quizRoomId, room.id),
        sql`lower(${participants.name}) = ${username.toLowerCase()}`,
      ),
    );
  const participant = participantRows[0];
  if (!participant) {
    sendEmpty(res, 500);
    return;
  }

  const questionRows = await db
    .select()
    .from(questions)
    .where(eq(questions.quizRoomId, room.id))
    .orderBy(asc(questions.id));

  const answerRows = questionRows.length
    ? await db
        .select({ id: answers.id, answerText: answers.answerText })
        .from(answers)
        .where(
          inArray(
            answers.questionId,
            questionRows.map((q) => q.id),
          ),
        )
    : [];
  const answerText = new Map(answerRows.map((a) => [a.id, a.answerText]));

  const participantResponses = await db
    .select()
    .from(responses)
    .where(eq(responses.participantId, participant.id));

  const solutions = questionRows.map((q) => {
    const response = participantResponses
      .filter((r) => r.questionId === q.id)
      .sort((a, b) => a.createdOnUtc.getTime() - b.createdOnUtc.getTime())[0];

    const selectedAnswerText = response
      ? response.answerId !== null
        ? answerText.get(response.answerId) ?? null
        : null
      : '';
    const correctAnswerText =
      q.correctAnswerId !== null
        ? answerText.get(q.correctAnswerId) ?? null
        : null;

    return {
      questionText: q.questionText,
      selectedAnswerText,
      correctAnswerText,
      score: response ? response.score : 0,
    };
  });

  sendJson(res, 200, solutions);
}

async function roomExists(res: VercelResponse, roomCode: string): Promise<void> {
  if (!roomCode) {
    sendJson(res, 200, false);
    return;
  }
  const rows = await db
    .select({ id: quizRooms.id })
    .from(quizRooms)
    .where(sql`lower(${quizRooms.roomCode}) = ${roomCode.toLowerCase()}`)
    .limit(1);
  sendJson(res, 200, rows.length > 0);
}

// --- Facilitator: live player progress --------------------------------------

async function getPlayerProgress(
  res: VercelResponse,
  roomCode: string,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }

  const totalRows = await db
    .select({ c: count() })
    .from(questions)
    .where(eq(questions.quizRoomId, room.id));
  const total = Number(totalRows[0]?.c ?? 0);

  // Each participant's completed count = number of responses (deduped one per
  // question), joined so players with zero responses still appear.
  const rows = await db
    .select({
      name: participants.name,
      completed: count(responses.id),
    })
    .from(participants)
    .leftJoin(responses, eq(responses.participantId, participants.id))
    .where(eq(participants.quizRoomId, room.id))
    .groupBy(participants.id, participants.name)
    .orderBy(asc(participants.name));

  sendJson(res, 200, {
    total,
    players: rows.map((r) => ({
      name: r.name,
      completed: Number(r.completed),
    })),
  });
}

// --- Questions handler ------------------------------------------------------

interface AnswerInput {
  answerText: string;
  isCorrect?: boolean | null;
}

interface QuestionInput {
  questionText: string;
  answers: AnswerInput[];
}

async function postQuestion(
  res: VercelResponse,
  roomCode: string,
  body: QuestionInput,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }

  const insertedQuestion = await db
    .insert(questions)
    .values({ questionText: body.questionText, quizRoomId: room.id })
    .returning();
  const question = insertedQuestion[0];

  const answerInputs = body.answers ?? [];
  let correctIndex = -1;
  const insertedAnswers = [];
  for (let i = 0; i < answerInputs.length; i += 1) {
    const item = answerInputs[i];
    const rows = await db
      .insert(answers)
      .values({ answerText: item.answerText, questionId: question.id })
      .returning();
    insertedAnswers.push(rows[0]);
    if (item.isCorrect === true) {
      correctIndex = i;
    }
  }

  if (correctIndex >= 0) {
    const correctAnswerId = insertedAnswers[correctIndex].id;
    await db
      .update(questions)
      .set({ correctAnswerId, lastUpdatedOnUtc: new Date() })
      .where(eq(questions.id, question.id));
    question.correctAnswerId = correctAnswerId;
  }

  sendJson(res, 200, question);
}

async function updateQuestion(
  res: VercelResponse,
  roomCode: string,
  questionId: string,
  body: QuestionInput,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }

  const qid = Number(questionId);
  if (!Number.isInteger(qid)) {
    sendEmpty(res, 400);
    return;
  }

  const existing = await db
    .select()
    .from(questions)
    .where(and(eq(questions.id, qid), eq(questions.quizRoomId, room.id)));
  if (existing.length === 0) {
    sendEmpty(res, 404);
    return;
  }

  // Update answers in place (keeps answer ids stable so existing responses,
  // if any, stay valid) and insert extras only if the count grew.
  const existingAnswers = await db
    .select()
    .from(answers)
    .where(eq(answers.questionId, qid))
    .orderBy(asc(answers.id));

  const inputs = body.answers ?? [];
  let correctAnswerId: number | null = null;
  for (let i = 0; i < inputs.length; i += 1) {
    const item = inputs[i];
    if (i < existingAnswers.length) {
      const row = existingAnswers[i];
      await db
        .update(answers)
        .set({ answerText: item.answerText, lastUpdatedOnUtc: new Date() })
        .where(eq(answers.id, row.id));
      if (item.isCorrect === true) {
        correctAnswerId = row.id;
      }
    } else {
      const rows = await db
        .insert(answers)
        .values({ answerText: item.answerText, questionId: qid })
        .returning();
      if (item.isCorrect === true) {
        correctAnswerId = rows[0].id;
      }
    }
  }

  await db
    .update(questions)
    .set({
      questionText: body.questionText,
      correctAnswerId,
      lastUpdatedOnUtc: new Date(),
    })
    .where(eq(questions.id, qid));

  sendJson(res, 200, {
    ...existing[0],
    questionText: body.questionText,
    correctAnswerId,
  });
}

// --- Participants handler ---------------------------------------------------

interface ParticipantInput {
  name: string;
  score?: number;
  rank?: number;
}

async function postParticipant(
  res: VercelResponse,
  roomCode: string,
  body: ParticipantInput,
): Promise<void> {
  const room = await findRoomByCodeExact(roomCode);
  if (!room) {
    sendEmpty(res, 500);
    return;
  }

  const existing = await db
    .select()
    .from(participants)
    .where(eq(participants.quizRoomId, room.id));

  const name = body.name ?? '';
  if (
    name.toLowerCase() === 'admin' ||
    existing.some((p) => p.name.toLowerCase() === name.toLowerCase())
  ) {
    sendJson(res, 200, 'exists');
    return;
  }

  const inserted = await db
    .insert(participants)
    .values({
      name,
      quizRoomId: room.id,
      score: body.score ?? 0,
      rank: body.rank ?? 0,
    })
    .returning();

  sendJson(res, 200, inserted[0]);
}

// --- Responses handler ------------------------------------------------------

interface ResponseInput {
  questionId: number | string;
  answerId?: number | string | null;
  responseTime: number | string;
}

async function postResponse(
  res: VercelResponse,
  roomCode: string,
  username: string,
  body: ResponseInput,
): Promise<void> {
  const rows = await db
    .select({ id: participants.id })
    .from(participants)
    .innerJoin(quizRooms, eq(participants.quizRoomId, quizRooms.id))
    .where(
      and(
        sql`lower(${quizRooms.roomCode}) = ${roomCode.toLowerCase()}`,
        sql`lower(${participants.name}) = ${username.toLowerCase()}`,
      ),
    );
  const participant = rows[0];
  if (!participant) {
    sendEmpty(res, 500);
    return;
  }

  const questionId = Number(body.questionId);
  const answerId =
    body.answerId === undefined || body.answerId === null
      ? null
      : Number(body.answerId);
  const responseTime = Number(body.responseTime);

  const existing = await db
    .select({ id: responses.id })
    .from(responses)
    .where(
      and(
        eq(responses.participantId, participant.id),
        eq(responses.questionId, questionId),
      ),
    );

  if (existing.length === 0) {
    await db.insert(responses).values({
      participantId: participant.id,
      questionId,
      answerId,
      responseTime,
    });
  }

  sendEmpty(res, 200);
}

// --- routing ----------------------------------------------------------------

type RouteParams = Record<string, string>;

interface Route {
  method: string;
  /** Segments after `/api/`; literals match case-insensitively, `:x` captures. */
  pattern: string[];
  handle: (
    req: VercelRequest,
    res: VercelResponse,
    params: RouteParams,
  ) => Promise<void> | void;
}

function body<T>(req: VercelRequest): T {
  return (req.body ?? {}) as T;
}

// Order matters: routes with literal segments must precede param-only routes
// that share the same segment count (e.g. `/:roomCode/isquizactive` before
// `/:roomCode/:username`).
const routes: Route[] = [
  {
    method: 'POST',
    pattern: ['quizrooms', 'create'],
    handle: (req, res) => createRoom(res, body<TimerSettingsInput>(req)),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', 'getquizroomforadmin', ':roomCode', ':adminCode'],
    handle: (_req, res, p) =>
      getRoomForAdmin(res, p.roomCode, p.adminCode),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', 'roomexists', ':roomCode'],
    handle: (_req, res, p) => roomExists(res, p.roomCode),
  },
  {
    method: 'POST',
    pattern: ['quizrooms', ':roomCode', 'startquiz'],
    handle: (_req, res, p) => startQuiz(res, p.roomCode),
  },
  {
    method: 'POST',
    pattern: ['quizrooms', ':roomCode', 'stopquiz'],
    handle: (_req, res, p) => stopQuiz(res, p.roomCode),
  },
  {
    method: 'POST',
    pattern: ['quizrooms', ':roomCode', 'readyquiz'],
    handle: (req, res, p) =>
      readyQuiz(res, p.roomCode, body<TimerSettingsInput>(req)),
  },
  {
    method: 'POST',
    pattern: ['quizrooms', ':roomCode', 'advancequestion'],
    handle: (req, res, p) =>
      advanceQuestion(res, p.roomCode, body<AdvanceQuestionInput>(req)),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', 'getroomstate'],
    handle: (_req, res, p) => getRoomState(res, p.roomCode),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', 'isquizactive'],
    handle: (_req, res, p) => isQuizActive(res, p.roomCode),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', 'isquizready'],
    handle: (_req, res, p) => isQuizReady(res, p.roomCode),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', 'getleaderboard'],
    handle: (_req, res, p) => getLeaderboard(res, p.roomCode),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', 'getplayerprogress'],
    handle: (_req, res, p) => getPlayerProgress(res, p.roomCode),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', ':username', 'getparticipantresult'],
    handle: (_req, res, p) =>
      getParticipantResult(res, p.roomCode, p.username),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', ':username', 'getsolution'],
    handle: (_req, res, p) => getSolution(res, p.roomCode, p.username),
  },
  {
    method: 'GET',
    pattern: ['quizrooms', ':roomCode', ':username'],
    handle: (_req, res, p) =>
      getRoomForParticipant(res, p.roomCode, p.username),
  },
  {
    method: 'POST',
    pattern: ['questions', ':roomCode', 'postquestion'],
    handle: (req, res, p) =>
      postQuestion(res, p.roomCode, body<QuestionInput>(req)),
  },
  {
    method: 'POST',
    pattern: ['questions', ':roomCode', ':questionId', 'updatequestion'],
    handle: (req, res, p) =>
      updateQuestion(res, p.roomCode, p.questionId, body<QuestionInput>(req)),
  },
  {
    method: 'POST',
    pattern: ['participants', ':roomCode', 'postparticipant'],
    handle: (req, res, p) =>
      postParticipant(res, p.roomCode, body<ParticipantInput>(req)),
  },
  {
    method: 'POST',
    pattern: ['responses', ':roomCode', ':username', 'postresponse'],
    handle: (req, res, p) =>
      postResponse(res, p.roomCode, p.username, body<ResponseInput>(req)),
  },
];

/** Extract path segments after the leading `/api/` prefix. */
function pathSegments(url: string): string[] {
  const pathname = new URL(url, 'http://local').pathname;
  const segments = pathname.split('/').filter((s) => s.length > 0);
  if (segments.length > 0 && segments[0].toLowerCase() === 'api') {
    segments.shift();
  }
  return segments.map((s) => decodeURIComponent(s));
}

function matchRoute(
  method: string,
  segments: string[],
): { route: Route; params: RouteParams } | undefined {
  for (const route of routes) {
    if (route.method !== method) {
      continue;
    }
    if (route.pattern.length !== segments.length) {
      continue;
    }
    const params: RouteParams = {};
    let matched = true;
    for (let i = 0; i < route.pattern.length; i += 1) {
      const patternSegment = route.pattern[i];
      const actual = segments[i];
      if (patternSegment.startsWith(':')) {
        params[patternSegment.slice(1)] = actual;
      } else if (patternSegment.toLowerCase() !== actual.toLowerCase()) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return { route, params };
    }
  }
  return undefined;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  const segments = pathSegments(req.url ?? '/');
  const match = matchRoute(method, segments);

  if (!match) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  try {
    await match.route.handle(req, res, match.params);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    sendJson(res, 500, { error: message });
  }
}
