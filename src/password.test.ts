import { expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "./password";

it("stores Argon2id parameters and a fresh salt beside each hash", async () => {
  const [a, b] = await Promise.all([
    hashPassword("one passphrase"),
    hashPassword("one passphrase"),
  ]);
  expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/);
  expect(a).not.toBe(b);
  expect(await verifyPassword("one passphrase", a)).toBe(true);
  expect(await verifyPassword("two passphrase", a)).toBe(false);
});

// From the Argon2 reference implementation's test.c.
it("verifies a published hash made with other parameters", async () => {
  const hash =
    "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
  expect(await verifyPassword("password", hash)).toBe(true);
  expect(await verifyPassword("passwore", hash)).toBe(false);
});

it("treats the same characters typed on different keyboards as one password", async () => {
  expect(
    await verifyPassword("cafe\u0301 passphrase", await hashPassword("caf\u00e9 passphrase"))
  ).toBe(true);
});

it("needs 10 characters and nothing else", () => {
  expect(passwordProblem("nine char")).toMatch(/10 characters/);
  expect(passwordProblem("ten chars!")).toBeNull();
  expect(passwordProblem("🌲".repeat(9))).toMatch(/10 characters/);
});

it.each([
  "1234567890",
  "123456789012345",
  "Password123",
  "Password12345678",
  "PasswordPassword",
  "correct horse battery staple",
  "aaaaaaaaaaaaaaaaaaaa",
  "abcabcabcabcabcabc",
  "Redwood Society",
  "The Redwood Society",
])("rejects the common password %s", (password) => {
  expect(passwordProblem(password)).toMatch(/easy to guess/);
});

it("rejects the person's own names", () => {
  expect(passwordProblem("Bartholomew Smithson", ["bartholomewsmithson"])).toMatch(/easy to guess/);
});
