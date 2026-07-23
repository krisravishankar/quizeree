import {
  pgTable,
  pgEnum,
  serial,
  integer,
  bigint,
  text,
  boolean,
  timestamp,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/**
 * Quizeree database schema (Drizzle ORM, Neon Postgres).
 *
 * Ported from the original EF Core models in
 * `Quizeree.Web.Api/Quizeree.Api/Models`. Every table carries the audit
 * columns from `AuditableEntity` (`created_on_utc`, `last_updated_on_utc`).
 * Timer-mode columns on `quiz_rooms` are added ahead of issue #6.
 */

/** How a quiz room advances questions. */
export const timerMode = pgEnum('timer_mode', [
  'self_paced',
  'creator_controlled',
]);

export const quizRooms = pgTable('quiz_rooms', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  roomCode: text('room_code').notNull(),
  adminCode: text('admin_code'),
  isReady: boolean('is_ready').notNull().default(false),
  startedAtUtc: timestamp('started_at_utc', { withTimezone: true }),
  stoppedAtUtc: timestamp('stopped_at_utc', { withTimezone: true }),
  // Timer-mode columns (issue #6).
  timerMode: timerMode('timer_mode').notNull().default('self_paced'),
  questionDurationSeconds: integer('question_duration_seconds')
    .notNull()
    .default(30),
  currentQuestionIndex: integer('current_question_index'),
  currentQuestionStartedAtUtc: timestamp('current_question_started_at_utc', {
    withTimezone: true,
  }),
  // Audit (AuditableEntity).
  createdOnUtc: timestamp('created_on_utc', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUpdatedOnUtc: timestamp('last_updated_on_utc', { withTimezone: true }),
});

export const questions = pgTable('questions', {
  id: serial('id').primaryKey(),
  questionText: text('question_text').notNull(),
  // Nullable self-referential FK resolved lazily to avoid a circular
  // declaration with `answers` (each answer belongs to a question).
  correctAnswerId: integer('correct_answer_id').references(
    (): AnyPgColumn => answers.id,
  ),
  quizRoomId: integer('quiz_room_id')
    .notNull()
    .references(() => quizRooms.id),
  createdOnUtc: timestamp('created_on_utc', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUpdatedOnUtc: timestamp('last_updated_on_utc', { withTimezone: true }),
});

export const answers = pgTable('answers', {
  id: serial('id').primaryKey(),
  answerText: text('answer_text').notNull(),
  questionId: integer('question_id')
    .notNull()
    .references(() => questions.id),
  createdOnUtc: timestamp('created_on_utc', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUpdatedOnUtc: timestamp('last_updated_on_utc', { withTimezone: true }),
});

export const participants = pgTable('participants', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  quizRoomId: integer('quiz_room_id')
    .notNull()
    .references(() => quizRooms.id),
  score: integer('score').notNull().default(0),
  rank: integer('rank').notNull().default(0),
  createdOnUtc: timestamp('created_on_utc', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUpdatedOnUtc: timestamp('last_updated_on_utc', { withTimezone: true }),
});

export const responses = pgTable('responses', {
  id: serial('id').primaryKey(),
  questionId: integer('question_id')
    .notNull()
    .references(() => questions.id),
  answerId: integer('answer_id').references(() => answers.id),
  participantId: integer('participant_id')
    .notNull()
    .references(() => participants.id),
  responseTime: bigint('response_time', { mode: 'number' }).notNull(),
  score: integer('score').notNull().default(0),
  createdOnUtc: timestamp('created_on_utc', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUpdatedOnUtc: timestamp('last_updated_on_utc', { withTimezone: true }),
});
