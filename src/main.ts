import { readFileSync } from "node:fs";
import { connect, migrate, type Db } from "./database";
import { importMeetupPlaces, type MeetupPlaceImport } from "./meetups";
import { createFirstAdminLink } from "./members";
import { createAppServer } from "./server";

const USAGE = `Usage: main.cjs <command>

  migrate        create or update the database tables
  first-admin    print an invite link for the first admin
  import-places  upsert meetup places from a JSON file or "-" (stdin)
  serve          run the server on 127.0.0.1

Settings, from the environment:
  DATABASE_URL   all commands         postgresql:///redwood
  ORIGIN         first-admin, serve   https://redwoodsociety.org
  PORT           serve                3000
  VALHALLA_URL   serve (optional)     http://127.0.0.1:8002
`;

/** A mistake the reader can fix, shown without a stack trace. */
class Problem extends Error {}

function setting(name: string, example: string): string {
  const value = process.env[name];
  if (!value) throw new Problem(`Set ${name}, for example ${name}=${example}`);
  return value;
}

function origin(): string {
  const value = setting("ORIGIN", "https://redwoodsociety.org");
  if (!URL.canParse(value) || new URL(value).origin !== value) {
    throw new Problem(`ORIGIN is ${value}. It should look like https://redwoodsociety.org`);
  }
  return value;
}

function port(): number {
  const value = Number(setting("PORT", "3000"));
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new Problem("PORT should be a number from 1 to 65535.");
  }
  return value;
}

async function withDatabase(work: (db: Db) => Promise<void>): Promise<void> {
  const db = connect(setting("DATABASE_URL", "postgresql:///redwood"));
  try {
    await work(db);
  } finally {
    await db.$client.end();
  }
}

async function main(command: string | undefined): Promise<void> {
  switch (command) {
    case "migrate":
      return withDatabase(async (db) => {
        await migrate(db);
        console.log("The database is up to date.");
      });
    case "first-admin": {
      const site = origin();
      return withDatabase(async (db) => {
        const url = await createFirstAdminLink({ db, origin: site });
        console.log(`Open this link to create the first admin. It works once, for 7 days.\n${url}`);
      });
    }
    case "import-places": {
      const source = process.argv[3];
      if (!source) throw new Problem("Pass a JSON file path or '-' for stdin.");
      const raw = readFileSync(source === "-" ? 0 : source, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) throw new Problem("Expected a JSON array of places.");
      return withDatabase(async (db) => {
        const count = await importMeetupPlaces(db, parsed as MeetupPlaceImport[]);
        console.log(`Imported ${count} meetup places.`);
      });
    }
    case "serve": {
      const [site, listenOn] = [origin(), port()];
      const db = connect(setting("DATABASE_URL", "postgresql:///redwood"));
      const server = createAppServer({ db, origin: site });
      server.on("error", (error) => {
        console.error(error.message);
        process.exit(1);
      });
      server.listen(listenOn, "127.0.0.1", () =>
        console.log(`Listening on http://127.0.0.1:${listenOn}`)
      );
      return;
    }
    case "-h":
    case "--help":
    case "help":
      console.log(USAGE);
      return;
    default:
      throw new Problem(command === undefined ? USAGE : `No command "${command}".\n\n${USAGE}`);
  }
}

main(process.argv[2]).catch((error: Error) => {
  const cause = (error.cause ?? error) as Error & { code?: string };
  if (cause.code === "42P01") console.error("The database has no tables yet. Run migrate first.");
  else console.error(cause.message || cause);
  process.exitCode = 1;
});
