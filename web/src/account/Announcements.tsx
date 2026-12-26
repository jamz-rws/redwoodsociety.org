import { useEffect, useId, useRef, useState } from "react";
import { can } from "../../../src/access";
import { href } from "../page";
import { api, useAction, type Announcement, type Member } from "./api";
import {
  addDays,
  eventsOnDay,
  formatDayEventTime,
  formatDayShort,
  formatEventSchedule,
  formatMonthHeading,
  formatPostedDate,
  formatWeekHeading,
  monthGrid,
  parseIsoDate,
  scheduleBounds,
  scheduleOrderError,
  shiftMonth,
  splitTextWithLinks,
  todayPacific,
  weekDays,
} from "./calendar";
import { Field, Form, Notice } from "./form";

type ViewMode = "list" | "calendar";
type CalendarScale = "month" | "week";

type Props = {
  me: Member;
  items: Announcement[];
  includeArchived: boolean;
  setIncludeArchived: (next: boolean) => void;
  reload: () => Promise<void>;
};

const kinds: { value: Announcement["kind"]; label: string }[] = [
  { value: "announcement", label: "Announcement" },
  { value: "event", label: "Event" },
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const nullable = (raw: string) => {
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
};

function readScheduleFields(field: (name: string) => string) {
  const isEvent = field("kind") === "event";
  return {
    kind: isEvent ? ("event" as const) : ("announcement" as const),
    title: field("title"),
    body: field("body"),
    eventDate: isEvent ? nullable(field("eventDate")) : null,
    endDate: isEvent ? nullable(field("endDate")) : null,
    startTime: isEvent ? nullable(field("startTime")) : null,
    endTime: isEvent ? nullable(field("endTime")) : null,
    location: isEvent ? field("location") : "",
  };
}

function hashAnnouncementId(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const match = /^#announcement=(\d+)$/.exec(window.location.hash);
  return match ? Number(match[1]) : undefined;
}

export function Announcements({ me, items, includeArchived, setIncludeArchived, reload }: Props) {
  const canWrite = can(me, "write", { type: "announcements" });
  const [view, setView] = useState<ViewMode>("list");
  const [scale, setScale] = useState<CalendarScale>("month");
  const [cursor, setCursor] = useState(() => todayPacific());
  const [selectedId, setSelectedId] = useState<number>();
  const [highlightedId] = useState<number | undefined>(() => hashAnnouncementId());
  const scrolledRef = useRef(false);

  useEffect(() => {
    if (scrolledRef.current || highlightedId === undefined) return;
    if (!items.some((item) => item.id === highlightedId)) return;
    const element = document.getElementById(`announcement-${highlightedId}`);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      scrolledRef.current = true;
    }
  }, [highlightedId, items]);

  const selected = items.find((item) => item.id === selectedId && !item.archived);
  const scheduled = items.filter((item) => !item.archived && item.kind === "event");

  const showOnCalendar = (item: Announcement) => {
    if (!item.eventDate) return;
    setCursor(item.eventDate);
    setSelectedId(item.id);
    setView("calendar");
  };

  return (
    <>
      {canWrite && <CreateAnnouncement reload={reload} />}

      <div className="announcement-toolbar">
        <div className="actions" role="group" aria-label="View">
          <button
            type="button"
            className="button"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            List
          </button>
          <button
            type="button"
            className="button"
            aria-pressed={view === "calendar"}
            onClick={() => setView("calendar")}
          >
            Calendar
          </button>
        </div>

        {view === "calendar" && (
          <div className="actions" role="group" aria-label="Calendar scale">
            <button
              type="button"
              className="button"
              aria-pressed={scale === "month"}
              onClick={() => setScale("month")}
            >
              Month
            </button>
            <button
              type="button"
              className="button"
              aria-pressed={scale === "week"}
              onClick={() => setScale("week")}
            >
              Week
            </button>
          </div>
        )}

        {view === "list" && canWrite && (
          <label className="check">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            Show archived
          </label>
        )}
      </div>

      {view === "list" ? (
        items.length === 0 ? (
          <p className="hint">No announcements yet.</p>
        ) : (
          <div className="announcement-list">
            {items.map((item) => (
              <AnnouncementCard
                key={item.id}
                item={item}
                canWrite={canWrite}
                highlighted={item.id === highlightedId}
                reload={reload}
                onShowCalendar={
                  item.kind === "event" && !item.archived ? () => showOnCalendar(item) : undefined
                }
              />
            ))}
          </div>
        )
      ) : (
        <section aria-label="Announcements calendar">
          <CalendarView
            items={scheduled}
            scale={scale}
            cursor={cursor}
            selectedId={selected?.id}
            onCursorChange={setCursor}
            onSelect={setSelectedId}
          />
          {selected && (
            <CalendarDetail
              item={selected}
              canWrite={canWrite}
              reload={reload}
              onClose={() => setSelectedId(undefined)}
            />
          )}
        </section>
      )}
    </>
  );
}

export function CalendarDetail({
  item,
  canWrite,
  reload,
  onClose,
}: {
  item: Announcement;
  canWrite: boolean;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  return (
    <div className="calendar-detail">
      <div className="calendar-detail-header">
        <p className="hint">Selected event</p>
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
      </div>
      <AnnouncementCard key={item.id} item={item} canWrite={canWrite} reload={reload} />
    </div>
  );
}

function validateAnnouncementSchedule(field: (name: string) => string): string | undefined {
  if (field("kind") !== "event") return undefined;
  return scheduleOrderError({
    eventDate: field("eventDate"),
    endDate: field("endDate"),
    startTime: field("startTime"),
    endTime: field("endTime"),
  });
}

function AnnouncementFields({ defaults }: { defaults?: Announcement }) {
  const bodyId = useId();
  const kindLabelId = useId();
  const [kind, setKind] = useState<Announcement["kind"]>(defaults?.kind ?? "announcement");
  const [eventDate, setEventDate] = useState(defaults?.eventDate ?? "");
  const [endDate, setEndDate] = useState(defaults?.endDate ?? "");
  const [startTime, setStartTime] = useState(defaults?.startTime ?? "");
  const [endTime, setEndTime] = useState(defaults?.endTime ?? "");

  const draft = { eventDate, endDate, startTime, endTime };
  const bounds = scheduleBounds(draft);
  const orderError = scheduleOrderError(draft);

  return (
    <>
      <div className="field">
        <span id={kindLabelId}>Type</span>
        <input type="hidden" name="kind" value={kind} />
        <div className="actions" role="radiogroup" aria-labelledby={kindLabelId}>
          {kinds.map(({ value, label }, index) => (
            <button
              key={value}
              type="button"
              role="radio"
              className="button"
              aria-checked={kind === value}
              tabIndex={kind === value ? 0 : -1}
              onClick={() => setKind(value)}
              onKeyDown={(e) => {
                const step =
                  e.key === "ArrowRight" || e.key === "ArrowDown"
                    ? 1
                    : e.key === "ArrowLeft" || e.key === "ArrowUp"
                      ? -1
                      : 0;
                if (step === 0) return;
                e.preventDefault();
                const next = kinds[(index + step + kinds.length) % kinds.length]!;
                setKind(next.value);
                (
                  e.currentTarget.parentElement?.children[kinds.indexOf(next)] as HTMLElement
                ).focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="hint">Events have a date and appear on the calendar.</p>
      </div>
      <Field label="Title" name="title" maxLength={120} defaultValue={defaults?.title} />
      <div className="field">
        <label htmlFor={bodyId}>Message</label>
        <textarea
          id={bodyId}
          name="body"
          required
          rows={5}
          maxLength={8000}
          defaultValue={defaults?.body}
        />
        <p className="hint">
          Plain text with line breaks. Web links starting with https:// are clickable.
        </p>
      </div>
      {kind === "event" && (
        <>
          <div className="field-grid">
            <Field
              label="Start date"
              name="eventDate"
              type="date"
              required
              max={bounds.eventDateMax}
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
            />
            <Field
              label="End date"
              name="endDate"
              type="date"
              required={false}
              min={bounds.endDateMin}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
            <Field
              label="Start time (PT)"
              name="startTime"
              type="time"
              required={bounds.startTimeRequired}
              max={bounds.startTimeMax}
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
            <Field
              label="End time (PT)"
              name="endTime"
              type="time"
              required={false}
              min={bounds.endTimeMin}
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
            />
          </div>
          <div role="alert">
            {orderError !== undefined && <p className="error">{orderError}</p>}
          </div>
          <Field
            label="Location"
            name="location"
            maxLength={120}
            required={false}
            defaultValue={defaults?.location ?? ""}
            hint="Optional."
          />
        </>
      )}
    </>
  );
}

function CreateAnnouncement({ reload }: { reload: () => Promise<void> }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [formKey, setFormKey] = useState(0);
  return (
    <section className="announcement-compose">
      <details ref={detailsRef}>
        <summary>New announcement</summary>
        <Form
          key={formKey}
          action="Post announcement"
          validate={validateAnnouncementSchedule}
          submit={async (field) => {
            await api.createAnnouncement.mutate({
              ...readScheduleFields(field),
              pinned: field("pinned") === "on",
            });
            setFormKey((k) => k + 1);
            if (detailsRef.current) detailsRef.current.open = false;
            await reload();
            return "Posted.";
          }}
        >
          <AnnouncementFields />
          <label className="check">
            <input type="checkbox" name="pinned" />
            Pin to top
          </label>
        </Form>
      </details>
    </section>
  );
}

function AnnouncementBody({ text }: { text: string }) {
  return (
    <p className="announcement-body">
      {splitTextWithLinks(text).map((segment, index) =>
        segment.type === "link" ? (
          <a key={index} href={segment.href} rel="noopener noreferrer">
            {segment.value}
          </a>
        ) : (
          segment.value
        )
      )}
    </p>
  );
}

function AnnouncementCard({
  item,
  canWrite,
  highlighted = false,
  reload,
  onShowCalendar,
}: {
  item: Announcement;
  canWrite: boolean;
  highlighted?: boolean;
  reload: () => Promise<void>;
  onShowCalendar?: () => void;
}) {
  const { busy, error, run } = useAction();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setCopied(false);
  }, [item.id, item.shareCode]);
  const schedule = formatEventSchedule(item);
  const edited = item.updatedAt !== item.createdAt;

  const copyShareLink = () => {
    if (!item.shareCode) return;
    const url = `${window.location.origin}${href(`/a/${item.shareCode}`)}`;
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  };

  const togglePin = () =>
    run(async () => {
      await api.setAnnouncementPinned.mutate({ id: item.id, pinned: !item.pinned });
      await reload();
    });
  const toggleArchive = () =>
    run(async () => {
      await api.setAnnouncementArchived.mutate({ id: item.id, archived: !item.archived });
      await reload();
    });

  return (
    <article
      id={`announcement-${item.id}`}
      className={`announcement-card${item.pinned ? " is-pinned" : ""}${item.archived ? " is-archived" : ""}${highlighted ? " is-highlighted" : ""}`}
    >
      {(item.pinned || item.archived) && (
        <div className="announcement-badges">
          {item.pinned && <span className="badge badge-pinned">Pinned</span>}
          {item.archived && <span className="badge">Archived</span>}
        </div>
      )}
      <h2>{item.title}</h2>
      {(schedule !== null || item.location !== "") && (
        <div className="announcement-meta-row">
          <p className="announcement-schedule">
            {schedule !== null && <span>{schedule}</span>}
            {schedule !== null && item.location !== "" && " · "}
            {item.location !== "" && <span>{item.location}</span>}
          </p>
          {onShowCalendar && (
            <button type="button" className="link-button" onClick={onShowCalendar}>
              Show on calendar
            </button>
          )}
        </div>
      )}
      <AnnouncementBody text={item.body} />
      <p className="hint announcement-byline">
        Posted by {item.authorName} · {formatPostedDate(item.createdAt)}
        {edited && " · edited"}
        {!item.archived && item.shareCode !== "" && (
          <>
            {" · "}
            <button type="button" className="link-button" onClick={() => void copyShareLink()}>
              {copied ? "Link copied" : "Copy link"}
            </button>
          </>
        )}
      </p>

      {canWrite && (
        <details className="announcement-manage">
          <summary>Manage</summary>
          <Form
            action="Save changes"
            validate={validateAnnouncementSchedule}
            submit={async (field) => {
              await api.updateAnnouncement.mutate({
                id: item.id,
                ...readScheduleFields(field),
              });
              await reload();
              return "Saved.";
            }}
          >
            <AnnouncementFields defaults={item} />
          </Form>
          <div className="actions">
            {!item.archived && (
              <button
                type="button"
                className="button"
                aria-disabled={busy}
                onClick={() => void togglePin()}
              >
                {item.pinned ? "Unpin" : "Pin"}
              </button>
            )}
            <button
              type="button"
              className="button"
              aria-disabled={busy}
              onClick={() => void toggleArchive()}
            >
              {item.archived ? "Unarchive" : "Archive"}
            </button>
          </div>
          <Notice error={error} />
        </details>
      )}
    </article>
  );
}

function CalendarView({
  items,
  scale,
  cursor,
  selectedId,
  onCursorChange,
  onSelect,
}: {
  items: Announcement[];
  scale: CalendarScale;
  cursor: string;
  selectedId?: number;
  onCursorChange: (next: string) => void;
  onSelect: (id: number) => void;
}) {
  const today = todayPacific();
  const days = scale === "month" ? monthGrid(cursor) : weekDays(cursor);
  const heading = scale === "month" ? formatMonthHeading(cursor) : formatWeekHeading(days);
  const { month: activeMonth, year: activeYear } = parseIsoDate(cursor);
  const hasVisibleEvents = days.some((day) => eventsOnDay(items, day).length > 0);

  const step = (delta: number) =>
    onCursorChange(scale === "month" ? shiftMonth(cursor, delta) : addDays(cursor, delta * 7));

  return (
    <>
      <div className="calendar-header">
        <div className="actions">
          <button type="button" className="button" onClick={() => step(-1)}>
            Previous
          </button>
          <button type="button" className="button" onClick={() => onCursorChange(today)}>
            Today
          </button>
          <button type="button" className="button" onClick={() => step(1)}>
            Next
          </button>
        </div>
        <h2>{heading}</h2>
      </div>

      <div className="calendar-wrap">
        <div className={`calendar-grid calendar-${scale}`} role="region" aria-label={heading}>
          {scale === "month" &&
            WEEKDAYS.map((name) => (
              <div key={name} className="calendar-weekday">
                {name}
              </div>
            ))}
          {days.map((day) => {
            const { year, month } = parseIsoDate(day);
            const { weekday, day: dayNumber, monthShort } = formatDayShort(day);
            const outside = scale === "month" && (year !== activeYear || month !== activeMonth);
            const isToday = day === today;
            const dayEvents = eventsOnDay(items, day);
            return (
              <div
                key={day}
                className={`calendar-day${outside ? " is-outside" : ""}${isToday ? " is-today" : ""}`}
              >
                <div className="calendar-day-label">
                  {scale === "week" ? `${weekday}, ${monthShort} ${dayNumber}` : dayNumber}
                </div>
                <div className="calendar-events">
                  {dayEvents.map((event) => {
                    const isSelected = event.id === selectedId;
                    const timeLabel = formatDayEventTime(event, day, scale);
                    return (
                      <button
                        key={event.id}
                        type="button"
                        className={`calendar-event${isSelected ? " is-selected" : ""}${event.pinned ? " is-pinned" : ""}`}
                        aria-pressed={isSelected}
                        onClick={() => onSelect(event.id)}
                      >
                        {timeLabel !== "" && (
                          <span className="calendar-event-time">{timeLabel}</span>
                        )}
                        <span className="calendar-event-title">{event.title}</span>
                        {scale === "week" && event.location !== "" && (
                          <span className="calendar-event-location">{event.location}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {!hasVisibleEvents && (
        <p className="hint calendar-empty">
          No scheduled events in this {scale}. Announcements without dates appear in List view.
        </p>
      )}
      <p className="hint calendar-empty">
        Want these events in Apple, Google, or Proton Calendar?{" "}
        <a href={href("/account/")}>Get a private subscription link on Your account</a>.
      </p>
    </>
  );
}
