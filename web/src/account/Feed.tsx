import { useEffect, useId, useState, type FormEvent } from "react";
import { can } from "../../../src/access";
import { isSafeHttpUrl } from "../../../src/rss-url";
import { splitCategories } from "../../../src/rss-xml";
import { api, useAction, type FeedEntry, type FeedPageData, type Member } from "./api";
import { Field, Form, Notice } from "./form";
import { RssSubscription } from "./RssSubscription";

type Props = {
  me: Member;
  data: FeedPageData;
  onQueryChange: (query: string) => void;
  onPlatformChange: (platform: string) => void;
  onPageChange: (page: number) => void;
  reload: () => Promise<void>;
};

const SUGGESTED_PLATFORMS = ["YouTube", "Substack", "RSS", "Spotify", "Rumble", "Podomatic", "X"];

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  dateStyle: "medium",
  timeStyle: "short",
});

function formatPublishedAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : `${dateFormatter.format(date)} PT`;
}

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOptionalPublishedAt(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function parseEnclosure(field: (name: string) => string):
  | {
      enclosureUrl: string | null;
      enclosureType: string | null;
      enclosureLength: number | null;
    }
  | { error: string } {
  const url = field("enclosureUrl").trim();
  const type = field("enclosureType").trim();
  const rawLength = field("enclosureLength").trim();
  const provided = Number(url.length > 0) + Number(type.length > 0) + Number(rawLength.length > 0);
  if (provided === 0) {
    return { enclosureUrl: null, enclosureType: null, enclosureLength: null };
  }
  if (provided < 3) {
    return { error: "Media enclosure needs a URL, MIME type, and byte length together, or none." };
  }
  const length = Number(rawLength);
  if (!Number.isSafeInteger(length) || length <= 0) {
    return { error: "Enclosure byte length must be a positive whole number." };
  }
  return { enclosureUrl: url, enclosureType: type, enclosureLength: length };
}

function validateFeedForm(field: (name: string) => string): string | undefined {
  const rawPublished = field("publishedAt").trim();
  if (rawPublished.length > 0 && parseOptionalPublishedAt(rawPublished) === null) {
    return "Enter a valid publication date.";
  }
  const enclosure = parseEnclosure(field);
  if ("error" in enclosure) return enclosure.error;
  return undefined;
}

export function pagerItems(current: number, total: number): (number | "gap")[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const pages = new Set<number>([1, total, current - 1, current, current + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const items: (number | "gap")[] = [];
  for (const page of sorted) {
    const previous = items.at(-1);
    if (typeof previous === "number" && page - previous > 1) items.push("gap");
    items.push(page);
  }
  return items;
}

export function Feed({ me, data, onQueryChange, onPlatformChange, onPageChange, reload }: Props) {
  const canWrite = can(me, "write", { type: "feed" });
  const [searchInput, setSearchInput] = useState(data.query);
  const [editingId, setEditingId] = useState<number>();
  const [formKey, setFormKey] = useState(0);
  const [createdNotice, setCreatedNotice] = useState<string>();
  const platformListId = useId();
  const suggestedPlatforms = Array.from(new Set([...SUGGESTED_PLATFORMS, ...data.platforms]));

  useEffect(() => {
    setSearchInput(data.query);
  }, [data.query]);

  const onSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onQueryChange(searchInput.trim());
  };

  const hasFilters = data.query.length > 0 || data.platform.length > 0;
  const countText = hasFilters
    ? `${data.totalEntries} matching${data.platform ? ` on ${data.platform}` : ""}${data.query ? ` for "${data.query}"` : ""}`
    : `${data.totalEntries} ${data.totalEntries === 1 ? "entry" : "entries"}`;

  return (
    <>
      <datalist id={platformListId}>
        {suggestedPlatforms.map((platform) => (
          <option key={platform} value={platform} />
        ))}
      </datalist>
      <RssSubscription compact />
      {canWrite && (
        <section className="feed-compose">
          <details>
            <summary>Add entry</summary>
            <Notice done={createdNotice} />
            <Form
              key={formKey}
              action="Add entry"
              validate={validateFeedForm}
              submit={async (field) => {
                setCreatedNotice(undefined);
                const enclosure = parseEnclosure(field);
                if ("error" in enclosure) throw new Error(enclosure.error);
                await api.createFeedEntry.mutate({
                  url: field("url"),
                  title: field("title"),
                  channel: optionalText(field("channel")),
                  platform: optionalText(field("platform")),
                  paid: field("paid") === "on",
                  publishedAt: parseOptionalPublishedAt(field("publishedAt")),
                  description: optionalText(field("description")),
                  author: optionalText(field("author")),
                  categories: optionalText(field("categories")),
                  guid: optionalText(field("guid")),
                  ...enclosure,
                });
                setFormKey((n) => n + 1);
                setCreatedNotice("Entry added.");
                await reload();
              }}
            >
              <Field
                label="URL"
                name="url"
                type="url"
                placeholder="https://example.com/post"
                maxLength={2500}
                hint="Tracking parameters such as utm_source and si are removed automatically."
              />
              <Field label="Title" name="title" maxLength={500} />
              <div className="field-grid">
                <Field label="Channel" name="channel" required={false} maxLength={200} />
                <Field
                  label="Platform"
                  name="platform"
                  required={false}
                  maxLength={100}
                  list={platformListId}
                />
              </div>
              <label className="check">
                <input type="checkbox" name="paid" />
                Paid content
              </label>
              <Field
                label="Published"
                name="publishedAt"
                type="datetime-local"
                required={false}
                hint="Optional. Leave blank to publish now."
              />
              <div className="field">
                <label htmlFor={`create-desc-${formKey}`}>Description</label>
                <textarea
                  id={`create-desc-${formKey}`}
                  name="description"
                  maxLength={20_000}
                  placeholder="Optional"
                />
              </div>
              <details className="feed-more-fields">
                <summary>More details</summary>
                <div className="feed-more-inner">
                  <Field label="Author" name="author" required={false} maxLength={200} />
                  <Field
                    label="Categories"
                    name="categories"
                    required={false}
                    maxLength={500}
                    hint="Comma-separated, optional."
                  />
                  <Field
                    label="Custom GUID"
                    name="guid"
                    required={false}
                    maxLength={500}
                    hint="Optional. Leave blank to use the cleaned URL as a permalink GUID."
                  />
                  <Field
                    label="Enclosure URL"
                    name="enclosureUrl"
                    type="url"
                    required={false}
                    maxLength={2000}
                  />
                  <div className="field-grid">
                    <Field
                      label="Enclosure MIME type"
                      name="enclosureType"
                      required={false}
                      maxLength={200}
                      placeholder="audio/mpeg"
                    />
                    <Field
                      label="Enclosure size (bytes)"
                      name="enclosureLength"
                      type="number"
                      min={1}
                      step={1}
                      required={false}
                    />
                  </div>
                </div>
              </details>
            </Form>
          </details>
        </section>
      )}

      <div className="feed-toolbar">
        <form className="feed-search" role="search" onSubmit={onSearch}>
          <label className="skip-visually" htmlFor="feed-search-input">
            Search entries
          </label>
          <input
            id="feed-search-input"
            type="search"
            aria-label="Search entries"
            placeholder="Search titles, channels, or descriptions"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            maxLength={500}
          />
          {(data.platforms.length > 0 || data.platform.length > 0) && (
            <select
              className="feed-platform-select"
              aria-label="Filter by platform"
              value={data.platform}
              onChange={(e) => onPlatformChange(e.target.value)}
            >
              <option value="">All platforms</option>
              {Array.from(new Set([...data.platforms, ...(data.platform ? [data.platform] : [])]))
                .sort()
                .map((platform) => (
                  <option key={platform} value={platform}>
                    {platform}
                  </option>
                ))}
            </select>
          )}
          <button type="submit" className="button">
            Search
          </button>
          {hasFilters && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setSearchInput("");
                onQueryChange("");
                if (data.platform.length > 0) onPlatformChange("");
              }}
            >
              Clear
            </button>
          )}
        </form>
        <p className="hint feed-count">{countText}</p>
      </div>

      {data.entries.length === 0 ? (
        <p className="feed-empty">
          {hasFilters
            ? data.query.length > 0
              ? `No entries match "${data.query}"${data.platform ? ` on ${data.platform}` : ""}.`
              : `No entries on ${data.platform}.`
            : "No entries yet."}
        </p>
      ) : (
        <ul className="feed-entries">
          {data.entries.map((entry) =>
            editingId === entry.id && canWrite ? (
              <EntryEditRow
                key={entry.id}
                entry={entry}
                platformListId={platformListId}
                onCancel={() => setEditingId(undefined)}
                onSaved={async () => {
                  setEditingId(undefined);
                  await reload();
                }}
              />
            ) : (
              <EntryRow
                key={entry.id}
                entry={entry}
                canWrite={canWrite}
                onEdit={() => setEditingId(entry.id)}
                reload={reload}
              />
            )
          )}
        </ul>
      )}

      {data.totalPages > 1 && (
        <nav className="feed-pager" aria-label="Pagination">
          <button
            type="button"
            className="button"
            disabled={data.page <= 1}
            onClick={() => onPageChange(data.page - 1)}
          >
            Previous
          </button>
          {pagerItems(data.page, data.totalPages).map((item, idx) =>
            item === "gap" ? (
              <span key={`gap-${idx}`} className="hint" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className="button"
                aria-current={item === data.page ? "page" : undefined}
                onClick={() => onPageChange(item)}
              >
                {item}
              </button>
            )
          )}
          <button
            type="button"
            className="button"
            disabled={data.page >= data.totalPages}
            onClick={() => onPageChange(data.page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </>
  );
}

function EntryRow({
  entry,
  canWrite,
  onEdit,
  reload,
}: {
  entry: FeedEntry;
  canWrite: boolean;
  onEdit: () => void;
  reload: () => Promise<void>;
}) {
  const { busy, error, run } = useAction();
  const categories = splitCategories(entry.categories);
  const safeUrl = isSafeHttpUrl(entry.url);
  const safeEnclosure = entry.enclosureUrl !== null && isSafeHttpUrl(entry.enclosureUrl);

  const remove = () => {
    if (!window.confirm(`Delete "${entry.title}"?`)) return;
    void run(async () => {
      await api.deleteFeedEntry.mutate({ id: entry.id });
      await reload();
    });
  };

  return (
    <li className="feed-entry">
      <div className="feed-entry-body">
        <div className="feed-entry-title">
          {safeUrl ? (
            <a href={entry.url} target="_blank" rel="noopener noreferrer">
              {entry.title}
            </a>
          ) : (
            <span>
              {entry.title} <span className="hint">(unsafe link hidden)</span>
            </span>
          )}
        </div>
        <div className="hint feed-entry-meta">
          {entry.channel.length > 0 && <span className="feed-entry-channel">{entry.channel}</span>}
          {entry.platform.length > 0 && (
            <span className="badge feed-entry-platform">{entry.platform}</span>
          )}
          {entry.paid && <span className="badge badge-paid">Paid content</span>}
          <time dateTime={entry.publishedAt}>{formatPublishedAt(entry.publishedAt)}</time>
          {entry.author.length > 0 && <span>· {entry.author}</span>}
        </div>
        {categories.length > 0 && (
          <div className="announcement-badges">
            {categories.map((cat) => (
              <span key={cat} className="badge">
                {cat}
              </span>
            ))}
          </div>
        )}
        {entry.description.length > 0 && (
          <p className="feed-entry-description">{entry.description}</p>
        )}
        {safeEnclosure && entry.enclosureUrl !== null && (
          <p className="hint feed-entry-enclosure">
            <a href={entry.enclosureUrl} target="_blank" rel="noopener noreferrer">
              Attachment ({entry.enclosureType}, {entry.enclosureLength} bytes)
            </a>
          </p>
        )}
        <Notice error={error} />
      </div>
      {canWrite && (
        <div className="feed-entry-actions">
          <button type="button" className="button" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="button" aria-disabled={busy} onClick={remove}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}

function EntryEditRow({
  entry,
  platformListId,
  onCancel,
  onSaved,
}: {
  entry: FeedEntry;
  platformListId: string;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  return (
    <li className="feed-entry feed-entry-editing">
      <Form
        action="Save"
        validate={validateFeedForm}
        submit={async (field) => {
          const enclosure = parseEnclosure(field);
          if ("error" in enclosure) throw new Error(enclosure.error);
          const published = parseOptionalPublishedAt(field("publishedAt"));
          await api.updateFeedEntry.mutate({
            id: entry.id,
            url: field("url"),
            title: field("title"),
            channel: optionalText(field("channel")),
            platform: optionalText(field("platform")),
            paid: field("paid") === "on",
            description: optionalText(field("description")),
            author: optionalText(field("author")),
            categories: optionalText(field("categories")),
            ...(published !== null ? { publishedAt: published } : {}),
            ...enclosure,
          });
          await onSaved();
        }}
      >
        <Field label="URL" name="url" type="url" defaultValue={entry.url} maxLength={2500} />
        <Field label="Title" name="title" defaultValue={entry.title} maxLength={500} />
        <div className="field-grid">
          <Field
            label="Channel"
            name="channel"
            required={false}
            defaultValue={entry.channel}
            maxLength={200}
          />
          <Field
            label="Platform"
            name="platform"
            required={false}
            defaultValue={entry.platform}
            maxLength={100}
            list={platformListId}
          />
        </div>
        <label className="check">
          <input type="checkbox" name="paid" defaultChecked={entry.paid} />
          Paid content
        </label>
        <Field
          label="Published"
          name="publishedAt"
          type="datetime-local"
          required={false}
          hint={`Currently ${formatPublishedAt(entry.publishedAt)}. Leave blank to keep it.`}
        />
        <div className="field">
          <label htmlFor={`edit-desc-${entry.id}`}>Description</label>
          <textarea
            id={`edit-desc-${entry.id}`}
            name="description"
            defaultValue={entry.description}
            maxLength={20_000}
          />
        </div>
        <details className="feed-more-fields">
          <summary>More details</summary>
          <div className="feed-more-inner">
            <Field
              label="Author"
              name="author"
              required={false}
              defaultValue={entry.author}
              maxLength={200}
            />
            <Field
              label="Categories"
              name="categories"
              required={false}
              defaultValue={entry.categories}
              maxLength={500}
              hint="Comma-separated."
            />
            <Field
              label="Enclosure URL"
              name="enclosureUrl"
              type="url"
              required={false}
              defaultValue={entry.enclosureUrl ?? ""}
              maxLength={2000}
            />
            <div className="field-grid">
              <Field
                label="Enclosure MIME type"
                name="enclosureType"
                required={false}
                defaultValue={entry.enclosureType ?? ""}
                maxLength={200}
              />
              <Field
                label="Enclosure size (bytes)"
                name="enclosureLength"
                type="number"
                min={1}
                step={1}
                required={false}
                defaultValue={entry.enclosureLength ?? ""}
              />
            </div>
          </div>
        </details>
        <button type="button" className="button" onClick={onCancel}>
          Cancel
        </button>
      </Form>
    </li>
  );
}
