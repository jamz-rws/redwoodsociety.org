ALTER TABLE "meetup_matches" ADD COLUMN "midpoint_lat" double precision;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD COLUMN "midpoint_lon" double precision;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD COLUMN "midpoint_label" text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE "meetup_matches"
SET "midpoint_lat" = "place_lat", "midpoint_lon" = "place_lon"
WHERE "midpoint_lat" IS NULL;
