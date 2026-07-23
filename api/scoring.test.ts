/**
 * Focused scoring test for issue #8 (fastest-correct bonus = +1) — runs against
 * the real Neon database via the actual exported serverless handler.
 *
 * Scenario:
 *   - one room with one question (answer A is correct),
 *   - two participants, BOTH answer correctly,
 *   - "Fast" responds in 1000ms, "Slow" responds in 5000ms,
 *   - StopQuiz is invoked through the real HTTP handler.
 *
 * Asserts: fastest correct = 11 (10 base + 1 bonus), slower correct = 10.
 * All rows created here are removed in a finally block.
 *
 * Run: DATABASE_URL must be set (loaded from api/.env below).
 *   npx tsx scoring.test.ts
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

// Minimal VercelRequest/VercelResponse doubles for driving the handler.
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
const roomCode = `T8${suffix}`.slice(0, 40);

let roomId: number | undefined;
let questionId: number | undefined;
const answerIds: number[] = [];
const participantIds: number[] = [];

try {
  console.log(`Setting up room ${roomCode} ...`);

  // Room, already started (StopQuiz only scores if stoppedAtUtc is null).
  const [room] = await db
    .insert(quizRooms)
    .values({
      name: `scoring-test-${suffix}`,
      roomCode,
      adminCode: '0000',
      startedAtUtc: new Date(),
    })
    .returning();
  roomId = room.id;

  const [question] = await db
    .insert(questions)
    .values({ questionText: 'Fastest bonus?', quizRoomId: roomId })
    .returning();
  questionId = question.id;

  const [correct] = await db
    .insert(answers)
    .values({ answerText: 'Correct', questionId })
    .returning();
  const [wrong] = await db
    .insert(answers)
    .values({ answerText: 'Wrong', questionId })
    .returning();
  answerIds.push(correct.id, wrong.id);

  await db
    .update(questions)
    .set({ correctAnswerId: correct.id })
    .where(eq(questions.id, questionId));

  const [fast] = await db
    .insert(participants)
    .values({ name: `Fast-${suffix}`, quizRoomId: roomId })
    .returning();
  const [slow] = await db
    .insert(participants)
    .values({ name: `Slow-${suffix}`, quizRoomId: roomId })
    .returning();
  participantIds.push(fast.id, slow.id);

  // Both correct; Fast is quicker (lower responseTime).
  await db.insert(responses).values([
    {
      questionId,
      answerId: correct.id,
      participantId: fast.id,
      responseTime: 1000,
    },
    {
      questionId,
      answerId: correct.id,
      participantId: slow.id,
      responseTime: 5000,
    },
  ]);

  console.log('Invoking StopQuiz via the real handler ...');
  const rs = mockRes();
  await handler(
    mockReq('POST', `/api/quizrooms/${roomCode}/stopquiz`),
    rs.res,
  );
  assert(rs.statusCode === 200, `StopQuiz responded 200 (got ${rs.statusCode})`);

  // Read back the scores the handler persisted.
  const scored = await db
    .select({ id: participants.id, name: participants.name, score: participants.score })
    .from(participants)
    .where(inArray(participants.id, participantIds));
  const byId = new Map(scored.map((p) => [p.id, p.score]));

  console.log('Scores:', scored.map((p) => `${p.name}=${p.score}`).join(', '));

  assert(
    byId.get(fast.id) === 11,
    `fastest correct = 11 (got ${byId.get(fast.id)})`,
  );
  assert(
    byId.get(slow.id) === 10,
    `slower correct = 10 (got ${byId.get(slow.id)})`,
  );

  // Also confirm the per-response scores.
  const respScores = await db
    .select({ participantId: responses.participantId, score: responses.score })
    .from(responses)
    .where(inArray(responses.participantId, participantIds));
  const respByPart = new Map(respScores.map((r) => [r.participantId, r.score]));
  assert(
    respByPart.get(fast.id) === 11,
    `fastest response score = 11 (got ${respByPart.get(fast.id)})`,
  );
  assert(
    respByPart.get(slow.id) === 10,
    `slower response score = 10 (got ${respByPart.get(slow.id)})`,
  );

  console.log('\nPASS: fastest-correct bonus is +1 (correct=10, fastest=11).');
} catch (err) {
  console.error('\nTEST FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  // Clean up in FK-safe order.
  console.log('Cleaning up test rows ...');
  try {
    if (participantIds.length) {
      await db
        .delete(responses)
        .where(inArray(responses.participantId, participantIds));
    }
    if (questionId !== undefined) {
      await db
        .update(questions)
        .set({ correctAnswerId: null })
        .where(eq(questions.id, questionId));
    }
    if (answerIds.length) {
      await db.delete(answers).where(inArray(answers.id, answerIds));
    }
    if (participantIds.length) {
      await db
        .delete(participants)
        .where(inArray(participants.id, participantIds));
    }
    if (questionId !== undefined) {
      await db.delete(questions).where(eq(questions.id, questionId));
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
