CREATE TABLE "meetup_match_suggestions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "meetup_match_suggestions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"match_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"place_id" integer,
	"place_name" text NOT NULL,
	"place_city" text DEFAULT '' NOT NULL,
	"place_category" text DEFAULT '' NOT NULL,
	"place_lat" double precision NOT NULL,
	"place_lon" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meetup_match_suggestions" ADD CONSTRAINT "meetup_match_suggestions_match_id_meetup_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."meetup_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_match_suggestions" ADD CONSTRAINT "meetup_match_suggestions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_match_suggestions" ADD CONSTRAINT "meetup_match_suggestions_place_id_meetup_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."meetup_places"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meetup_match_suggestions_match_user_idx" ON "meetup_match_suggestions" USING btree ("match_id","user_id");