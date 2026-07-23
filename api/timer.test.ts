/**
 * Timer-mode test for issue #6 — runs against the real Neon database via the
 * actual exported serverless handler (same pattern as scoring.test.ts).
 *
 * Scenario:
 *   - create a `creator_controlled` room (via the real Create handler) with a
 *     custom question duration,
 *   - GetRoomState shows the mode/duration and a null current index,
 *   - AdvanceQuestion with the CORRECT admin code advances the index (null->0)
 *     and sets current_question_started_at_utc,
 *   - AdvanceQuestion with a WRONG admin code is rejected (403) and does NOT
 *     move the index,
 *   - GetRoomState reflects the advance.
 *
 * All rows created here are removed in a finally block.
 *
 * Run: DATABASE_URL must be set (loaded from api/.env below).
 *   npx tsx timer.test.ts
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
const { quizRooms } = await import('./db/schema');
const { eq } = await import('drizzle-orm');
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

interface RoomStateDto {
  timerMode: string;
  questionDurationSeconds: number;
  currentQuestionIndex: number | null;
  currentQuestionStartedAtUtc: string | null;
  startedAtUtc: string | null;
  stoppedAtUtc: string | null;
  isActive: boolean;
}

let roomId: number | undefined;

try {
  // 1) Create a creator_controlled room with a custom duration via the real
  //    Create handler (exercises the create-flow timer-settings parsing).
  console.log('Creating creator_controlled room via Create handler ...');
  const createRs = mockRes();
  await handler(
    mockReq('POST', '/api/quizrooms/Create', {
      timerMode: 'creator_controlled',
      questionDurationSeconds: 45,
    }),
    createRs.res,
  );
  assert(createRs.statusCode === 200, `Create responded 200 (got ${createRs.statusCode})`);

  const created = createRs.jsonBody as {
    id: number;
    roomCode: string;
    adminCode: string;
    timerMode: string;
    questionDurationSeconds: number;
  };
  roomId = created.id;
  const roomCode = created.roomCode;
  const adminCode = created.adminCode;
  console.log(`  room ${roomCode} (admin ${adminCode})`);

  assert(
    created.timerMode === 'creator_controlled',
    `Create persisted timerMode=creator_controlled (got ${created.timerMode})`,
  );
  assert(
    created.questionDurationSeconds === 45,
    `Create persisted questionDurationSeconds=45 (got ${created.questionDurationSeconds})`,
  );

  // 2) GetRoomState shows mode/duration and a null current index.
  console.log('GetRoomState (initial) ...');
  const s1 = mockRes();
  await handler(
    mockReq('GET', `/api/quizrooms/${roomCode}/GetRoomState`),
    s1.res,
  );
  assert(s1.statusCode === 200, `GetRoomState responded 200 (got ${s1.statusCode})`);
  const state1 = s1.jsonBody as RoomStateDto;
  assert(
    state1.timerMode === 'creator_controlled',
    `state.timerMode=creator_controlled (got ${state1.timerMode})`,
  );
  assert(
    state1.questionDurationSeconds === 45,
    `state.questionDurationSeconds=45 (got ${state1.questionDurationSeconds})`,
  );
  assert(
    state1.currentQuestionIndex === null,
    `state.currentQuestionIndex is null (got ${state1.currentQuestionIndex})`,
  );
  assert(
    state1.currentQuestionStartedAtUtc === null,
    `state.currentQuestionStartedAtUtc is null (got ${state1.currentQuestionStartedAtUtc})`,
  );

  // 3) AdvanceQuestion with the CORRECT admin code -> index null->0, started set.
  console.log('AdvanceQuestion with correct admin code ...');
  const adv = mockRes();
  await handler(
    mockReq('POST', `/api/quizrooms/${roomCode}/AdvanceQuestion`, {
      adminCode,
    }),
    adv.res,
  );
  assert(adv.statusCode === 200, `AdvanceQuestion responded 200 (got ${adv.statusCode})`);
  const advBody = adv.jsonBody as {
    currentQuestionIndex: number | null;
    currentQuestionStartedAtUtc: string | null;
  };
  assert(
    advBody.currentQuestionIndex === 0,
    `AdvanceQuestion set index to 0 (got ${advBody.currentQuestionIndex})`,
  );
  assert(
    advBody.currentQuestionStartedAtUtc !== null,
    'AdvanceQuestion set currentQuestionStartedAtUtc',
  );

  // 4) AdvanceQuestion with a WRONG admin code is rejected and index unchanged.
  console.log('AdvanceQuestion with WRONG admin code ...');
  const bad = mockRes();
  await handler(
    mockReq('POST', `/api/quizrooms/${roomCode}/AdvanceQuestion`, {
      adminCode: `${adminCode}-wrong`,
    }),
    bad.res,
  );
  assert(
    bad.statusCode === 403,
    `AdvanceQuestion with wrong admin code rejected 403 (got ${bad.statusCode})`,
  );

  // 5) GetRoomState reflects the (single) advance — index still 0, not 1.
  console.log('GetRoomState (after advance) ...');
  const s2 = mockRes();
  await handler(
    mockReq('GET', `/api/quizrooms/${roomCode}/GetRoomState`),
    s2.res,
  );
  assert(s2.statusCode === 200, `GetRoomState responded 200 (got ${s2.statusCode})`);
  const state2 = s2.jsonBody as RoomStateDto;
  assert(
    state2.currentQuestionIndex === 0,
    `state.currentQuestionIndex=0 after one successful advance (got ${state2.currentQuestionIndex})`,
  );
  assert(
    state2.currentQuestionStartedAtUtc !== null,
    'state.currentQuestionStartedAtUtc is set after advance',
  );

  console.log('\nPASS: creator-controlled timer mode + admin-guarded advance work.');
} catch (err) {
  console.error('\nTEST FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  console.log('Cleaning up test rows ...');
  try {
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
