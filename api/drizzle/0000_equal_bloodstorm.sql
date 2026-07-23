CREATE TYPE "public"."timer_mode" AS ENUM('self_paced', 'creator_controlled');--> statement-breakpoint
CREATE TABLE "answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"answer_text" text NOT NULL,
	"question_id" integer NOT NULL,
	"created_on_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"last_updated_on_utc" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "participants" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"quiz_room_id" integer NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"rank" integer DEFAULT 0 NOT NULL,
	"created_on_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"last_updated_on_utc" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_text" text NOT NULL,
	"correct_answer_id" integer,
	"quiz_room_id" integer NOT NULL,
	"created_on_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"last_updated_on_utc" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "quiz_rooms" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"room_code" text NOT NULL,
	"admin_code" text,
	"is_ready" boolean DEFAULT false NOT NULL,
	"started_at_utc" timestamp with time zone,
	"stopped_at_utc" timestamp with time zone,
	"timer_mode" timer_mode DEFAULT 'self_paced' NOT NULL,
	"question_duration_seconds" integer DEFAULT 30 NOT NULL,
	"current_question_index" integer,
	"current_question_started_at_utc" timestamp with time zone,
	"created_on_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"last_updated_on_utc" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "responses" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_id" integer NOT NULL,
	"answer_id" integer,
	"participant_id" integer NOT NULL,
	"response_time" bigint NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"created_on_utc" timestamp with time zone DEFAULT now() NOT NULL,
	"last_updated_on_utc" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_quiz_room_id_quiz_rooms_id_fk" FOREIGN KEY ("quiz_room_id") REFERENCES "public"."quiz_rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_correct_answer_id_answers_id_fk" FOREIGN KEY ("correct_answer_id") REFERENCES "public"."answers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_quiz_room_id_quiz_rooms_id_fk" FOREIGN KEY ("quiz_room_id") REFERENCES "public"."quiz_rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responses" ADD CONSTRAINT "responses_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responses" ADD CONSTRAINT "responses_answer_id_answers_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responses" ADD CONSTRAINT "responses_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE no action ON UPDATE no action;