# Database

Postgres. `schema.ts` describes the tables, and `migrations/` has the SQL that creates them.

To change a table, edit `schema.ts`, run `npm run db:generate -- --name <what-changed>`, read the SQL it writes, and commit both. Never edit a migration that is on `main`.

Rolling the server back does not undo a migration, so the previous version of the backend has to work with the new tables. Add first, and remove in a later deploy.
