CREATE TABLE "announcements" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "announcements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"body" text NOT NULL,
	"event_date" text,
	"end_date" text,
	"start_time" text,
	"end_time" text,
	"location" text DEFAULT '' NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"author_id" integer,
	"author_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_end_needs_start" CHECK ("announcements"."end_date" is null or "announcements"."event_date" is not null),
	CONSTRAINT "announcements_time_needs_date" CHECK ("announcements"."start_time" is null or "announcements"."event_date" is not null),
	CONSTRAINT "announcements_end_time_needs_start" CHECK ("announcements"."end_time" is null or "announcements"."start_time" is not null),
	CONSTRAINT "announcements_date_order" CHECK ("announcements"."end_date" is null or "announcements"."end_date" >= "announcements"."event_date")
);
--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;