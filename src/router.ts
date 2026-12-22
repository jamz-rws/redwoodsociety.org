import { initTRPC } from "@trpc/server";
import { z, ZodError } from "zod";
import { roles } from "./access";
import * as announcements from "./announcements";
import * as auth from "./auth";
import * as calendarFeed from "./calendar-feed";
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
  const user = await auth.requireUser(ctx.db, ctx.sessionCode);
  return next({ ctx: { ...ctx, user, sessionCode: ctx.sessionCode ?? "" } });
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
const announcementId = z.int32();
const announcementTitle = z
  .string()
  .trim()
  .min(1, { message: "Enter a title." })
  .max(120, { message: "Use 120 characters or fewer for the title." });
const announcementBody = z
  .string()
  .trim()
  .min(1, { message: "Enter a message." })
  .max(8000, { message: "Use 8,000 characters or fewer for the message." });
const isoDate = z.string().trim().max(10).nullable();
const hhmmTime = z.string().trim().max(5).nullable();
const announcementLocation = z
  .string()
  .trim()
  .max(120, { message: "Use 120 characters or fewer for the location." })
  .default("");
const announcementFields = {
  title: announcementTitle,
  body: announcementBody,
  eventDate: isoDate,
  endDate: isoDate,
  startTime: hhmmTime,
  endTime: hhmmTime,
  location: announcementLocation,
};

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
    .mutation(async ({ ctx, input }) => ctx.setSession(await auth.acceptInvite(ctx, input))),
  acceptReset: anyone
    .input(z.object({ code, password }))
    .mutation(async ({ ctx, input }) => ctx.setSession(await auth.acceptReset(ctx, input))),

  setDisplayName: signedIn
    .input(z.object({ displayName }))
    .mutation(({ ctx, input }) => auth.setDisplayName(ctx.db, ctx.sessionCode, input.displayName)),
  changePassword: signedIn
    .input(z.object({ current: password, next: password }))
    .mutation(({ ctx, input }) => auth.changePassword(ctx, ctx.sessionCode, input)),

  members: signedIn.query(({ ctx }) => members.listMembers(ctx.db, ctx.user)),
  invite: signedIn
    .input(z.object({ role }))
    .mutation(({ ctx, input }) => members.createInvite(ctx, ctx.sessionCode, input.role)),
  createReset: signedIn
    .input(z.object({ userId }))
    .mutation(({ ctx, input }) => members.createReset(ctx, ctx.sessionCode, input.userId)),
  setRole: signedIn
    .input(z.object({ userId, role }))
    .mutation(({ ctx, input }) =>
      members.setRole(ctx.db, ctx.sessionCode, input.userId, input.role)
    ),
  setTitle: signedIn
    .input(z.object({ userId, title }))
    .mutation(({ ctx, input }) =>
      members.setTitle(ctx.db, ctx.sessionCode, input.userId, input.title)
    ),
  removeMember: signedIn
    .input(z.object({ userId }))
    .mutation(({ ctx, input }) => members.removeMember(ctx.db, ctx.sessionCode, input.userId)),

  announcements: signedIn
    .input(z.object({ includeArchived: z.boolean().default(false) }).optional())
    .query(({ ctx, input }) =>
      announcements.listAnnouncements(ctx.db, ctx.user, input?.includeArchived ?? false)
    ),
  createAnnouncement: signedIn
    .input(z.object({ ...announcementFields, pinned: z.boolean().default(false) }))
    .mutation(({ ctx, input }) => announcements.createAnnouncement(ctx.db, ctx.sessionCode, input)),
  updateAnnouncement: signedIn
    .input(z.object({ id: announcementId, ...announcementFields }))
    .mutation(({ ctx, input: { id, ...fields } }) =>
      announcements.updateAnnouncement(ctx.db, ctx.sessionCode, id, fields)
    ),
  setAnnouncementPinned: signedIn
    .input(z.object({ id: announcementId, pinned: z.boolean() }))
    .mutation(({ ctx, input }) =>
      announcements.setAnnouncementPinned(ctx.db, ctx.sessionCode, input.id, input.pinned)
    ),
  setAnnouncementArchived: signedIn
    .input(z.object({ id: announcementId, archived: z.boolean() }))
    .mutation(({ ctx, input }) =>
      announcements.setAnnouncementArchived(ctx.db, ctx.sessionCode, input.id, input.archived)
    ),

  calendarSubscription: signedIn.query(({ ctx }) =>
    calendarFeed.getCalendarSubscription(ctx.db, ctx.user.id)
  ),
  rotateCalendarSubscription: signedIn.mutation(({ ctx }) =>
    calendarFeed.rotateCalendarSubscription(ctx.db, ctx.origin, ctx.sessionCode)
  ),
  revokeCalendarSubscription: signedIn.mutation(({ ctx }) =>
    calendarFeed.revokeCalendarSubscription(ctx.db, ctx.sessionCode)
  ),
});

export type AppRouter = typeof appRouter;
