import { initTRPC } from "@trpc/server";
import { z, ZodError } from "zod";
import { announcementKinds } from "../db/schema";
import { roles } from "./access";
import * as announcements from "./announcements";
import * as auth from "./auth";
import * as calendarFeed from "./calendar-feed";
import type { Db } from "./database";
import * as feed from "./feed";
import * as meetups from "./meetups";
import * as members from "./members";
import type { Throttle } from "./throttle";
import type { RoutingEngine } from "./valhalla";

export type Context = {
  db: Db;
  origin: string;
  routing: RoutingEngine | null;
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
const feedEntryId = z.int32();
const feedEntryFields = {
  url: z
    .string()
    .trim()
    .max(feed.URL_MAX + 500),
  title: z.string().trim().max(feed.TITLE_MAX),
  channel: z.string().max(feed.CHANNEL_MAX).nullable().optional(),
  platform: z.string().max(feed.PLATFORM_MAX).nullable().optional(),
  description: z.string().max(feed.DESCRIPTION_MAX).nullable().optional(),
  author: z.string().max(feed.AUTHOR_MAX).nullable().optional(),
  categories: z.string().max(feed.CATEGORIES_MAX).nullable().optional(),
  publishedAt: z.string().trim().max(64).nullable().optional(),
  enclosureUrl: z.string().trim().max(feed.URL_MAX).nullable().optional(),
  enclosureType: z.string().trim().max(200).nullable().optional(),
  enclosureLength: z.int32().positive().nullable().optional(),
};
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
  kind: z.enum(announcementKinds),
  title: announcementTitle,
  body: announcementBody,
  eventDate: isoDate,
  endDate: isoDate,
  startTime: hhmmTime,
  endTime: hhmmTime,
  location: announcementLocation,
};
const customPlaceSchema = z.object({
  name: z.string().trim().min(1).max(meetups.CUSTOM_PLACE_MAX),
  lat: z.number().finite(),
  lon: z.number().finite(),
  category: z.string().trim().max(40).optional(),
  city: z.string().trim().max(meetups.AREA_LABEL_MAX).optional(),
});
const checkinFields = {
  lat: z.number().finite(),
  lon: z.number().finite(),
  areaLabel: z.string().trim().max(meetups.AREA_LABEL_MAX).default(""),
  note: z.string().trim().max(meetups.NOTE_MAX).default(""),
  windowKind: z.enum(meetups.WINDOW_KINDS),
  maxDriveMinutes: z
    .int32()
    .min(meetups.MIN_DRIVE_MINUTES)
    .max(meetups.MAX_DRIVE_MINUTES)
    .default(75),
  placeId: z.int32().optional(),
  customPlace: customPlaceSchema.optional(),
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

  feedEntries: signedIn
    .input(
      z
        .object({
          page: z.int32().positive().default(1),
          query: z.string().trim().max(feed.TITLE_MAX).default(""),
          platform: z.string().trim().max(feed.PLATFORM_MAX).default(""),
        })
        .optional()
    )
    .query(({ ctx, input }) =>
      feed.listFeedEntries(ctx.db, ctx.user, {
        page: input?.page,
        query: input?.query,
        platform: input?.platform,
      })
    ),
  createFeedEntry: signedIn
    .input(
      z.object({
        ...feedEntryFields,
        paid: z.boolean().default(false),
        guid: z.string().trim().max(feed.GUID_MAX).nullable().optional(),
      })
    )
    .mutation(({ ctx, input }) => feed.createFeedEntry(ctx.db, ctx.sessionCode, input)),
  updateFeedEntry: signedIn
    .input(
      z.object({
        id: feedEntryId,
        url: feedEntryFields.url.optional(),
        title: feedEntryFields.title.optional(),
        channel: feedEntryFields.channel,
        platform: feedEntryFields.platform,
        paid: z.boolean().optional(),
        description: feedEntryFields.description,
        author: feedEntryFields.author,
        categories: feedEntryFields.categories,
        publishedAt: feedEntryFields.publishedAt,
        enclosureUrl: feedEntryFields.enclosureUrl,
        enclosureType: feedEntryFields.enclosureType,
        enclosureLength: feedEntryFields.enclosureLength,
      })
    )
    .mutation(({ ctx, input: { id, ...fields } }) =>
      feed.updateFeedEntry(ctx.db, ctx.sessionCode, id, fields)
    ),
  deleteFeedEntry: signedIn
    .input(z.object({ id: feedEntryId }))
    .mutation(({ ctx, input }) => feed.deleteFeedEntry(ctx.db, ctx.sessionCode, input.id)),
  rssSubscription: signedIn.query(({ ctx }) => feed.getRssSubscription(ctx.db, ctx.user.id)),
  rotateRssSubscription: signedIn.mutation(({ ctx }) =>
    feed.rotateRssSubscription(ctx.db, ctx.origin, ctx.sessionCode)
  ),
  revokeRssSubscription: signedIn.mutation(({ ctx }) =>
    feed.revokeRssSubscription(ctx.db, ctx.sessionCode)
  ),

  meetupState: signedIn
    .input(z.object({ includeArchived: z.boolean().default(false) }).optional())
    .query(({ ctx, input }) =>
      meetups.getMeetupState(ctx.db, ctx.user, input?.includeArchived ?? false)
    ),
  meetupPendingSummary: signedIn.query(({ ctx }) =>
    meetups.getPendingMeetupSummary(ctx.db, ctx.user)
  ),
  nearbyMeetupPlaces: signedIn
    .input(
      z.object({
        lat: z.number().finite(),
        lon: z.number().finite(),
        category: z.enum(meetups.NEARBY_FILTERS).default("all"),
        query: z.string().trim().max(meetups.AREA_LABEL_MAX).default(""),
        radiusMiles: z.number().min(1).max(35).default(10),
      })
    )
    .query(({ ctx, input }) => meetups.searchNearbyPlaces(ctx.db, ctx.user, input)),
  joinMeetupPool: signedIn
    .input(z.object(checkinFields))
    .mutation(({ ctx, input }) =>
      meetups.joinMeetupPool(ctx.db, ctx.sessionCode, input, ctx.routing)
    ),
  updateMeetupCheckin: signedIn
    .input(z.object({ checkinId: z.int32(), ...checkinFields }))
    .mutation(({ ctx, input }) =>
      meetups.updateMeetupCheckin(ctx.db, ctx.sessionCode, input, ctx.routing)
    ),
  updateMeetupMatchNote: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        note: z.string().trim().max(meetups.NOTE_MAX),
      })
    )
    .mutation(({ ctx, input }) => meetups.updateMeetupMatchNote(ctx.db, ctx.sessionCode, input)),
  leaveMeetupPool: signedIn
    .input(z.object({ checkinId: z.int32().optional() }).optional())
    .mutation(({ ctx, input }) =>
      meetups.leaveMeetupPool(ctx.db, ctx.sessionCode, input?.checkinId)
    ),
  toggleMeetupSlot: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        slotId: z.int32(),
        ok: z.boolean(),
      })
    )
    .mutation(({ ctx, input }) => meetups.toggleMeetupSlot(ctx.db, ctx.sessionCode, input)),
  suggestMeetupPlace: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        placeId: z.int32().optional(),
        customPlace: customPlaceSchema.optional(),
      })
    )
    .mutation(({ ctx, input }) => meetups.suggestMeetupPlace(ctx.db, ctx.sessionCode, input)),
  promoteMeetupSuggestion: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        suggestionId: z.int32(),
      })
    )
    .mutation(({ ctx, input }) =>
      meetups.promoteMeetupSuggestion(ctx.db, ctx.sessionCode, input, ctx.routing)
    ),
  cancelMeetupMatch: signedIn
    .input(z.object({ matchId: z.int32() }))
    .mutation(({ ctx, input }) =>
      meetups.cancelMeetupMatch(ctx.db, ctx.sessionCode, input.matchId)
    ),
  joinConfirmedMeetup: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        note: z.string().trim().max(meetups.NOTE_MAX).default(""),
      })
    )
    .mutation(({ ctx, input }) => meetups.joinConfirmedMeetup(ctx.db, ctx.sessionCode, input)),
  leaveConfirmedMeetup: signedIn
    .input(z.object({ matchId: z.int32() }))
    .mutation(({ ctx, input }) =>
      meetups.leaveConfirmedMeetup(ctx.db, ctx.sessionCode, input.matchId)
    ),
  updateConfirmedMeetup: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        eventDate: z.string().trim().min(1).max(10),
        startTime: z.string().trim().min(1).max(5),
        endTime: z.string().trim().max(5).nullable().default(null),
        note: z.string().trim().max(meetups.NOTE_MAX).optional(),
        placeId: z.int32().optional(),
        customPlace: customPlaceSchema.optional(),
      })
    )
    .mutation(({ ctx, input }) => meetups.updateConfirmedMeetup(ctx.db, ctx.sessionCode, input)),
  setMeetupArchived: signedIn
    .input(
      z.object({
        matchId: z.int32(),
        archived: z.boolean(),
      })
    )
    .mutation(({ ctx, input }) => meetups.setMeetupArchived(ctx.db, ctx.sessionCode, input)),
});

export type AppRouter = typeof appRouter;
