import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MeetupState, Member } from "./api";
import { Meetups } from "./Meetups";

const member: Member = {
  id: 1,
  username: "ada",
  displayName: "Ada",
  title: "",
  role: "member",
};

const emptyState: MeetupState = {
  myCheckins: [],
  poolCount: 1,
  activeMatches: [],
  confirmedMeetups: [],
};

describe("Meetups", () => {
  const noopReload = async () => {};

  it("renders the join-pool form with optional spot picker and map fallback on SSR", () => {
    const html = renderToStaticMarkup(
      <Meetups me={member} state={emptyState} reload={noopReload} />
    );
    expect(html).toContain("Join the pool");
    expect(html).toContain("Use my approximate area");
    expect(html).toContain("Optional: pick a spot");
    expect(html).toContain("Restaurants");
    expect(html).toContain("I&#x27;m down to hang out");
    expect(html).toContain("San Francisco");
  });

  it("collapses the form when waiting check-ins exist and shows preferred spot badges", () => {
    const html = renderToStaticMarkup(
      <Meetups
        me={member}
        state={{
          ...emptyState,
          poolCount: 2,
          myCheckins: [
            {
              id: 1,
              lat: 37.77,
              lon: -122.42,
              areaLabel: "San Francisco",
              note: "Coffee?",
              placeId: 42,
              placeName: "Blue Bottle",
              placeCity: "San Francisco",
              placeCategory: "cafe",
              placeLat: 37.776,
              placeLon: -122.423,
              windowKind: "today",
              maxDriveMinutes: 60,
              expiresAt: "2026-12-29T00:00:00.000Z",
            },
            {
              id: 2,
              lat: 36.97,
              lon: -122.03,
              areaLabel: "Santa Cruz",
              note: "",
              placeId: null,
              placeName: "",
              placeCity: "",
              placeCategory: "",
              placeLat: null,
              placeLon: null,
              windowKind: "this_weekend",
              maxDriveMinutes: 75,
              expiresAt: "2026-12-30T00:00:00.000Z",
            },
          ],
        }}
        reload={noopReload}
      />
    );
    expect(html).toContain("Waiting for matches (2)");
    expect(html).toContain("Plan another meetup");
    expect(html).toContain("Looking to hang out at");
    expect(html).toContain("Blue Bottle, San Francisco");
    expect(html).toContain('<span class="badge">Cafe</span>');
    expect(html).toContain("Santa Cruz");
    expect(html.match(/Edit</g)).toHaveLength(2);
    expect(html.match(/Leave pool/g)).toHaveLength(2);
    expect(html).toContain("1 other member is waiting");
    expect(html).not.toContain("I&#x27;m down to hang out");
    expect(html).not.toContain("Add to hangout pool");
  });

  it("renders suggestions, promote buttons, note editing, and prompts promotion when times overlap", () => {
    const html = renderToStaticMarkup(
      <Meetups
        me={member}
        state={{
          myCheckins: [],
          poolCount: 0,
          activeMatches: [
            {
              id: 7,
              partnerName: "Grace",
              partnerTitle: "Secretary",
              myNote: "Happy to drive",
              partnerNote: "Up for lunch",
              status: "picking_times",
              midpointLat: 38.25,
              midpointLon: -122.04,
              midpointLabel: "Fairfield",
              placeSelected: false,
              placeId: null,
              placeName: "",
              placeCity: "",
              placeCategory: "",
              placeLat: 38.25,
              placeLon: -122.04,
              myDriveMinutes: 46,
              partnerDriveMinutes: 43,
              routingMode: "valhalla",
              myRouteCoords: [],
              candidates: [],
              suggestions: [
                {
                  id: 301,
                  byMe: true,
                  authorName: "You",
                  placeId: 12,
                  placeName: "Midpoint Roasters",
                  placeCity: "Fairfield",
                  placeCategory: "cafe",
                  placeLat: 38.25,
                  placeLon: -122.04,
                },
                {
                  id: 302,
                  byMe: false,
                  authorName: "Grace",
                  placeId: 15,
                  placeName: "Harbor Pub",
                  placeCity: "Benicia",
                  placeCategory: "pub",
                  placeLat: 38.05,
                  placeLon: -122.15,
                },
              ],
              slots: [
                {
                  id: 101,
                  eventDate: "2026-12-26",
                  startTime: "11:00",
                  endTime: "13:00",
                  myOk: true,
                  partnerOk: true,
                },
              ],
              expiresAt: "2026-12-27T04:00:00.000Z",
            },
          ],
          confirmedMeetups: [
            {
              id: 5,
              placeId: 19,
              placeName: "Benicia",
              placeCity: "Benicia",
              placeCategory: "park",
              placeLat: 38.05,
              placeLon: -122.15,
              eventDate: "2026-12-20",
              startTime: "16:00",
              endTime: "18:00",
              announcementId: 44,
              archived: false,
              isPast: false,
              confirmedAt: "2026-12-19T18:00:00.000Z",
              attendees: [
                {
                  userId: 1,
                  displayName: "Ada",
                  title: "",
                  note: "Bringing tea",
                  isOrganizer: true,
                },
                {
                  userId: 2,
                  displayName: "Linus",
                  title: "Member",
                  note: "",
                  isOrganizer: true,
                },
              ],
              iAmAttending: true,
              canLeave: false,
              canEdit: true,
              myNote: "Bringing tea",
            },
          ],
        }}
        reload={noopReload}
      />
    );
    expect(html).toContain("Active meetup match");
    expect(html).toContain("Plan another meetup");
    expect(html).toContain("Matched with Grace");
    expect(html).toContain("near Fairfield");
    expect(html).toContain("No meetup location promoted yet");
    expect(html).toContain("1. Suggest a place within 10 miles and promote one");
    expect(html).toContain("Your suggestion");
    expect(html).toContain("Midpoint Roasters, Fairfield");
    expect(html).toContain("Grace&#x27;s suggestion");
    expect(html).toContain("Harbor Pub, Benicia");
    expect(html.match(/Promote to meetup location/g)).toHaveLength(2);
    expect(html).toContain("Edit note");
    expect(html).toContain(">5 mi</button>");
    expect(html).toContain(">10 mi</button>");
    expect(html).toContain(">15 mi</button>");
    expect(html).toContain(">25 mi</button>");
    expect(html).toContain("Restaurants");
    expect(html).toContain("Pubs &amp; Breweries");
    expect(html).toContain("46 min drive for you");
    expect(html).toContain("43 min for Grace");
    expect(html).toContain("Times matched! Promote a suggested location above to confirm");
    expect(html).toContain("Show archived");
    expect(html).toContain("Going (2):");
    expect(html).toContain("Bringing tea");
    expect(html).toContain(">Edit</button>");
    expect(html).toContain(">Archive</button>");
    expect(html).toContain('href="/announcements/#announcement=44"');
    expect(html).toContain("View / edit announcement");
  });

  it("renders Promoted badge and Add note button when a suggested location is promoted", () => {
    const html = renderToStaticMarkup(
      <Meetups
        me={member}
        state={{
          myCheckins: [],
          poolCount: 0,
          activeMatches: [
            {
              id: 8,
              partnerName: "Grace",
              partnerTitle: "",
              myNote: "",
              partnerNote: "",
              status: "picking_times",
              midpointLat: 38.25,
              midpointLon: -122.04,
              midpointLabel: "Fairfield",
              placeSelected: true,
              placeId: 12,
              placeName: "Midpoint Roasters",
              placeCity: "123 Texas St, Fairfield",
              placeCategory: "cafe",
              placeLat: 38.25,
              placeLon: -122.04,
              myDriveMinutes: 46,
              partnerDriveMinutes: 43,
              routingMode: "estimated",
              myRouteCoords: [],
              candidates: [],
              suggestions: [
                {
                  id: 310,
                  byMe: true,
                  authorName: "You",
                  placeId: 12,
                  placeName: "Midpoint Roasters",
                  placeCity: "123 Texas St, Fairfield",
                  placeCategory: "cafe",
                  placeLat: 38.25,
                  placeLon: -122.04,
                },
              ],
              slots: [],
              expiresAt: "2026-12-27T04:00:00.000Z",
            },
          ],
          confirmedMeetups: [],
        }}
        reload={noopReload}
      />
    );
    expect(html).toContain("Midpoint Roasters, 123 Texas St, Fairfield");
    expect(html).toContain('<span class="badge">Cafe</span>');
    expect(html).toContain("Promoted");
    expect(html).toContain("Add note");
    expect(html).not.toContain("No meetup location promoted yet");
  });

  it("renders switcher tabs when multiple active matches are in progress", () => {
    const html = renderToStaticMarkup(
      <Meetups
        me={member}
        state={{
          myCheckins: [],
          poolCount: 0,
          activeMatches: [
            {
              id: 10,
              partnerName: "Grace",
              partnerTitle: "",
              myNote: "",
              partnerNote: "",
              status: "picking_times",
              midpointLat: 38.25,
              midpointLon: -122.04,
              midpointLabel: "Fairfield",
              placeSelected: false,
              placeId: null,
              placeName: "",
              placeCity: "",
              placeCategory: "",
              placeLat: 38.25,
              placeLon: -122.04,
              myDriveMinutes: 46,
              partnerDriveMinutes: 43,
              routingMode: "estimated",
              myRouteCoords: [],
              candidates: [],
              suggestions: [],
              slots: [],
              expiresAt: "2026-12-27T04:00:00.000Z",
            },
            {
              id: 11,
              partnerName: "Linus",
              partnerTitle: "",
              myNote: "",
              partnerNote: "",
              status: "picking_times",
              midpointLat: 37.9,
              midpointLon: -122.06,
              midpointLabel: "Walnut Creek",
              placeSelected: true,
              placeId: 22,
              placeName: "Oak Cafe",
              placeCity: "Walnut Creek",
              placeCategory: "cafe",
              placeLat: 37.9,
              placeLon: -122.06,
              myDriveMinutes: 25,
              partnerDriveMinutes: 28,
              routingMode: "estimated",
              myRouteCoords: [],
              candidates: [],
              suggestions: [],
              slots: [
                {
                  id: 201,
                  eventDate: "2026-12-26",
                  startTime: "14:00",
                  endTime: "16:00",
                  myOk: true,
                  partnerOk: false,
                },
              ],
              expiresAt: "2026-12-27T04:00:00.000Z",
            },
          ],
          confirmedMeetups: [
            {
              id: 21,
              placeId: null,
              placeName: "Civic Cafe",
              placeCity: "Oakland",
              placeCategory: "cafe",
              placeLat: 37.8,
              placeLon: -122.27,
              eventDate: "2026-12-28",
              startTime: "12:00",
              endTime: "14:00",
              announcementId: 50,
              archived: false,
              isPast: false,
              confirmedAt: "2026-12-24T12:00:00.000Z",
              attendees: [
                { userId: 2, displayName: "Grace", title: "", note: "", isOrganizer: true },
                { userId: 3, displayName: "Linus", title: "", note: "", isOrganizer: true },
              ],
              iAmAttending: false,
              canLeave: false,
              canEdit: false,
              myNote: "",
            },
            {
              id: 22,
              placeId: null,
              placeName: "Old Spot",
              placeCity: "Davis",
              placeCategory: "pub",
              placeLat: 38.55,
              placeLon: -121.74,
              eventDate: "2026-12-21",
              startTime: "18:00",
              endTime: "20:00",
              announcementId: 51,
              archived: true,
              isPast: true,
              confirmedAt: "2026-12-20T12:00:00.000Z",
              attendees: [
                { userId: 1, displayName: "Ada", title: "", note: "", isOrganizer: false },
                { userId: 2, displayName: "Grace", title: "", note: "", isOrganizer: true },
                { userId: 3, displayName: "Linus", title: "", note: "", isOrganizer: true },
              ],
              iAmAttending: true,
              canLeave: false,
              canEdit: true,
              myNote: "",
            },
          ],
        }}
        includeArchived
        reload={noopReload}
      />
    );
    expect(html).toContain("Active meetup matches (2)");
    expect(html).toContain("Plan another meetup");
    expect(html).toContain('aria-label="Active meetup matches"');
    expect(html).toContain("Oak Cafe, Walnut Creek · 1 time picked");
    expect(html).toContain("near Fairfield · Pick times");
    expect(html).toContain("Matched with Grace");
    expect(html).toContain(">Join meetup</button>");
    expect(html).toContain("Archived");
    expect(html).toContain(">Unarchive</button>");
  });

  it("renders Leave meetup for extra attendees who joined an upcoming meetup", () => {
    const html = renderToStaticMarkup(
      <Meetups
        me={member}
        state={{
          ...emptyState,
          confirmedMeetups: [
            {
              id: 23,
              placeId: null,
              placeName: "Harbor Cafe",
              placeCity: "Oakland",
              placeCategory: "cafe",
              placeLat: 37.8,
              placeLon: -122.27,
              eventDate: "2026-12-29",
              startTime: "10:00",
              endTime: "12:00",
              announcementId: 52,
              archived: false,
              isPast: false,
              confirmedAt: "2026-12-24T12:00:00.000Z",
              attendees: [
                { userId: 2, displayName: "Grace", title: "", note: "", isOrganizer: true },
                { userId: 3, displayName: "Linus", title: "", note: "", isOrganizer: true },
                { userId: 1, displayName: "Ada", title: "", note: "", isOrganizer: false },
              ],
              iAmAttending: true,
              canLeave: true,
              canEdit: true,
              myNote: "",
            },
          ],
        }}
        reload={noopReload}
      />
    );
    expect(html).toContain(">Leave meetup</button>");
    expect(html).toContain(">Edit</button>");
    expect(html).toContain(">Archive</button>");
  });
});
