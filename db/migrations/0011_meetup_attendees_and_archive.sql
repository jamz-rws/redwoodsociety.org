CREATE TABLE "meetup_match_attendees" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meetup_match_attendees_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"match_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD COLUMN "event_date" text;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD COLUMN "start_time" text;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD COLUMN "end_time" text;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meetup_match_attendees" ADD CONSTRAINT "meetup_match_attendees_match_id_meetup_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."meetup_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_match_attendees" ADD CONSTRAINT "meetup_match_attendees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meetup_match_attendees_match_user_idx" ON "meetup_match_attendees" USING btree ("match_id","user_id");--> statement-breakpoint
UPDATE "meetup_matches" AS m
SET "event_date" = s."event_date", "start_time" = s."start_time", "end_time" = s."end_time"
FROM "meetup_match_slots" AS s
WHERE m."selected_slot_id" = s."id" AND m."event_date" IS NULL;