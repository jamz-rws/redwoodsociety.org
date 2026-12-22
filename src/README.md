# Backend

A Node server for accounts: signing in, invites, password resets, roles. Caddy serves the static site and passes `/trpc/` to this.

## Roles

Everyone has one of four roles: associate, member, leadership, admin. `access.ts` is the whole table of who may do what, and every check goes through its `can()`.

- Leadership can invite associates and members, move people between those two roles, make password reset links for them, and set member titles.
- Only admins can manage leadership and admin accounts or remove accounts.
- There is always at least one admin. Have two: an admin who forgets their password needs another admin to make the reset link.

A new password, by reset or by choice, signs the account's other devices out. It also cancels every unused link to the account and every unused invite or reset link the account made, so send new ones. A role change signs the account out everywhere and cancels the same links.

Every role change is logged in the `role_changes` table.

## Run

`npm run build:server` writes `build/server/`, which runs on Node 24.7 or later with no `node_modules`. Run `migrate` before `serve` each time you deploy.

```sh
node build/server/src/main.cjs migrate      # create or update the tables
node build/server/src/main.cjs first-admin  # print an invite link, on a new server only
node build/server/src/main.cjs serve
```

| Setting        | Example                      | Used by                |
| -------------- | ---------------------------- | ---------------------- |
| `DATABASE_URL` | `postgresql:///redwood`      | all                    |
| `ORIGIN`       | `https://redwoodsociety.org` | `first-admin`, `serve` |
| `PORT`         | `3000`                       | `serve`                |

A `DATABASE_URL` with no host uses the socket in `/run/postgresql` as the current Linux user, or `PGHOST` if that is set.

To develop, run `make dev`, and in a second terminal:

```sh
export DATABASE_URL=postgresql://localhost/redwood ORIGIN=http://localhost:5173 PORT=3000
npx tsx src/main.ts migrate
npx tsx src/main.ts first-admin
npx tsx watch src/main.ts serve
```

Safari refuses the sign-in cookie on `http://localhost`. Use Firefox or Chrome.
