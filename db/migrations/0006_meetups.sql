CREATE TABLE "meetup_checkins" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meetup_checkins_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"area_label" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"window_kind" text NOT NULL,
	"max_drive_minutes" integer DEFAULT 75 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "meetup_checkins_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "meetup_checkins_window_kind" CHECK ("meetup_checkins"."window_kind" in ('today', 'this_weekend', 'this_week')),
	CONSTRAINT "meetup_checkins_max_drive_minutes" CHECK ("meetup_checkins"."max_drive_minutes" between 15 and 180)
);
--> statement-breakpoint
CREATE TABLE "meetup_match_slots" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meetup_match_slots_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"match_id" integer NOT NULL,
	"event_date" text NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"user_a_ok" boolean DEFAULT false NOT NULL,
	"user_b_ok" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meetup_matches" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meetup_matches_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_a_id" integer NOT NULL,
	"user_b_id" integer NOT NULL,
	"status" text DEFAULT 'picking_times' NOT NULL,
	"place_id" integer,
	"place_name" text NOT NULL,
	"place_city" text DEFAULT '' NOT NULL,
	"place_category" text DEFAULT '' NOT NULL,
	"place_lat" double precision NOT NULL,
	"place_lon" double precision NOT NULL,
	"drive_minutes_a" integer NOT NULL,
	"drive_minutes_b" integer NOT NULL,
	"routing_mode" text DEFAULT 'estimated' NOT NULL,
	"route_shape_a" text DEFAULT '' NOT NULL,
	"route_shape_b" text DEFAULT '' NOT NULL,
	"overlap_geojson" text DEFAULT '' NOT NULL,
	"candidate_places_json" text DEFAULT '[]' NOT NULL,
	"note_a" text DEFAULT '' NOT NULL,
	"note_b" text DEFAULT '' NOT NULL,
	"selected_slot_id" integer,
	"announcement_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "meetup_matches_distinct_users" CHECK ("meetup_matches"."user_a_id" <> "meetup_matches"."user_b_id"),
	CONSTRAINT "meetup_matches_status" CHECK ("meetup_matches"."status" in ('picking_times', 'confirmed', 'cancelled', 'expired')),
	CONSTRAINT "meetup_matches_routing_mode" CHECK ("meetup_matches"."routing_mode" in ('valhalla', 'estimated'))
);
--> statement-breakpoint
CREATE TABLE "meetup_places" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meetup_places_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"osm_key" text NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'town' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meetup_places_osm_key_unique" UNIQUE("osm_key")
);
--> statement-breakpoint
ALTER TABLE "meetup_checkins" ADD CONSTRAINT "meetup_checkins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_match_slots" ADD CONSTRAINT "meetup_match_slots_match_id_meetup_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."meetup_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD CONSTRAINT "meetup_matches_user_a_id_users_id_fk" FOREIGN KEY ("user_a_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD CONSTRAINT "meetup_matches_user_b_id_users_id_fk" FOREIGN KEY ("user_b_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD CONSTRAINT "meetup_matches_place_id_meetup_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."meetup_places"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_matches" ADD CONSTRAINT "meetup_matches_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meetup_match_slots_match_date_time_idx" ON "meetup_match_slots" USING btree ("match_id","event_date","start_time");--> statement-breakpoint
CREATE INDEX "meetup_matches_user_a_id_idx" ON "meetup_matches" USING btree ("user_a_id");--> statement-breakpoint
CREATE INDEX "meetup_matches_user_b_id_idx" ON "meetup_matches" USING btree ("user_b_id");--> statement-breakpoint
CREATE INDEX "meetup_matches_status_idx" ON "meetup_matches" USING btree ("status");--> statement-breakpoint
CREATE INDEX "meetup_places_lat_lon_idx" ON "meetup_places" USING btree ("lat","lon");
--> statement-breakpoint
INSERT INTO "meetup_places" ("osm_key", "name", "category", "city", "lat", "lon") VALUES
  ('seed:san-francisco', 'San Francisco', 'town', 'San Francisco', 37.7749, -122.4194),
  ('seed:oakland', 'Oakland', 'town', 'Oakland', 37.8044, -122.2712),
  ('seed:berkeley', 'Berkeley', 'town', 'Berkeley', 37.8715, -122.2730),
  ('seed:san-rafael', 'San Rafael', 'town', 'San Rafael', 37.9735, -122.5311),
  ('seed:mill-valley', 'Mill Valley', 'town', 'Mill Valley', 37.9060, -122.5450),
  ('seed:petaluma', 'Petaluma', 'town', 'Petaluma', 38.2324, -122.6367),
  ('seed:santa-rosa', 'Santa Rosa', 'town', 'Santa Rosa', 38.4405, -122.7144),
  ('seed:sebastopol', 'Sebastopol', 'town', 'Sebastopol', 38.4021, -122.8239),
  ('seed:healdsburg', 'Healdsburg', 'town', 'Healdsburg', 38.6105, -122.8692),
  ('seed:napa', 'Napa', 'town', 'Napa', 38.2975, -122.2869),
  ('seed:sonoma', 'Sonoma', 'town', 'Sonoma', 38.2919, -122.4580),
  ('seed:vallejo', 'Vallejo', 'town', 'Vallejo', 38.1041, -122.2566),
  ('seed:benicia', 'Benicia', 'town', 'Benicia', 38.0494, -122.1586),
  ('seed:walnut-creek', 'Walnut Creek', 'town', 'Walnut Creek', 37.9101, -122.0652),
  ('seed:concord', 'Concord', 'town', 'Concord', 37.9780, -122.0311),
  ('seed:livermore', 'Livermore', 'town', 'Livermore', 37.6819, -121.7680),
  ('seed:pleasanton', 'Pleasanton', 'town', 'Pleasanton', 37.6624, -121.8747),
  ('seed:fremont', 'Fremont', 'town', 'Fremont', 37.5485, -121.9886),
  ('seed:redwood-city', 'Redwood City', 'town', 'Redwood City', 37.4852, -122.2364),
  ('seed:palo-alto', 'Palo Alto', 'town', 'Palo Alto', 37.4419, -122.1430),
  ('seed:san-jose', 'San Jose', 'town', 'San Jose', 37.3382, -121.8863),
  ('seed:campbell', 'Campbell', 'town', 'Campbell', 37.2872, -121.9500),
  ('seed:santa-cruz', 'Santa Cruz', 'town', 'Santa Cruz', 36.9741, -122.0308),
  ('seed:half-moon-bay', 'Half Moon Bay', 'town', 'Half Moon Bay', 37.4636, -122.4286),
  ('seed:pacifica', 'Pacifica', 'town', 'Pacifica', 37.6138, -122.4869),
  ('seed:monterey', 'Monterey', 'town', 'Monterey', 36.6002, -121.8947),
  ('seed:morgan-hill', 'Morgan Hill', 'town', 'Morgan Hill', 37.1305, -121.6544),
  ('seed:gilroy', 'Gilroy', 'town', 'Gilroy', 37.0058, -121.5683),
  ('seed:davis', 'Davis', 'town', 'Davis', 38.5449, -121.7405),
  ('seed:woodland', 'Woodland', 'town', 'Woodland', 38.6785, -121.7733),
  ('seed:sacramento', 'Sacramento', 'town', 'Sacramento', 38.5816, -121.4944),
  ('seed:folsom', 'Folsom', 'town', 'Folsom', 38.6779, -121.1761),
  ('seed:roseville', 'Roseville', 'town', 'Roseville', 38.7521, -121.2880),
  ('seed:auburn', 'Auburn', 'town', 'Auburn', 38.8966, -121.0769),
  ('seed:grass-valley', 'Grass Valley', 'town', 'Grass Valley', 39.2191, -121.0611),
  ('seed:placerville', 'Placerville', 'town', 'Placerville', 38.7296, -120.7985),
  ('seed:vacaville', 'Vacaville', 'town', 'Vacaville', 38.3566, -121.9877),
  ('seed:fairfield', 'Fairfield', 'town', 'Fairfield', 38.2494, -122.0400),
  ('seed:stockton', 'Stockton', 'town', 'Stockton', 37.9577, -121.2908),
  ('seed:chico', 'Chico', 'town', 'Chico', 39.7285, -121.8375),
  ('seed:redding', 'Redding', 'town', 'Redding', 40.5865, -122.3917),
  ('seed:truckee', 'Truckee', 'town', 'Truckee', 39.3280, -120.1833),
  ('seed:south-lake-tahoe', 'South Lake Tahoe', 'town', 'South Lake Tahoe', 38.9399, -119.9772),
  ('seed:ukiah', 'Ukiah', 'town', 'Ukiah', 39.1502, -123.2078),
  ('seed:arcata', 'Arcata', 'town', 'Arcata', 40.8665, -124.0828),
  ('seed:eureka', 'Eureka', 'town', 'Eureka', 40.8021, -124.1637)
ON CONFLICT ("osm_key") DO NOTHING;
