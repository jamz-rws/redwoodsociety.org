ALTER TABLE "feed_entries" ADD COLUMN "channel" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "feed_entries" ADD COLUMN "platform" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "feed_entries" ADD COLUMN "paid" boolean DEFAULT false NOT NULL;--> statement-breakpoint
WITH parsed AS (
	SELECT
		id,
		title,
		array_remove(ARRAY(SELECT btrim(p) FROM unnest(string_to_array(title, ' | ')) AS p), '') AS parts
	FROM "feed_entries"
	WHERE (title LIKE '% | %' OR title ~* '\[paid(\s+content)?\]')
		AND channel = ''
		AND platform = ''
),
split AS (
	SELECT
		id,
		CASE
			WHEN cardinality(parts) >= 3 THEN array_to_string(parts[1:cardinality(parts) - 2], ' | ')
			WHEN cardinality(parts) = 2 THEN parts[1]
			ELSE title
		END AS raw_title,
		CASE
			WHEN cardinality(parts) >= 3 THEN parts[cardinality(parts) - 1]
			WHEN cardinality(parts) = 2 AND lower(parts[2]) NOT IN (
				'youtube', 'substack', 'rss', 'spotify', 'rumble', 'podomatic',
				'x', 'twitter', 'vimeo', 'odysee', 'apple podcasts', 'soundcloud'
			) THEN parts[2]
			ELSE ''
		END AS channel,
		CASE
			WHEN cardinality(parts) >= 3 THEN parts[cardinality(parts)]
			WHEN cardinality(parts) = 2 AND lower(parts[2]) IN (
				'youtube', 'substack', 'rss', 'spotify', 'rumble', 'podomatic',
				'x', 'twitter', 'vimeo', 'odysee', 'apple podcasts', 'soundcloud'
			) THEN parts[2]
			ELSE ''
		END AS platform
	FROM parsed
)
UPDATE "feed_entries" AS e
SET
	title = btrim(regexp_replace(s.raw_title, '\s*\[paid(\s+content)?\]', '', 'gi')),
	channel = s.channel,
	platform = s.platform,
	paid = CASE
		WHEN s.raw_title ~* '\[paid(\s+content)?\]' THEN true
		ELSE e.paid
	END
FROM split AS s
WHERE e.id = s.id;