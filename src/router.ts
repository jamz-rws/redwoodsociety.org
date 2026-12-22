import { initTRPC, TRPCError } from "@trpc/server";
import { z, ZodError } from "zod";
import { roles } from "./access";
import * as auth from "./auth";
import type { Db } from "./database";
import * as members from "./members";
import type { Throttle } from "./throttle";

export type Context = {
  db: Db;
  origin: string;
  throttle: Throttle;
  /** The visitor's IP address. */
  address: string;
  sessionCode: string | null;
  /** Null signs the browser out. */
  setSession: (code: string | null) => void;
};

const t = initTRPC.context<Context>().create({
  isDev: false,
  errorFormatter({ shape, error }) {
    if (error.cause instanceof ZodError) {
      return { ...shape, message: error.cause.issues[0]?.message ?? "Check what you entered." };
    }
    if (error.code === "INTERNAL_SERVER_ERROR") {
      return { ...shape, message: "Something went wrong on the server. Try again." };
    }
    return shape;
  },
});

const anyone = t.procedure;
const signedIn = t.procedure.use(async ({ ctx, next }) => {
  const { sessionCode } = ctx;
  const user = sessionCode === null ? null : await auth.userForSession(ctx.db, sessionCode);
  if (sessionCode === null || user === null) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in first." });
  }
  return next({ ctx: { ...ctx, user, sessionCode } });
});

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.-]{3,32}$/, {
    message: "Use 3 to 32 letters, numbers, dots, dashes or underscores for the username.",
  });
const displayName = z
  .string()
  .trim()
  .min(1, { message: "Enter a name." })
  .max(80, { message: "Use 80 characters or fewer for the name." });
const title = z.string().trim().max(80, { message: "Use 80 characters or fewer for the title." });
const password = z.string().max(256, { message: "Use 256 characters or fewer." });
const code = z.string().max(100);
const role = z.enum(roles);
const userId = z.int32();

export const appRouter = t.router({
  me: anyone.query(({ ctx }) =>
    ctx.sessionCode === null ? null : auth.userForSession(ctx.db, ctx.sessionCode)
  ),
  login: anyone
    // Not the username rule: that would answer a bad username differently.
    .input(z.object({ username: z.string().trim().toLowerCase().max(100), password }))
    .mutation(async ({ ctx, input }) => ctx.setSession(await auth.login(ctx, input))),
  logout: anyone.mutation(async ({ ctx }) => {
    if (ctx.sessionCode !== null) await auth.logout(ctx.db, ctx.sessionCode);
    ctx.setSession(null);
  }),
  acceptInvite: anyone
    .input(z.object({ code, username, displayName, password }))
    .mutation(async ({ ctx, input }) => ctx.setSession(await auth.acceptInvite(ctx.db, input))),
  acceptReset: anyone
    .input(z.object({ code, password }))
    .mutation(async ({ ctx, input }) => ctx.setSession(await auth.acceptReset(ctx.db, input))),

  setDisplayName: signedIn
    .input(z.object({ displayName }))
    .mutation(({ ctx, input }) => auth.setDisplayName(ctx.db, ctx.user.id, input.displayName)),
  changePassword: signedIn
    .input(z.object({ current: password, next: password }))
    .mutation(({ ctx, input }) =>
      auth.changePassword(ctx, { userId: ctx.user.id, code: ctx.sessionCode }, input)
    ),

  members: signedIn.query(({ ctx }) => members.listMembers(ctx.db, ctx.user)),
  invite: signedIn
    .input(z.object({ role }))
    .mutation(({ ctx, input }) => members.createInvite(ctx, ctx.user.id, input.role)),
  createReset: signedIn
    .input(z.object({ userId }))
    .mutation(({ ctx, input }) => members.createReset(ctx, ctx.user.id, input.userId)),
  setRole: signedIn
    .input(z.object({ userId, role }))
    .mutation(({ ctx, input }) => members.setRole(ctx.db, ctx.user.id, input.userId, input.role)),
  setTitle: signedIn
    .input(z.object({ userId, title }))
    .mutation(({ ctx, input }) => members.setTitle(ctx.db, ctx.user.id, input.userId, input.title)),
  removeMember: signedIn
    .input(z.object({ userId }))
    .mutation(({ ctx, input }) => members.removeMember(ctx.db, ctx.user.id, input.userId)),
});

export type AppRouter = typeof appRouter;
