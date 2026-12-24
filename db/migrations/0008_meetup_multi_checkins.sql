ALTER TABLE "meetup_checkins" DROP CONSTRAINT "meetup_checkins_user_id_unique";--> statement-breakpoint
CREATE INDEX "meetup_checkins_user_id_idx" ON "meetup_checkins" USING btree ("user_id");