// Runs the server tests against a real Postgres in a throwaway Docker container.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    postgresUrl: string;
  }
}

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

export default async function setup(project: TestProject) {
  const name = `redwood-test-${randomUUID()}`;
  try {
    docker(
      ...["run", "--detach", "--rm", "--name", name],
      ...["--env", "POSTGRES_HOST_AUTH_METHOD=trust", "--publish", "127.0.0.1::5432"],
      ...["--tmpfs", "/var/lib/postgresql", "postgres:19-alpine"]
    );
  } catch (cause) {
    throw new Error(
      "The server tests need Docker. Start Docker and try again, or run only the site's tests: npx vitest run --project web",
      { cause }
    );
  }
  const teardown = () => void docker("rm", "--force", "--volumes", name);

  try {
    const url = `postgresql://postgres@${docker("port", name, "5432/tcp")}/postgres`;
    await waitFor(url);
    project.provide("postgresUrl", url);
  } catch (error) {
    teardown();
    throw error;
  }
  return teardown;
}

async function waitFor(connectionString: string) {
  for (let tries = 0; ; tries++) {
    const client = new pg.Client({ connectionString });
    client.on("error", () => {});
    try {
      await client.connect();
      await client.end();
      return;
    } catch (error) {
      if (tries >= 150) throw error;
      await sleep(200);
    }
  }
}
