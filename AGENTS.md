# Agents

This file is the complete briefing for humans and agents working in this repo. `README.md` is the
short overview; `src/README.md` covers running the backend; `db/README.md` covers migrations. If
any of them disagree with the code, fix whichever is wrong.

## What this repo is

This repo holds both the public website [redwoodsociety.org](https://redwoodsociety.org) and the
backend for member accounts:

- **Website (`web/`):** a Vite + React 18 app prerendered to static HTML (`build/web`), one file
  per page.
- **Backend (`src/`):** a small Node 24.7+ server using tRPC and Drizzle ORM over PostgreSQL
  (`build/server/src/main.cjs`), bundled with esbuild so production needs no `node_modules`.
- **Database (`db/`):** Drizzle schema and SQL migrations copied into `build/server/db/migrations`.

**This repo is public.** Never commit secrets, member data, or private planning documents (such as
`redwoodsociety.pdf` if it exists locally). Never run `git add .` or `git add -A` blindly.

## Deploy path

`jamz-rws/iac` describes the physical server (`redwood`) and pins an exact commit of this repo in
its `flake.lock`:

1. Merging to `main` here is how changes ship.
2. `jamz-rws/iac`'s `Update` workflow checks for new commits every 15 minutes, runs its checks, and
   merges the updated `flake.lock`.
3. `redwood` pulls `jamz-rws/iac` `main` every 5 minutes, builds both outputs (`out` for Caddy's
   static files in `build/web`, `server` for `redwood-backend` in `build/server`), runs
   `main.cjs migrate` before every start, and restarts the service.

Caddy serves `build/web` and proxies `/trpc/*` to `redwood-backend` on `127.0.0.1:3000`. The
backend runs as the Linux user `redwood`, connects to Postgres via peer auth on `/run/postgresql`,
and cannot reach the internet.

## Layout and commands

| Path                       | What it is                                                                        |
| -------------------------- | --------------------------------------------------------------------------------- |
| `web/`                     | Static site, account UI (`web/src/account/`), styles, and prerender script        |
| `src/`                     | tRPC backend, auth, access matrix, password hashing, throttling, and server tests |
| `db/`                      | Drizzle schema (`schema.ts`) and committed SQL migrations (`migrations/`)         |
| `etc/`                     | Stub pointing to `jamz-rws/iac`                                                   |
| `Makefile`                 | Developer entry points (`make` lists them)                                        |
| `.github/workflows/ci.yml` | Runs `npm ci`, `npm run lint`, `npm test`, and `npm run build`                    |

```sh
make setup    # npm ci (Node version in .nvmrc; >=24.7.0 for built-in Argon2id)
make dev      # Vite dev server on http://localhost:5173 (proxies /trpc to 127.0.0.1:3000)
make build    # static site into build/web, server bundle into build/server
make test     # Vitest: web unit tests + server tests against throwaway Postgres in Docker
make check    # eslint, tsc -p web --noEmit, prettier --check
make format   # eslint --fix and prettier --write
```

Full-stack local dev runs `make dev` in one terminal and the backend in another:

```sh
export DATABASE_URL=postgresql://localhost/redwood ORIGIN=http://localhost:5173 PORT=3000
npx tsx src/main.ts migrate
npx tsx src/main.ts first-admin
npx tsx watch src/main.ts serve
```

Safari refuses the `__Host-session` cookie (`Secure`) on plain `http://localhost`. Use Chrome or
Firefox for local testing.

### Git conventions

- Remote uses the SSH host alias `git@github-jamz-rws:jamz-rws/redwoodsociety.org.git`.
- Commit as `jamz <jamz@redwoodsociety.org>` with `commit.gpgsign false`.
- Commit messages are full sentences ending in a period, with a short body explaining why, and
  signed off with `git commit -s`.
- Branch names for tracked issues use `<issue>_<slug>` (for example `6_calendar-subscription`), and
  PR bodies follow `.github/pull_request_template.md` with `Closes #<N>`.
- Stage files explicitly. Use American spelling.

## Auth and access model

### Why fixed roles + discrete read/write areas

Everyone has exactly one of four fixed roles, ordered from least to most access:
`associate`, `member`, `leadership`, `admin`.

This was chosen deliberately over user-defined IAM-style roles and policy languages so anyone can
answer "who can do this?" at a glance without configuring or debugging custom roles.

- `users.title` (e.g. "President", "Treasurer") is a display label only. Only leadership and admins
  can set it, and it grants no permissions.
- `src/access.ts` is the single source of truth. Both backend checks (`src/members.ts`) and UI
  visibility/guides (`web/src/account/AccountApp.tsx`, `Members.tsx`, `RolesGuide.tsx`) import
  from it. `src/access.test.ts` duplicates the table intentionally so changing permissions takes
  two deliberate edits.

| Area                                                | Associate | Member | Leadership | Admin |
| --------------------------------------------------- | --------- | ------ | ---------- | ----- |
| `announcements`                                     | read      | write  | write      | write |
| `feed`                                              | read      | write  | write      | write |
| `meetups`                                           | write     | write  | write      | write |
| `profiles`                                          | –         | read   | write      | write |
| `chats`                                             | –         | read   | write      | write |
| `jobs`                                              | –         | read   | write      | write |
| `amenities`                                         | –         | read   | write      | write |
| `membership` (invites, resets, associate ↔ member)  | –         | –      | write      | write |
| `admin` (leadership & admin roles, remove accounts) | –         | –      | –          | write |

`"write"` implies `"read"`; `–` means no access. One exception sits outside the matrix:
everyone can read and edit their own profile (`type === "profiles" && id === user.id`), except
their title and role (handled without an `id` so self-profile access does not bypass them).

**Planned extension (named resources):** every check goes through
`can(user, action, { type, id })` even though `id` is only used for self-profiles today. When
per-item access is needed (such as a board-only chat or a specific document), add a resource ACL
table and check it inside `can()` before falling back to the role matrix, so callers do not have
to change.

### Why invite-only links + passwords (no email, no OAuth)

There are no email addresses in the database, no email-sending service to maintain, and no
third-party login provider (such as Google):

1. Leadership or admins create a one-time invite link (expires in 7 days) or password reset link
   (expires in 1 day) on `/members/` and send it privately out-of-band (e.g., over Signal).
2. `areaForRole(role)` requires `membership` write for `associate`/`member` accounts and `admin`
   write for `leadership`/`admin` accounts, so leadership cannot invite, reset, or change the role
   of leadership or admins.
3. The link secret sits in the URL fragment (`https://redwoodsociety.org/invite/#<code>`), which
   browsers never send in HTTP requests or server logs. `AccountApp.tsx` preserves the initial hash
   so the "Skip to content" `#main` link does not clobber it.
4. On a fresh server with no admins, the owner runs `redwood-first-admin` (wrapping
   `main.cjs first-admin` on the box). It replaces any previous first-admin link and refuses once
   any admin exists. Always keep at least two admins so a locked-out admin can get a reset link.

## Security invariants

Do not weaken any of these without an explicit owner decision:

- **Passwords (`src/password.ts`, `web/src/account/form.tsx`):** hashed with Node's built-in
  Argon2id (`node:crypto`), NFKC-normalized before hashing/verifying, OWASP minimum cost
  (`m=19456, t=2, p=1`, 16-byte random nonce, 32-byte tag), compared with `timingSafeEqual`.
  Minimum 10 characters; rejects entries matching `src/common-passwords.ts`, the user's username
  or display name, or repeated 1–8 character patterns. `NewPasswordField` requires confirmation
  (`validatePasswordConfirm`) before submit and shares a single "Show passwords" toggle;
  `minLength` stays off the confirmation input so a shorter typo reports a mismatch instead of a
  length warning.
- **Sessions & CSRF (`src/server.ts`, `src/auth.ts`, `src/database.ts`):** session and link codes
  are 32 random bytes (`base64url`). Only their SHA-256 hex hashes are stored in Postgres. The
  cookie uses the `__Host-` prefix (`__Host-session=...; Path=/; HttpOnly; Secure; SameSite=Lax;
Max-Age=2592000`, 30 days). Every non-`GET`/`HEAD` request must carry an exact `Origin` matching
  the configured `ORIGIN`. All responses set `Cache-Control: no-store`. tRPC runs with
  `basePath: "/trpc/"`, `allowBatching: false`, and `maxBodySize: 65_536`.
- **Timing & account enumeration (`src/auth.ts`, `src/router.ts`):** `login` checks a pre-hashed
  decoy Argon2id hash when the username is unknown, uses a relaxed input schema so invalid
  usernames do not fail differently, and returns the same error message for unknown user and bad
  password. `acceptInvite` verifies the invite link before checking username uniqueness or hashing
  the password, so junk links cost nothing and strangers cannot probe taken usernames.
- **Serialization & revocation (`src/database.ts`, `src/auth.ts`, `src/members.ts`):** mutations
  run inside `oneAtATime(db, ...)` (`pg_advisory_xact_lock(1)`) and re-check `requireUser` (and
  current `passwordHash` for password changes/logins) inside the lock so concurrent requests
  cannot sneak past a logout, reset, or role change. The last admin cannot be demoted or removed
  (`CONFLICT`).
  - Changing your own password signs out your _other_ sessions.
  - Resetting a password or changing a role signs out _all_ sessions for that user.
  - Changing a password, resetting a password, or changing a role deletes every unused link _to_
    that user _and_ every unused link _created by_ that user (so a hijacked account cannot retain
    backdoor invites/resets).
  - `role_changes` records creations, role changes, and removals with copied `userId`/`username`
    and no foreign keys, so the audit trail survives account deletion.
- **Throttling (`src/throttle.ts`, `src/server.ts`):** exponential backoff (`2^(count - free)`
  seconds, capped at 60s, forgotten after 1 hour of inactivity) after 5 free failures per
  `(IP, username)` and 30 per `IP`. Applied to logins and one-time link attempts (`"one-time
link"`). Client IP comes from the last entry in `X-Forwarded-For` (appended by Caddy), falling
  back to `req.socket.remoteAddress`.
- **Public/private split (`web/src/main.tsx`, `web/src/page.ts`, `web/src/page.test.ts`):**
  `AccountApp` is dynamically imported only on account pages (`login`, `invite`, `reset`,
  `announcements`, `feed`, `meetups`, `members`, `account`), which carry `<meta name="robots" content="noindex" />`.
  The homepage links only to `/login/` from its sticky topnav wordmark bar and does not load
  account code or mention any other account routes. `MeetupMap` (MapLibre GL + PMTiles) is lazily
  imported only on `/meetups/`.

## Database and migrations

Fifteen tables live in `db/schema.ts`:

| Table                      | Purpose                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                    | Lowercase unique `username`, `displayName`, display-only `title`, `role`, `passwordHash`                                                                                                                                                                                                                                                            |
| `sessions`                 | `codeHash` PK, `userId` FK (`onDelete: cascade`), `expiresAt`                                                                                                                                                                                                                                                                                       |
| `links`                    | `codeHash` PK, `role` or `userId` (check constraint `num_nonnulls(role, user_id) = 1`), `createdBy` (null for first admin), `expiresAt`                                                                                                                                                                                                             |
| `role_changes`             | Append-only audit log with no FKs; `oldRole` null on create, `newRole` null on delete, `changedBy` null for first admin                                                                                                                                                                                                                             |
| `announcements`            | Posts and optional Pacific-time calendar events (`shareCode` for `/a/<code>` Open Graph previews leaking title only, `eventDate`, `endDate`, `startTime`, `endTime`, `location`), `pinned`, `archived`, `authorId` (`onDelete: set null`), snapshot `authorName`                                                                                    |
| `calendar_tokens`          | One SHA-256-hashed read-only `.ics` capability token per user (`userId` PK FK `onDelete: cascade`), served at `/calendar/<token>.ics` and revoked on rotate/revoke/reset/role change                                                                                                                                                                |
| `feeds`                    | RSS feed metadata (`slug` unique, `title`, `description`). Only `the-redwood-society` is exposed in the UI today                                                                                                                                                                                                                                    |
| `feed_entries`             | RSS entries scoped to `(feed_id, guid)` unique, `guidIsPermalink`, `url` (tracking params stripped), `title`, `channel`, `platform`, `paid`, `description`, `author`, `categories`, optional complete `enclosure_*` triple, `publishedAt`                                                                                                           |
| `rss_tokens`               | One SHA-256-hashed read-only RSS capability token per user (`userId` PK FK `onDelete: cascade`), served at `/rss/<token>.xml` and revoked on rotate/revoke/reset/role change                                                                                                                                                                        |
| `meetup_places`            | Local Northern California towns and OSM points of interest (`osmKey` unique, `name`, `category`, `city`, `lat`, `lon`), seeded with towns in migration `0006` and updated via `main.cjs import-places`                                                                                                                                              |
| `meetup_checkins`          | Ephemeral 2-person hangout pool check-ins (up to 5 open per user, rounded `lat`/`lon`, optional preferred place, `windowKind`, `maxDriveMinutes`, `expiresAt`); editable until matched, purged on match, leave, or expiry                                                                                                                           |
| `meetup_matches`           | 2-person matches (`picking_times`/`confirmed`/`cancelled`/`expired`), midpoint spot, promoted location, confirmed `eventDate`/`startTime`/`endTime`, `archived`, drive times, `routingMode` (`valhalla`/`estimated`), candidate spots, and per-user route shapes (cleared on confirm/cancel/expire and never exposed); synced with its announcement |
| `meetup_match_slots`       | Candidate Pacific-time slots offered for a pending match (`userAOk`/`userBOk`); overlapping selection auto-confirms and inserts an announcement when a location is promoted                                                                                                                                                                         |
| `meetup_match_suggestions` | One place suggestion per participant on an active match (`(match_id, user_id)` unique); either participant can promote a suggestion to the final meetup location                                                                                                                                                                                    |
| `meetup_match_attendees`   | Additional members who joined a confirmed meetup after it was posted (`(match_id, user_id)` unique), with optional note; synced into the linked announcement                                                                                                                                                                                        |

To change tables, edit `db/schema.ts`, run `npm run db:generate -- --name <what-changed>`, inspect
the SQL, and commit both. Never edit a migration that has landed on `main`. Because NixOS
rollbacks do not undo database migrations, always keep migrations compatible with the previous
version of the backend (add first, remove in a later deploy).

## Known limits and planned follow-ups

- **In-memory throttle:** restarts clear failure counts, and IPv6 addresses are not grouped by
  `/64`. Move to Postgres if there is ever more than one server process.
- **Global advisory lock (`oneAtATime`):** marked `# ponytail:` in `src/database.ts`; switch to
  row-level locking if sign-ins ever queue.
- **Common password list:** checked against the small built-in list in `src/common-passwords.ts`,
  not a breached-password database.
- **No 2FA yet:** planned second factor for `leadership` and `admin` accounts.
- **No UI for `role_changes`:** role history is logged in Postgres only.
- **Unbuilt areas:** `chats`, `jobs`, and `amenities` exist in `src/access.ts` and
  `RolesGuide.tsx`, but their backend/UI features are not built yet.
- **Deferred named-resource ACLs:** `can(..., { type, id })` is ready for per-item rules when
  features need them.
