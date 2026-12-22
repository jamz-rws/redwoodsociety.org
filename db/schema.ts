import { sql } from "drizzle-orm";
import { check, integer, pgEnum, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { roles } from "../src/access";

export const role = pgEnum("role", roles);

const id = () => integer().primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const expiresAt = () => timestamp("expires_at", { withTimezone: true }).notNull();

export const users = pgTable("users", {
  id: id(),
  /** Always lowercase; the API's validation sees to it. */
  username: text().notNull().unique(),
  displayName: text("display_name").notNull(),
  /** A label such as "Treasurer". It grants nothing. */
  title: text().notNull().default(""),
  role: role().notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  codeHash: text("code_hash").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: expiresAt(),
});

/** One-time links. An invite carries the new account's role, a reset carries the account. */
export const links = pgTable(
  "links",
  {
    codeHash: text("code_hash").primaryKey(),
    role: role(),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Null for the first admin's invite, which is made on the server. */
    createdBy: integer("created_by").references(() => users.id, { onDelete: "cascade" }),
    expiresAt: expiresAt(),
  },
  (t) => [check("links_invite_or_reset", sql`num_nonnulls(${t.role}, ${t.userId}) = 1`)]
);

/** A log. It copies names and has no foreign keys, so it outlives the accounts in it. */
export const roleChanges = pgTable("role_changes", {
  id: id(),
  userId: integer("user_id").notNull(),
  username: text().notNull(),
  /** Null when the account was created. */
  oldRole: role("old_role"),
  /** Null when the account was removed. */
  newRole: role("new_role"),
  /** Null for the first admin. */
  changedBy: text("changed_by"),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
});
