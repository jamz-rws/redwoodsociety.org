CREATE TYPE "public"."announcement_kind" AS ENUM('announcement', 'event');--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "kind" "announcement_kind" DEFAULT 'announcement' NOT NULL;--> statement-breakpoint
UPDATE "announcements" SET "kind" = 'event' WHERE "event_date" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_event_needs_date" CHECK ("announcements"."kind" <> 'event' or "announcements"."event_date" is not null);