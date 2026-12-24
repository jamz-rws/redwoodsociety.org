ALTER TABLE "meetup_checkins" ADD COLUMN "place_id" integer;--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD COLUMN "place_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD COLUMN "place_city" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD COLUMN "place_category" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD COLUMN "place_lat" double precision;--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD COLUMN "place_lon" double precision;--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD CONSTRAINT "meetup_checkins_place_id_meetup_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."meetup_places"("id") ON DELETE set null ON UPDATE no action;