import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { can } from "../../../src/access";
import { href } from "../page";
import { api, useAction, type MeetupState, type Member, type NearbyMeetupPlace } from "./api";
import { formatDayShort, formatEventSchedule, formatTime } from "./calendar";
import { Notice } from "./form";
import type { MapPickedPlace } from "./MeetupMap";
import { norcalTowns } from "./norcalTowns";

const MeetupMap = lazy(() => import("./MeetupMap"));

type WindowKind = "today" | "this_weekend" | "this_week";
type NearbyFilter = "all" | "food" | "cafe" | "drinks" | "park";

const windowLabels: Record<WindowKind, string> = {
  today: "Today",
  this_weekend: "This weekend",
  this_week: "This week",
};

const categoryLabels: Record<string, string> = {
  restaurant: "Restaurant",
  cafe: "Cafe",
  pub: "Pub",
  bar: "Bar",
  brewery: "Brewery",
  biergarten: "Beer garden",
  winery: "Winery",
  ice_cream: "Ice cream",
  park: "Park",
  garden: "Garden",
  museum: "Museum",
  viewpoint: "Viewpoint",
  picnic_site: "Picnic site",
  town: "Town",
  spot: "Spot",
};

const nearbyFilterLabels: Record<NearbyFilter, string> = {
  all: "All",
  food: "Restaurants",
  cafe: "Cafes",
  drinks: "Pubs & Breweries",
  park: "Parks",
};

const RANGE_MILES_OPTIONS = [5, 10, 15, 25] as const;
type RangeMiles = (typeof RANGE_MILES_OPTIONS)[number];
const MAX_OPEN_CHECKINS = 5;

function matchIdFromHash(): number | null {
  if (typeof window === "undefined") return null;
  const hit = /^#match=(\d+)$/.exec(window.location.hash);
  return hit ? Number(hit[1]) : null;
}

function formatCategory(category: string): string {
  return categoryLabels[category] ?? category.replaceAll("_", " ");
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function formatPlace(name: string, city: string): string {
  if (!city) return name;
  return name.toLowerCase().includes(city.toLowerCase()) ? name : `${name}, ${city}`;
}

function formatExpiry(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

export function Meetups({
  me,
  state,
  reload,
  includeArchived = false,
  setIncludeArchived,
}: {
  me: Member;
  state: MeetupState;
  reload: () => Promise<void>;
  includeArchived?: boolean;
  setIncludeArchived?: (value: boolean) => void;
}) {
  const mounted = useMounted();
  const topRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const { busy, error, done, run } = useAction();
  const [selectedMatchId, setSelectedMatchId] = useState<number | null>(() => matchIdFromHash());
  const [showNewForm, setShowNewForm] = useState(false);
  const [editingCheckinId, setEditingCheckinId] = useState<number | null>(null);
  const [editingConfirmedId, setEditingConfirmedId] = useState<number | null>(null);

  const scrollToTop = () => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  const editingCheckin =
    editingCheckinId === null
      ? null
      : (state.myCheckins.find((c) => c.id === editingCheckinId) ?? null);

  useEffect(() => {
    if (editingCheckinId !== null) {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editingCheckinId]);

  useEffect(() => {
    const onHash = () => setSelectedMatchId(matchIdFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const selectedMatch =
    state.activeMatches.find((m) => m.id === selectedMatchId) ?? state.activeMatches[0] ?? null;
  const othersWaiting =
    state.myCheckins.length > 0 ? Math.max(0, state.poolCount - 1) : state.poolCount;

  const selectMatch = (id: number) => {
    setSelectedMatchId(id);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `#match=${id}`);
    }
  };

  const leaveCheckin = (checkinId: number) =>
    run(async () => {
      await api.leaveMeetupPool.mutate({ checkinId });
      if (editingCheckinId === checkinId) setEditingCheckinId(null);
      await reload();
      return "Left the pool and deleted your check-in location.";
    });

  const toggleNewForm = () => {
    setEditingCheckinId(null);
    setShowNewForm((prev) => !prev);
  };

  return (
    <div ref={topRef} className="meetups">
      <p className="hint">
        Drop your approximate starting area (~1 km) to join the 2-person hangout pool — you can plan
        multiple meetups at once, pick a spot up front, or leave the spot blank to meet halfway once
        someone nearby joins.
      </p>

      <Notice error={error} done={done} />

      {selectedMatch && (
        <section className="meetup-section">
          <div className="meetup-section-head">
            <h2>
              {state.activeMatches.length === 1
                ? "Active meetup match"
                : `Active meetup matches (${state.activeMatches.length})`}
            </h2>
            <button type="button" className="button" onClick={toggleNewForm}>
              {showNewForm ? "Hide new meetup form" : "Plan another meetup"}
            </button>
          </div>

          {state.activeMatches.length > 1 && (
            <div className="meetup-match-tabs" role="group" aria-label="Active meetup matches">
              {state.activeMatches.map((item) => {
                const pickedCount = item.slots.filter((s) => s.myOk).length;
                const overlap = item.slots.some((s) => s.myOk && s.partnerOk);
                const placeSummary = item.placeSelected
                  ? formatPlace(item.placeName, item.placeCity)
                  : `near ${item.midpointLabel}`;
                const statusText = overlap
                  ? item.placeSelected
                    ? "Time matched"
                    : "Pick a spot"
                  : pickedCount > 0
                    ? `${pickedCount} ${pickedCount === 1 ? "time" : "times"} picked`
                    : "Pick times";
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="meetup-match-tab"
                    aria-pressed={item.id === selectedMatch.id}
                    onClick={() => selectMatch(item.id)}
                  >
                    <strong>{item.partnerName}</strong>
                    <span className="hint">
                      {placeSummary} · {statusText}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <ActiveMatchSection
            key={selectedMatch.id}
            match={selectedMatch}
            mounted={mounted}
            busy={busy}
            run={run}
            reload={reload}
          />
        </section>
      )}

      {state.myCheckins.length > 0 && (
        <section className="meetup-section meetup-status-card">
          <div className="meetup-section-head">
            <h2>
              {state.myCheckins.length === 1
                ? "Waiting for a match"
                : `Waiting for matches (${state.myCheckins.length})`}
            </h2>
            {state.activeMatches.length === 0 && (
              <button type="button" className="button" onClick={toggleNewForm}>
                {showNewForm ? "Hide new meetup form" : "Plan another meetup"}
              </button>
            )}
          </div>
          <p className="hint">
            {othersWaiting === 0
              ? "No one else is waiting right now."
              : `${othersWaiting} other ${othersWaiting === 1 ? "member is" : "members are"} waiting in the pool.`}
          </p>
          <ul className="meetup-checkins-list">
            {state.myCheckins.map((checkin) => {
              const isEditing = editingCheckin?.id === checkin.id;
              return (
                <li key={checkin.id} className="meetup-checkin-item">
                  <div>
                    {checkin.placeName ? (
                      <p>
                        Looking to hang out at{" "}
                        <strong>{formatPlace(checkin.placeName, checkin.placeCity)}</strong>{" "}
                        <span className="badge">{formatCategory(checkin.placeCategory)}</span> (
                        {windowLabels[checkin.windowKind]}, up to {checkin.maxDriveMinutes} min
                        drive each way).
                      </p>
                    ) : (
                      <p>
                        Checking in near <strong>{checkin.areaLabel || "your pinned area"}</strong>{" "}
                        ({windowLabels[checkin.windowKind]}, up to {checkin.maxDriveMinutes} min
                        drive each way).
                      </p>
                    )}
                    {checkin.note && <p className="hint">Note: {checkin.note}</p>}
                    <p className="hint">Expires {formatExpiry(checkin.expiresAt)} PT.</p>
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className="button"
                      aria-disabled={busy}
                      onClick={() => {
                        setShowNewForm(false);
                        setEditingCheckinId(isEditing ? null : checkin.id);
                      }}
                    >
                      {isEditing ? "Cancel edit" : "Edit"}
                    </button>
                    <button
                      type="button"
                      className="button"
                      aria-disabled={busy}
                      onClick={() => void leaveCheckin(checkin.id)}
                    >
                      Leave pool
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {((state.activeMatches.length === 0 && state.myCheckins.length === 0) ||
        showNewForm ||
        editingCheckin !== null) && (
        <div ref={formRef}>
          <PoolSection
            key={editingCheckin ? `edit-${editingCheckin.id}` : "new"}
            editing={editingCheckin}
            openCheckinCount={state.myCheckins.length}
            hasActiveMatches={state.activeMatches.length > 0}
            othersWaiting={othersWaiting}
            mounted={mounted}
            busy={busy}
            error={error}
            run={run}
            reload={reload}
            onMatched={(matchId) => {
              selectMatch(matchId);
              setShowNewForm(false);
              setEditingCheckinId(null);
              scrollToTop();
            }}
            onJoined={() => {
              setShowNewForm(false);
              setEditingCheckinId(null);
              scrollToTop();
            }}
            onCancel={() => {
              setEditingCheckinId(null);
              setShowNewForm(false);
            }}
          />
        </div>
      )}

      <section className="meetup-recent">
        <div className="meetup-section-head">
          <h2>Confirmed meetups</h2>
          <label className="check">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived?.(e.target.checked)}
            />
            Show archived
          </label>
        </div>
        {state.confirmedMeetups.length === 0 ? (
          <p className="hint">No confirmed meetups yet.</p>
        ) : (
          <ul className="meetup-confirmed-list">
            {state.confirmedMeetups.map((item) => {
              const schedule = formatEventSchedule({
                eventDate: item.eventDate,
                endDate: null,
                startTime: item.startTime,
                endTime: item.endTime,
              });
              const isEditing = editingConfirmedId === item.id;
              return (
                <li
                  key={item.id}
                  className={
                    item.archived ? "meetup-confirmed-card is-archived" : "meetup-confirmed-card"
                  }
                >
                  <div className="announcement-badges">
                    {item.archived && <span className="badge">Archived</span>}
                    {item.isPast && !item.archived && <span className="badge">Past</span>}
                    {item.placeCategory && (
                      <span className="badge">{formatCategory(item.placeCategory)}</span>
                    )}
                  </div>
                  <div className="meetup-match-head">
                    <div>
                      <strong>{formatPlace(item.placeName, item.placeCity)}</strong>
                      {schedule && <p className="announcement-schedule">{schedule}</p>}
                    </div>
                    <div className="actions">
                      {!item.iAmAttending && !item.archived && !item.isPast && (
                        <button
                          type="button"
                          className="button primary"
                          aria-disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.joinConfirmedMeetup.mutate({ matchId: item.id });
                              await reload();
                              return "Added you to the meetup and updated the announcement.";
                            })
                          }
                        >
                          Join meetup
                        </button>
                      )}
                      {item.canLeave && (
                        <button
                          type="button"
                          className="button"
                          aria-disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.leaveConfirmedMeetup.mutate({ matchId: item.id });
                              if (editingConfirmedId === item.id) setEditingConfirmedId(null);
                              await reload();
                              return "Removed you from the meetup and updated the announcement.";
                            })
                          }
                        >
                          Leave meetup
                        </button>
                      )}
                      {item.canEdit && !item.archived && (
                        <button
                          type="button"
                          className="button"
                          aria-disabled={busy}
                          onClick={() => setEditingConfirmedId(isEditing ? null : item.id)}
                        >
                          {isEditing ? "Cancel edit" : "Edit"}
                        </button>
                      )}
                      {item.canEdit && (
                        <button
                          type="button"
                          className="button"
                          aria-disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.setMeetupArchived.mutate({
                                matchId: item.id,
                                archived: !item.archived,
                              });
                              if (!item.archived && editingConfirmedId === item.id) {
                                setEditingConfirmedId(null);
                              }
                              await reload();
                              return item.archived
                                ? "Meetup and linked announcement unarchived."
                                : "Meetup and linked announcement archived.";
                            })
                          }
                        >
                          {item.archived ? "Unarchive" : "Archive"}
                        </button>
                      )}
                      {item.announcementId !== null && (
                        <a
                          className="button"
                          href={href(`/announcements/#announcement=${item.announcementId}`)}
                        >
                          {can(me, "write", { type: "announcements" })
                            ? "View / edit announcement"
                            : "View announcement"}
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="meetup-attendees">
                    <span className="hint">
                      <strong>Going ({item.attendees.length}):</strong>
                    </span>
                    <ul>
                      {item.attendees.map((person) => (
                        <li key={person.userId}>
                          <span>{person.displayName}</span>
                          {person.title && <span className="badge">{person.title}</span>}
                          {person.note && <span className="hint"> — {person.note}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {isEditing && !item.archived && (
                    <ConfirmedMeetupEditor
                      item={item}
                      mounted={mounted}
                      busy={busy}
                      error={error}
                      run={run}
                      reload={reload}
                      onDone={() => setEditingConfirmedId(null)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function ConfirmedMeetupEditor({
  item,
  mounted,
  busy,
  error,
  run,
  reload,
  onDone,
}: {
  item: MeetupState["confirmedMeetups"][number];
  mounted: boolean;
  busy: boolean;
  error?: string;
  run: (work: () => Promise<string | void>) => Promise<void>;
  reload: () => Promise<void>;
  onDone: () => void;
}) {
  const [eventDate, setEventDate] = useState(item.eventDate ?? "");
  const [startTime, setStartTime] = useState(item.startTime ?? "");
  const [endTime, setEndTime] = useState(item.endTime ?? "");
  const [note, setNote] = useState(item.myNote);
  const [changingLocation, setChangingLocation] = useState(false);
  const [changedSpot, setChangedSpot] = useState<SelectedSpot | null>(null);
  const [nearbyCategory, setNearbyCategory] = useState<NearbyFilter>("all");
  const [nearbyQuery, setNearbyQuery] = useState("");
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyMeetupPlace[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);

  const displayLat = changedSpot?.lat ?? item.placeLat;
  const displayLon = changedSpot?.lon ?? item.placeLon;
  const displayName = changedSpot
    ? formatPlace(changedSpot.name, changedSpot.city)
    : formatPlace(item.placeName, item.placeCity);
  const displayCategory = changedSpot?.category ?? item.placeCategory;

  useEffect(() => {
    if (!mounted || !changingLocation) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setNearbyLoading(true);
      api.nearbyMeetupPlaces
        .query({
          lat: item.placeLat,
          lon: item.placeLon,
          category: nearbyCategory,
          query: nearbyQuery.trim(),
          radiusMiles: 10,
        })
        .then((rows) => {
          if (active) setNearbyPlaces(rows);
        })
        .catch(() => {
          if (active) setNearbyPlaces([]);
        })
        .finally(() => {
          if (active) setNearbyLoading(false);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [changingLocation, item.placeLat, item.placeLon, mounted, nearbyCategory, nearbyQuery]);

  const save = () =>
    run(async () => {
      await api.updateConfirmedMeetup.mutate({
        matchId: item.id,
        eventDate,
        startTime,
        endTime: endTime.trim() ? endTime : null,
        ...(item.iAmAttending ? { note } : {}),
        ...(changedSpot
          ? changedSpot.id !== null
            ? { placeId: changedSpot.id }
            : {
                customPlace: {
                  name: changedSpot.name,
                  lat: changedSpot.lat,
                  lon: changedSpot.lon,
                  category: changedSpot.category,
                  city: changedSpot.city,
                },
              }
          : {}),
      });
      await reload();
      onDone();
      return "Meetup and linked announcement updated.";
    });

  return (
    <div className="meetup-confirmed-editor">
      <div className="field-grid">
        <div className="field">
          <label htmlFor={`confirmed-date-${item.id}`}>Date</label>
          <input
            id={`confirmed-date-${item.id}`}
            type="date"
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`confirmed-start-${item.id}`}>Start time (PT)</label>
          <input
            id={`confirmed-start-${item.id}`}
            type="time"
            max={endTime || undefined}
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`confirmed-end-${item.id}`}>End time (PT)</label>
          <input
            id={`confirmed-end-${item.id}`}
            type="time"
            min={startTime || undefined}
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
          />
        </div>
        {item.iAmAttending && (
          <div className="field">
            <label htmlFor={`confirmed-note-${item.id}`}>Your note</label>
            <input
              id={`confirmed-note-${item.id}`}
              type="text"
              maxLength={200}
              placeholder="Running 10 min late, bringing snacks…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="meetup-selected-spot">
        <div>
          <strong>{displayName}</strong>{" "}
          {displayCategory && <span className="badge">{formatCategory(displayCategory)}</span>}
        </div>
        <button
          type="button"
          className="button"
          onClick={() => setChangingLocation((prev) => !prev)}
        >
          {changingLocation ? "Done picking location" : "Change location"}
        </button>
      </div>

      {changingLocation && (
        <div className="meetup-picker-grid">
          <div className="meetup-map-frame meetup-picker-map">
            {mounted ? (
              <Suspense fallback={<div className="meetup-map-fallback">Loading map…</div>}>
                <MeetupMap
                  mode="picker"
                  lat={item.placeLat}
                  lon={item.placeLon}
                  nearbyPlaces={nearbyPlaces}
                  selectedPlace={{
                    id: changedSpot ? changedSpot.id : item.placeId,
                    name: displayName,
                    category: displayCategory,
                    lat: displayLat,
                    lon: displayLon,
                  }}
                  onPick={() => {
                    // Background clicks are ignored while changing an existing meetup location.
                  }}
                  onSelectPlace={(id) => {
                    const found = nearbyPlaces.find((p) => p.id === id);
                    if (found) {
                      setChangedSpot({
                        id: found.id,
                        name: found.name,
                        city: found.city,
                        category: found.category,
                        lat: found.lat,
                        lon: found.lon,
                      });
                    }
                  }}
                  onPickMapPlace={(place) =>
                    setChangedSpot({
                      id: null,
                      name: place.name,
                      city: "",
                      category: place.category,
                      lat: place.lat,
                      lon: place.lon,
                    })
                  }
                />
              </Suspense>
            ) : (
              <div className="meetup-map-fallback">Map loads in the browser.</div>
            )}
          </div>

          <div className="meetup-venue-pane">
            <div className="meetup-venue-controls">
              <div className="actions" role="group" aria-label="Filter nearby spots">
                {(Object.keys(nearbyFilterLabels) as NearbyFilter[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="button"
                    aria-pressed={nearbyCategory === key}
                    onClick={() => setNearbyCategory(key)}
                  >
                    {nearbyFilterLabels[key]}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="meetup-venue-search"
                aria-label="Search nearby spots"
                placeholder="Search name, street, or town…"
                value={nearbyQuery}
                onChange={(e) => setNearbyQuery(e.target.value)}
              />
            </div>

            {nearbyPlaces.length > 0 ? (
              <ul className="meetup-venue-list">
                {nearbyPlaces.map((place) => {
                  const selected =
                    changedSpot?.id === place.id || (!changedSpot && item.placeId === place.id);
                  return (
                    <li
                      key={place.id}
                      className={
                        selected ? "meetup-venue-item meetup-venue-selected" : "meetup-venue-item"
                      }
                    >
                      <div>
                        <strong>{place.name}</strong>{" "}
                        <span className="badge">{formatCategory(place.category)}</span>
                        <div className="hint">
                          {place.city ? `${place.city} · ` : ""}
                          {place.distanceMiles} mi away
                        </div>
                      </div>
                      <button
                        type="button"
                        className={selected ? "button primary" : "button"}
                        aria-pressed={selected}
                        onClick={() =>
                          setChangedSpot({
                            id: place.id,
                            name: place.name,
                            city: place.city,
                            category: place.category,
                            lat: place.lat,
                            lon: place.lon,
                          })
                        }
                      >
                        {selected ? "Selected" : "Pick"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="hint">
                {nearbyLoading
                  ? "Looking up places nearby…"
                  : "No matching places within 10 miles. Tap a place on the street map to pick it."}
              </p>
            )}
          </div>
        </div>
      )}

      <Notice error={error} />

      <div className="actions">
        <button
          type="button"
          className="button primary"
          aria-disabled={busy || !eventDate || !startTime}
          onClick={() => void save()}
        >
          Save changes
        </button>
        <button type="button" className="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type SelectedSpot = {
  id: number | null;
  name: string;
  city: string;
  category: string;
  lat: number;
  lon: number;
};

function PoolSection({
  editing,
  openCheckinCount,
  hasActiveMatches,
  othersWaiting,
  mounted,
  busy,
  error,
  run,
  reload,
  onMatched,
  onJoined,
  onCancel,
}: {
  editing: MeetupState["myCheckins"][number] | null;
  openCheckinCount: number;
  hasActiveMatches: boolean;
  othersWaiting: number;
  mounted: boolean;
  busy: boolean;
  error?: string;
  run: (work: () => Promise<string | void>) => Promise<void>;
  reload: () => Promise<void>;
  onMatched: (matchId: number) => void;
  onJoined: () => void;
  onCancel: () => void;
}) {
  const [lat, setLat] = useState(editing?.lat ?? 37.77);
  const [lon, setLon] = useState(editing?.lon ?? -122.42);
  const [areaLabel, setAreaLabel] = useState(editing?.areaLabel ?? "San Francisco");
  const [windowKind, setWindowKind] = useState<WindowKind>(editing?.windowKind ?? "this_week");
  const [maxDriveMinutes, setMaxDriveMinutes] = useState(editing?.maxDriveMinutes ?? 75);
  const [note, setNote] = useState(editing?.note ?? "");
  const [geoMessage, setGeoMessage] = useState<string>();
  const [selectedSpot, setSelectedSpot] = useState<SelectedSpot | null>(() =>
    editing && editing.placeName && editing.placeLat !== null && editing.placeLon !== null
      ? {
          id: editing.placeId,
          name: editing.placeName,
          city: editing.placeCity,
          category: editing.placeCategory || "spot",
          lat: editing.placeLat,
          lon: editing.placeLon,
        }
      : null
  );
  const [nearbyCategory, setNearbyCategory] = useState<NearbyFilter>("all");
  const [nearbyQuery, setNearbyQuery] = useState("");
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyMeetupPlace[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);

  const areaLat = round2(lat);
  const areaLon = round2(lon);

  useEffect(() => {
    if (!mounted) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setNearbyLoading(true);
      api.nearbyMeetupPlaces
        .query({
          lat: areaLat,
          lon: areaLon,
          category: nearbyCategory,
          query: nearbyQuery.trim(),
          radiusMiles: 10,
        })
        .then((rows) => {
          if (active) setNearbyPlaces(rows);
        })
        .catch(() => {
          if (active) setNearbyPlaces([]);
        })
        .finally(() => {
          if (active) setNearbyLoading(false);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [areaLat, areaLon, mounted, nearbyCategory, nearbyQuery]);

  const pickTown = (name: string) => {
    const found = norcalTowns.find((t) => t.name === name);
    if (!found) return;
    setLat(round2(found.lat));
    setLon(round2(found.lon));
    setAreaLabel(found.name);
    setSelectedSpot(null);
    setGeoMessage(undefined);
  };

  const useMyArea = () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoMessage("Location access isn't available in this browser. Pick a town or tap the map.");
      return;
    }
    setGeoMessage("Finding your approximate area…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(round2(pos.coords.latitude));
        setLon(round2(pos.coords.longitude));
        setAreaLabel("Approximate area");
        setSelectedSpot(null);
        setGeoMessage("Rounded to ~1 km on your device before saving.");
      },
      () => {
        setGeoMessage("Could not read your location. Pick a town or tap the map.");
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const submit = () =>
    run(async () => {
      const spot = selectedSpot;
      const payload = {
        lat: areaLat,
        lon: areaLon,
        areaLabel,
        note,
        windowKind,
        maxDriveMinutes,
        ...(spot
          ? spot.id !== null
            ? { placeId: spot.id }
            : {
                customPlace: {
                  name: spot.name,
                  lat: spot.lat,
                  lon: spot.lon,
                  category: spot.category,
                  city: spot.city,
                },
              }
          : {}),
      };
      const result = editing
        ? await api.updateMeetupCheckin.mutate({ checkinId: editing.id, ...payload })
        : await api.joinMeetupPool.mutate(payload);
      if (!editing) {
        setNote("");
        setSelectedSpot(null);
      }
      await reload();
      if (result.matched && result.matchId !== null) {
        onMatched(result.matchId);
        return "Match found! Suggest or promote a spot and pick times below.";
      }
      onJoined();
      if (editing) {
        return "Meetup check-in updated.";
      }
      return spot
        ? `Added to the hangout pool for ${spot.name}. We'll pair you as soon as someone nearby joins.`
        : `Added to the hangout pool near ${areaLabel || "your pinned area"}. We'll pair you as soon as someone nearby joins.`;
    });

  const atLimit = editing === null && openCheckinCount >= MAX_OPEN_CHECKINS;
  const heading = editing
    ? "Edit meetup check-in"
    : hasActiveMatches || openCheckinCount > 0
      ? "Plan another meetup"
      : othersWaiting > 0
        ? "Join the pool — members are waiting"
        : "Down to hang out?";

  return (
    <section className="meetup-section">
      <h2>{heading}</h2>

      <div className="meetup-controls">
        <div className="field">
          <label htmlFor="meetup-town">Jump to a town</label>
          <select
            id="meetup-town"
            value={norcalTowns.some((t) => t.name === areaLabel) ? areaLabel : ""}
            onChange={(e) => pickTown(e.target.value)}
          >
            <option value="">Tap the map or pick a town…</option>
            {norcalTowns.map((town) => (
              <option key={town.name} value={town.name}>
                {town.name}
              </option>
            ))}
          </select>
        </div>

        <button type="button" className="button" onClick={useMyArea}>
          Use my approximate area
        </button>

        <div className="field">
          <label htmlFor="meetup-window">When</label>
          <select
            id="meetup-window"
            value={windowKind}
            onChange={(e) => setWindowKind(e.target.value as WindowKind)}
          >
            {(Object.keys(windowLabels) as WindowKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {windowLabels[kind]}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="meetup-drive">Max drive each way ({maxDriveMinutes} min)</label>
          <input
            id="meetup-drive"
            type="range"
            min={30}
            max={120}
            step={15}
            value={maxDriveMinutes}
            onChange={(e) => setMaxDriveMinutes(Number(e.target.value))}
          />
        </div>
      </div>

      {geoMessage && <p className="hint">{geoMessage}</p>}

      <div className="meetup-venue-browser">
        <h3>Optional: pick a spot (or leave blank to meet halfway)</h3>
        <div className="meetup-picker-grid">
          <div className="meetup-map-frame meetup-picker-map">
            {mounted ? (
              <Suspense fallback={<div className="meetup-map-fallback">Loading map…</div>}>
                <MeetupMap
                  mode="picker"
                  lat={areaLat}
                  lon={areaLon}
                  nearbyPlaces={nearbyPlaces}
                  selectedPlace={selectedSpot}
                  onPick={(nextLat, nextLon) => {
                    setLat(round2(nextLat));
                    setLon(round2(nextLon));
                    setAreaLabel("Pinned area");
                    setSelectedSpot(null);
                  }}
                  onSelectPlace={(id) => {
                    const found = nearbyPlaces.find((p) => p.id === id);
                    if (found) {
                      setSelectedSpot({
                        id: found.id,
                        name: found.name,
                        city: found.city,
                        category: found.category,
                        lat: found.lat,
                        lon: found.lon,
                      });
                    }
                  }}
                  onPickMapPlace={(place) =>
                    setSelectedSpot({
                      id: null,
                      name: place.name,
                      city: "",
                      category: place.category,
                      lat: place.lat,
                      lon: place.lon,
                    })
                  }
                />
              </Suspense>
            ) : (
              <div className="meetup-map-fallback">Map loads in the browser.</div>
            )}
          </div>

          <div className="meetup-venue-pane">
            {selectedSpot && (
              <div className="meetup-selected-spot" role="status">
                <div>
                  <strong>{formatPlace(selectedSpot.name, selectedSpot.city)}</strong>{" "}
                  <span className="badge">{formatCategory(selectedSpot.category)}</span>
                </div>
                <button type="button" className="button" onClick={() => setSelectedSpot(null)}>
                  Clear (meet halfway)
                </button>
              </div>
            )}

            <div className="meetup-venue-controls">
              <div className="actions" role="group" aria-label="Filter nearby spots">
                {(Object.keys(nearbyFilterLabels) as NearbyFilter[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="button"
                    aria-pressed={nearbyCategory === key}
                    onClick={() => setNearbyCategory(key)}
                  >
                    {nearbyFilterLabels[key]}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="meetup-venue-search"
                aria-label="Search nearby spots"
                placeholder="Search name, street, or town…"
                value={nearbyQuery}
                onChange={(e) => setNearbyQuery(e.target.value)}
              />
            </div>

            {nearbyPlaces.length > 0 ? (
              <ul className="meetup-venue-list">
                {nearbyPlaces.map((place) => {
                  const picked = selectedSpot?.id === place.id;
                  return (
                    <li
                      key={place.id}
                      className={
                        picked ? "meetup-venue-item meetup-venue-selected" : "meetup-venue-item"
                      }
                    >
                      <div>
                        <strong>{place.name}</strong>{" "}
                        <span className="badge">{formatCategory(place.category)}</span>
                        <div className="hint">
                          {place.city ? `${place.city} · ` : ""}
                          {place.distanceMiles} mi away
                        </div>
                      </div>
                      <button
                        type="button"
                        className={picked ? "button primary" : "button"}
                        aria-pressed={picked}
                        onClick={() =>
                          setSelectedSpot(
                            picked
                              ? null
                              : {
                                  id: place.id,
                                  name: place.name,
                                  city: place.city,
                                  category: place.category,
                                  lat: place.lat,
                                  lon: place.lon,
                                }
                          )
                        }
                      >
                        {picked ? "Picked" : "Pick"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="hint">
                {nearbyLoading
                  ? "Looking up places nearby…"
                  : "No matching places within 10 miles. Leave blank to meet halfway, or tap a place on the map."}
              </p>
            )}
          </div>
        </div>
      </div>

      <p className="hint">
        Approximate pin: {areaLat.toFixed(2)}, {areaLon.toFixed(2)} (rounded to ~1 km). Tap empty
        map space to move it, or tap a restaurant, cafe, or park to suggest it.
      </p>

      <div className="field meetup-note-field">
        <label htmlFor="meetup-note">Optional note</label>
        <input
          id="meetup-note"
          type="text"
          maxLength={200}
          placeholder="Coffee, walk, lunch, happy to carpool…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <Notice error={error} />

      {atLimit && (
        <p className="hint">
          You have {MAX_OPEN_CHECKINS} open hangout check-ins. Remove one above before adding
          another.
        </p>
      )}

      <div className="actions">
        <button
          type="button"
          className="button primary"
          aria-disabled={busy || atLimit}
          onClick={() => void submit()}
        >
          {editing
            ? "Save changes"
            : hasActiveMatches || openCheckinCount > 0
              ? "Add to hangout pool"
              : "I'm down to hang out"}
        </button>
        {editing && (
          <button type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}

function ActiveMatchSection({
  match,
  mounted,
  busy,
  run,
  reload,
}: {
  match: MeetupState["activeMatches"][number];
  mounted: boolean;
  busy: boolean;
  run: (work: () => Promise<string | void>) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const [pickedOnMap, setPickedOnMap] = useState<MapPickedPlace | null>(null);
  const [rangeMiles, setRangeMiles] = useState<RangeMiles>(10);
  const [nearbyCategory, setNearbyCategory] = useState<NearbyFilter>("all");
  const [nearbyQuery, setNearbyQuery] = useState("");
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyMeetupPlace[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(match.myNote);

  useEffect(() => {
    if (!editingNote) setNoteDraft(match.myNote);
  }, [editingNote, match.myNote]);

  useEffect(() => {
    if (!mounted) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setNearbyLoading(true);
      api.nearbyMeetupPlaces
        .query({
          lat: match.midpointLat,
          lon: match.midpointLon,
          category: nearbyCategory,
          query: nearbyQuery.trim(),
          radiusMiles: rangeMiles,
        })
        .then((rows) => {
          if (active) setNearbyPlaces(rows);
        })
        .catch(() => {
          if (active) setNearbyPlaces([]);
        })
        .finally(() => {
          if (active) setNearbyLoading(false);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [match.midpointLat, match.midpointLon, mounted, nearbyCategory, nearbyQuery, rangeMiles]);

  const hasTimeOverlap = match.slots.some((slot) => slot.myOk && slot.partnerOk);
  const mySuggestion = match.suggestions.find((s) => s.byMe) ?? null;
  const partnerSuggestion = match.suggestions.find((s) => !s.byMe) ?? null;

  const isPromoted = (s: MeetupState["activeMatches"][number]["suggestions"][number]) =>
    match.placeSelected &&
    ((s.placeId !== null && s.placeId === match.placeId) ||
      (s.placeName.trim().toLowerCase() === match.placeName.trim().toLowerCase() &&
        Math.abs(s.placeLat - match.placeLat) < 0.0005 &&
        Math.abs(s.placeLon - match.placeLon) < 0.0005));

  const toggleSlot = (slotId: number, nextOk: boolean) =>
    run(async () => {
      const result = await api.toggleMeetupSlot.mutate({
        matchId: match.id,
        slotId,
        ok: nextOk,
      });
      await reload();
      if (result.confirmed) {
        return "Time and spot matched! Posted automatically to Announcements.";
      }
    });

  const suggestPlace = (placeId: number) =>
    run(async () => {
      await api.suggestMeetupPlace.mutate({ matchId: match.id, placeId });
      setPickedOnMap(null);
      await reload();
      return "Your location suggestion is saved. Either of you can promote it above.";
    });

  const suggestMapPlace = (place: MapPickedPlace) =>
    run(async () => {
      await api.suggestMeetupPlace.mutate({
        matchId: match.id,
        customPlace: {
          name: place.name,
          category: place.category,
          lat: place.lat,
          lon: place.lon,
        },
      });
      setPickedOnMap(null);
      await reload();
      return `Suggested ${place.name}. Either of you can promote it above.`;
    });

  const promoteSuggestion = (suggestionId: number) =>
    run(async () => {
      const result = await api.promoteMeetupSuggestion.mutate({
        matchId: match.id,
        suggestionId,
      });
      await reload();
      return result.confirmed
        ? "Location promoted and time matched! Posted automatically to Announcements."
        : "Location promoted for this meetup.";
    });

  const saveNote = () =>
    run(async () => {
      await api.updateMeetupMatchNote.mutate({ matchId: match.id, note: noteDraft });
      setEditingNote(false);
      await reload();
      return "Note updated.";
    });

  const cancel = () => {
    if (!window.confirm("Cancel this meetup match?")) return;
    void run(async () => {
      await api.cancelMeetupMatch.mutate({ matchId: match.id });
      await reload();
      return "Match cancelled.";
    });
  };

  const copyLink = () => {
    const url = `${window.location.origin}${href(`/meetups/#match=${match.id}`)}`;
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  };

  return (
    <div className="meetup-match-card">
      <div className="meetup-match-head">
        <div>
          <h2>
            Matched with {match.partnerName}
            {match.partnerTitle && <span className="badge">{match.partnerTitle}</span>}
          </h2>
          <p className="meetup-suggested">
            Common meeting area: <strong>near {match.midpointLabel}</strong>
          </p>
          {match.placeSelected ? (
            <p className="meetup-suggested">
              Meetup location: <strong>{formatPlace(match.placeName, match.placeCity)}</strong>{" "}
              {match.placeCategory && (
                <span className="badge">{formatCategory(match.placeCategory)}</span>
              )}
            </p>
          ) : (
            <p className="hint">
              No meetup location promoted yet — each person can suggest a spot below, then either of
              you can promote one.
            </p>
          )}
          <p className="hint">
            ~{match.myDriveMinutes} min drive for you · ~{match.partnerDriveMinutes} min for{" "}
            {match.partnerName}
            {match.routingMode === "estimated" ? " (straight-line estimate)" : ""}
          </p>
          {match.partnerNote && (
            <p className="hint">
              <strong>{match.partnerName}:</strong> {match.partnerNote}
            </p>
          )}
          {editingNote ? (
            <div className="meetup-inline-note">
              <input
                type="text"
                aria-label="Your meetup note"
                maxLength={200}
                placeholder="Coffee, walk, lunch, happy to carpool…"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
              />
              <button
                type="button"
                className="button primary"
                aria-disabled={busy}
                onClick={() => void saveNote()}
              >
                Save note
              </button>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setNoteDraft(match.myNote);
                  setEditingNote(false);
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="meetup-suggested">
              {match.myNote && (
                <span className="hint">
                  <strong>Your note:</strong> {match.myNote}
                </span>
              )}
              <button
                type="button"
                className="button"
                aria-disabled={busy}
                onClick={() => setEditingNote(true)}
              >
                {match.myNote ? "Edit note" : "Add note"}
              </button>
            </div>
          )}
        </div>
        <div className="actions">
          <button type="button" className="button" onClick={copyLink}>
            {copied ? "Link copied" : "Copy link"}
          </button>
          <button type="button" className="button danger" aria-disabled={busy} onClick={cancel}>
            Cancel match
          </button>
        </div>
      </div>

      <div className="meetup-venue-browser">
        <h3>1. Suggest a place within {rangeMiles} miles and promote one</h3>

        <div className="meetup-suggestions">
          <div className="meetup-suggestion-row">
            <div>
              <strong>Your suggestion</strong>
              {mySuggestion ? (
                <div className="meetup-suggested">
                  <span>{formatPlace(mySuggestion.placeName, mySuggestion.placeCity)}</span>
                  {mySuggestion.placeCategory && (
                    <span className="badge">{formatCategory(mySuggestion.placeCategory)}</span>
                  )}
                </div>
              ) : (
                <div className="hint">
                  No suggestion yet — pick a place from the list or map below.
                </div>
              )}
            </div>
            {mySuggestion &&
              (isPromoted(mySuggestion) ? (
                <span className="badge meetup-promoted-badge">Promoted</span>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  aria-disabled={busy}
                  onClick={() => void promoteSuggestion(mySuggestion.id)}
                >
                  Promote to meetup location
                </button>
              ))}
          </div>

          <div className="meetup-suggestion-row">
            <div>
              <strong>{match.partnerName}&apos;s suggestion</strong>
              {partnerSuggestion ? (
                <div className="meetup-suggested">
                  <span>
                    {formatPlace(partnerSuggestion.placeName, partnerSuggestion.placeCity)}
                  </span>
                  {partnerSuggestion.placeCategory && (
                    <span className="badge">{formatCategory(partnerSuggestion.placeCategory)}</span>
                  )}
                </div>
              ) : (
                <div className="hint">Waiting for {match.partnerName} to suggest a spot.</div>
              )}
            </div>
            {partnerSuggestion &&
              (isPromoted(partnerSuggestion) ? (
                <span className="badge meetup-promoted-badge">Promoted</span>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  aria-disabled={busy}
                  onClick={() => void promoteSuggestion(partnerSuggestion.id)}
                >
                  Promote to meetup location
                </button>
              ))}
          </div>
        </div>

        <div className="meetup-venue-controls">
          <div className="actions" role="group" aria-label="Filter nearby spots">
            {(Object.keys(nearbyFilterLabels) as NearbyFilter[]).map((key) => (
              <button
                key={key}
                type="button"
                className="button"
                aria-pressed={nearbyCategory === key}
                onClick={() => setNearbyCategory(key)}
              >
                {nearbyFilterLabels[key]}
              </button>
            ))}
          </div>
          <div className="actions" role="group" aria-label="Distance range">
            {RANGE_MILES_OPTIONS.map((miles) => (
              <button
                key={miles}
                type="button"
                className="button"
                aria-pressed={rangeMiles === miles}
                onClick={() => setRangeMiles(miles)}
              >
                {miles} mi
              </button>
            ))}
          </div>
          <input
            type="search"
            className="meetup-venue-search"
            aria-label="Search nearby spots"
            placeholder="Search name, street, or town…"
            value={nearbyQuery}
            onChange={(e) => setNearbyQuery(e.target.value)}
          />
        </div>

        <div className="meetup-picker-grid">
          <div className="meetup-map-frame meetup-picker-map">
            {mounted ? (
              <Suspense fallback={<div className="meetup-map-fallback">Loading map…</div>}>
                <MeetupMap
                  mode="match"
                  midpointLat={match.midpointLat}
                  midpointLon={match.midpointLon}
                  rangeMiles={rangeMiles}
                  selectedPlace={
                    match.placeSelected
                      ? {
                          id: match.placeId,
                          name: formatPlace(match.placeName, match.placeCity),
                          category: match.placeCategory,
                          lat: match.placeLat,
                          lon: match.placeLon,
                        }
                      : null
                  }
                  suggestedPlaces={match.suggestions.map((s) => ({
                    id: s.id,
                    name: s.placeName,
                    category: s.placeCategory,
                    lat: s.placeLat,
                    lon: s.placeLon,
                    label: `${s.byMe ? "Your" : `${match.partnerName}'s`} suggestion: ${formatPlace(s.placeName, s.placeCity)}`,
                  }))}
                  myRouteCoords={match.myRouteCoords}
                  nearbyPlaces={nearbyPlaces}
                  onSelectPlace={(id) => void suggestPlace(id)}
                  onPickMapPlace={(place) => setPickedOnMap(place)}
                />
              </Suspense>
            ) : (
              <div className="meetup-map-fallback">Map loads in the browser.</div>
            )}
          </div>

          <div className="meetup-venue-pane">
            {nearbyPlaces.length > 0 ? (
              <ul className="meetup-venue-list">
                {nearbyPlaces.map((place) => {
                  const isMine = mySuggestion?.placeId === place.id;
                  return (
                    <li
                      key={place.id}
                      className={
                        isMine ? "meetup-venue-item meetup-venue-selected" : "meetup-venue-item"
                      }
                    >
                      <div>
                        <strong>{place.name}</strong>{" "}
                        <span className="badge">{formatCategory(place.category)}</span>
                        <div className="hint">
                          {place.city ? `${place.city} · ` : ""}
                          {place.distanceMiles} mi from midpoint
                        </div>
                      </div>
                      <button
                        type="button"
                        className={isMine ? "button primary" : "button"}
                        aria-pressed={isMine}
                        aria-disabled={busy}
                        onClick={() => void suggestPlace(place.id)}
                      >
                        {isMine ? "Your suggestion" : "Suggest"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="hint">
                {nearbyLoading
                  ? "Looking up places in range…"
                  : `No matching places within ${rangeMiles} miles. Try a wider range or another filter.`}
              </p>
            )}
          </div>
        </div>

        {pickedOnMap && (
          <div className="meetup-poi-prompt" role="status">
            <span>
              Selected on map: <strong>{pickedOnMap.name}</strong> (
              {formatCategory(pickedOnMap.category)})
            </span>
            <div className="actions">
              <button
                type="button"
                className="button primary"
                aria-disabled={busy}
                onClick={() => void suggestMapPlace(pickedOnMap)}
              >
                Suggest this spot
              </button>
              <button type="button" className="button" onClick={() => setPickedOnMap(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      <h3>2. Tap the times that work for you</h3>
      {hasTimeOverlap && !match.placeSelected ? (
        <p className="meetup-poi-prompt" role="status">
          <strong>
            Times matched! Promote a suggested location above to confirm and post to Announcements.
          </strong>
        </p>
      ) : (
        <p className="hint">
          Once a suggested location is promoted and you and {match.partnerName} pick the same time,
          it posts to Announcements automatically. Match expires {formatExpiry(match.expiresAt)} PT.
        </p>
      )}

      <div className="meetup-slots">
        {match.slots.map((slot) => {
          const day = formatDayShort(slot.eventDate);
          const matched = slot.myOk && slot.partnerOk;
          return (
            <button
              key={slot.id}
              type="button"
              className={matched ? "meetup-slot meetup-slot-matched" : "meetup-slot"}
              aria-pressed={slot.myOk}
              aria-disabled={busy}
              onClick={() => void toggleSlot(slot.id, !slot.myOk)}
            >
              <strong>
                {day.weekday}, {day.monthShort} {day.day}
              </strong>
              <span>
                {formatTime(slot.startTime)} – {formatTime(slot.endTime)} PT
              </span>
              <span className="hint">
                {matched
                  ? "Matched!"
                  : slot.myOk && !slot.partnerOk
                    ? `You're in · waiting on ${match.partnerName}`
                    : !slot.myOk && slot.partnerOk
                      ? `${match.partnerName} is free — tap to confirm`
                      : "Tap if free"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
