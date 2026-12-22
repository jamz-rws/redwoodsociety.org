ALTER TABLE "announcements" ADD COLUMN "share_code" text;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_share_code_unique" UNIQUE("share_code");