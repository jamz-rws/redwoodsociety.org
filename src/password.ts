import { argon2, randomBytes, timingSafeEqual, type Argon2Parameters } from "node:crypto";
import { promisify } from "node:util";
import { commonPasswords } from "./common-passwords";

const derive = promisify<"argon2id", Argon2Parameters, Buffer>(argon2);

const MIN_LENGTH = 15;
/** Accents can be typed as one character or two. This makes them the same. */
const normalize = (password: string) => password.normalize("NFKC");
const base64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/** Argon2id at OWASP's minimum, in the standard format that keeps the parameters with the hash. */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const cost = { memory: 19_456, passes: 2, parallelism: 1 };
  const message = normalize(password);
  const hash = await derive("argon2id", { message, nonce, tagLength: 32, ...cost });
  return `$argon2id$v=19$m=${cost.memory},t=${cost.passes},p=${cost.parallelism}$${base64(nonce)}$${base64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w+/]+)\$([\w+/]+)$/.exec(stored);
  if (!match) throw new Error("unreadable password hash");
  const [, memory, passes, parallelism, nonce = "", hash = ""] = match;
  const expected = Buffer.from(hash, "base64");
  const actual = await derive("argon2id", {
    message: normalize(password),
    nonce: Buffer.from(nonce, "base64"),
    tagLength: expected.length,
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
  });
  return timingSafeEqual(actual, expected);
}

const squash = (s: string) =>
  normalize(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Why this password can't be used, or null if it can. `names` are the person's own. */
export function passwordProblem(password: string, names: string[] = []): string | null {
  if ([...normalize(password)].length < MIN_LENGTH) {
    return `Use at least ${MIN_LENGTH} characters. A few random words work well.`;
  }
  const squashed = squash(password);
  const easy =
    commonPasswords.has(squashed) ||
    names.some((name) => squash(name) === squashed) ||
    /^(.{1,8})\1+$/u.test(squashed) ||
    /^(.{1,8})\1+$/u.test(password);
  return easy ? "That password is easy to guess. Choose a different one." : null;
}
