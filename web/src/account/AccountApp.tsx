import { useCallback, useEffect, useState, type ReactNode } from "react";
import { can } from "../../../src/access";
import { Layout } from "../Layout";
import { head, href, safeNextPath, type AccountPage } from "../page";
import { signedInTopActions, type SessionUser } from "../session";
import { Announcements } from "./Announcements";
import {
  api,
  go,
  message,
  signedOut,
  useAction,
  useLoaded,
  type Announcement,
  type FeedPageData,
  type MeetupPendingSummary,
  type MeetupState,
  type Member,
} from "./api";
import { Feed } from "./Feed";
import { Field, Form, NewPasswordField, Notice, UsernameField } from "./form";
import { Meetups } from "./Meetups";
import { Members } from "./Members";
import { RolesGuide } from "./RolesGuide";
import { RssSubscription } from "./RssSubscription";

type AccountViewProps = { onUser: (user: SessionUser) => void };

const pages: Record<AccountPage, (props: AccountViewProps) => ReactNode> = {
  login: Login,
  invite: AcceptInvite,
  reset: AcceptReset,
  announcements: AnnouncementsPage,
  feed: FeedPage,
  meetups: MeetupsPage,
  members: MembersPage,
  account: Account,
};

export function AccountApp({ kind }: { kind: AccountPage }) {
  const [navUser, setNavUser] = useState<SessionUser | null>(null);
  const handleUser = useCallback((next: SessionUser) => {
    setNavUser((prev) => (prev?.id === next.id && prev.role === next.role ? prev : next));
  }, []);
  const Content = pages[kind];
  const wide = kind === "announcements" || kind === "feed" || kind === "meetups";
  return (
    <Layout
      topActions={navUser ? signedInTopActions(navUser, kind) : undefined}
      accountMenu={
        navUser
          ? {
              current: kind === "account",
              onSignOut: async () => {
                await api.logout.mutate();
                go("/login/");
              },
            }
          : undefined
      }
    >
      <div className={wide ? "account account-wide" : "account"}>
        <h1>{head({ kind }).title.split(":")[0]}</h1>
        <noscript>
          <p>This page needs JavaScript. Turn it on and reload.</p>
        </noscript>
        <Content onUser={handleUser} />
      </div>
    </Layout>
  );
}

function Login() {
  const [redirecting, setRedirecting] = useState(false);
  const next = safeNextPath(
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("next")
  );

  useEffect(() => {
    let active = true;
    api.me
      .query()
      .then((me) => {
        if (!active || me === null) return;
        setRedirecting(true);
        window.location.replace(href(next));
      })
      .catch(() => {
        // Keep the login form usable if the session check fails transiently.
      });
    return () => {
      active = false;
    };
  }, [next]);

  if (redirecting) return <p>Already signed in. Redirecting…</p>;

  return (
    <>
      <Form
        action="Sign in"
        submit={async (field) => {
          await api.login.mutate({ username: field("username"), password: field("password") });
          go(next);
        }}
      >
        <UsernameField />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
      </Form>
      <p className="hint">
        Forgot your password? Ask someone in leadership for a link to choose a new one.
      </p>
    </>
  );
}

const hash = () => (typeof window === "undefined" ? "" : window.location.hash.slice(1));
const firstHash = hash();
/** The part of the link after #, which browsers do not send to servers. "Skip to content" replaces it. */
const linkCode = () => (hash() === "main" ? firstHash : hash());

function AcceptInvite() {
  return (
    <Form
      action="Create account"
      submit={async (field) => {
        await api.acceptInvite.mutate({
          code: linkCode(),
          username: field("username"),
          displayName: field("displayName"),
          password: field("password"),
        });
        go("/announcements/");
      }}
    >
      <Field
        label="Name"
        name="displayName"
        autoComplete="name"
        maxLength={80}
        hint="What other members see. You can change it later."
      />
      <UsernameField hint="For signing in. 3 to 32 letters, numbers, dots, dashes or underscores." />
      <NewPasswordField />
    </Form>
  );
}

function AcceptReset() {
  return (
    <>
      <p>This signs you out everywhere else and cancels any unused links you made.</p>
      <Form
        action="Save password"
        submit={async (field) => {
          await api.acceptReset.mutate({ code: linkCode(), password: field("password") });
          go("/announcements/");
        }}
      >
        <NewPasswordField label="New password" />
      </Form>
    </>
  );
}

function AnnouncementsPage({ onUser }: AccountViewProps) {
  const [includeArchived, setIncludeArchived] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("archived") === "1"
  );
  const [data, setData] = useState<{
    me: Member;
    items: Announcement[];
    pendingMeetups: MeetupPendingSummary[];
  }>();
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    try {
      const me = await api.me.query();
      if (me === null) {
        go("/login/");
        return;
      }
      const canWrite = can(me, "write", { type: "announcements" });
      const [items, pendingMeetups] = await Promise.all([
        api.announcements.query({
          includeArchived: canWrite && includeArchived,
        }),
        can(me, "read", { type: "meetups" })
          ? api.meetupPendingSummary.query()
          : Promise.resolve([]),
      ]);
      setData({ me, items, pendingMeetups });
      setError(undefined);
    } catch (e) {
      if (signedOut(e)) go("/login/");
      else setError(message(e));
    }
  }, [includeArchived]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (data) onUser({ id: data.me.id, role: data.me.role });
  }, [data, onUser]);

  if (!data) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  const singlePending = data.pendingMeetups.length === 1 ? data.pendingMeetups[0]! : null;
  return (
    <>
      <Notice error={error} />
      {singlePending ? (
        <aside className="meetup-banner" aria-label="Pending meetup match">
          <p>
            <strong>Meetup match with {singlePending.partnerName}:</strong>{" "}
            {singlePending.placeSelected ? (
              <>
                {singlePending.placeName}
                {singlePending.placeCity &&
                !singlePending.placeName
                  .toLowerCase()
                  .includes(singlePending.placeCity.toLowerCase())
                  ? `, ${singlePending.placeCity}`
                  : ""}
              </>
            ) : (
              <>near {singlePending.midpointLabel}</>
            )}
            .{" "}
            {singlePending.placeSelected
              ? "Pick times that work for you to confirm."
              : "Suggest a spot and pick times that work for you."}
          </p>
          <a className="button primary" href={href(`/meetups/#match=${singlePending.matchId}`)}>
            {singlePending.placeSelected ? "Pick times" : "Pick spot & times"}
          </a>
        </aside>
      ) : (
        data.pendingMeetups.length > 1 && (
          <aside className="meetup-banner" aria-label="Pending meetup matches">
            <p>
              <strong>
                {data.pendingMeetups.length} pending meetup matches (with{" "}
                {data.pendingMeetups.map((p) => p.partnerName).join(", ")}).
              </strong>{" "}
              Pick spots and times to confirm.
            </p>
            <a className="button primary" href={href("/meetups/")}>
              Open meetups
            </a>
          </aside>
        )
      )}
      <Announcements
        me={data.me}
        items={data.items}
        includeArchived={includeArchived}
        setIncludeArchived={setIncludeArchived}
        reload={reload}
      />
    </>
  );
}

function initialFeedParams(): { page: number; query: string; platform: string } {
  if (typeof window === "undefined") return { page: 1, query: "", platform: "" };
  const params = new URLSearchParams(window.location.search);
  const rawPage = params.get("page") ?? "";
  const page = /^\d{1,9}$/.test(rawPage) ? Math.max(1, Number.parseInt(rawPage, 10)) : 1;
  return {
    page,
    query: (params.get("q") ?? "").trim(),
    platform: (params.get("platform") ?? "").trim(),
  };
}

function FeedPage({ onUser }: AccountViewProps) {
  const [params, setParams] = useState(initialFeedParams);
  const [state, setState] = useState<{ me: Member; data: FeedPageData }>();
  const [error, setError] = useState<string>();

  const syncUrl = (next: { page: number; query: string; platform: string }) => {
    const search = new URLSearchParams();
    if (next.query.length > 0) search.set("q", next.query);
    if (next.platform.length > 0) search.set("platform", next.platform);
    if (next.page > 1) search.set("page", String(next.page));
    const qs = search.toString();
    window.history.replaceState(null, "", qs.length > 0 ? `?${qs}` : window.location.pathname);
  };

  const reload = useCallback(async () => {
    try {
      const me = await api.me.query();
      if (me === null) {
        go("/login/");
        return;
      }
      if (!can(me, "read", { type: "feed" })) {
        onUser({ id: me.id, role: me.role });
        setError("Your account can't see the feed.");
        return;
      }
      const data = await api.feedEntries.query({
        page: params.page,
        query: params.query,
        platform: params.platform,
      });
      setState({ me, data });
      setError(undefined);
    } catch (e) {
      if (signedOut(e)) go("/login/");
      else setError(message(e));
    }
  }, [onUser, params.page, params.platform, params.query]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (state) onUser({ id: state.me.id, role: state.me.role });
  }, [state, onUser]);

  if (!state) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Notice error={error} />
      <Feed
        me={state.me}
        data={state.data}
        onQueryChange={(query) => {
          const next = { page: 1, query, platform: params.platform };
          syncUrl(next);
          setParams(next);
        }}
        onPlatformChange={(platform) => {
          const next = { page: 1, query: params.query, platform };
          syncUrl(next);
          setParams(next);
        }}
        onPageChange={(page) => {
          const next = { page, query: params.query, platform: params.platform };
          syncUrl(next);
          setParams(next);
        }}
        reload={reload}
      />
    </>
  );
}

function MeetupsPage({ onUser }: AccountViewProps) {
  const [includeArchived, setIncludeArchived] = useState(false);
  const [state, setState] = useState<{ me: Member; data: MeetupState }>();
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    try {
      const me = await api.me.query();
      if (me === null) {
        go("/login/");
        return;
      }
      if (!can(me, "read", { type: "meetups" })) {
        onUser({ id: me.id, role: me.role });
        setError("Your account can't use meetups.");
        return;
      }
      const data = await api.meetupState.query({ includeArchived });
      setState({ me, data });
      setError(undefined);
    } catch (e) {
      if (signedOut(e)) go("/login/");
      else setError(message(e));
    }
  }, [includeArchived, onUser]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (state) onUser({ id: state.me.id, role: state.me.role });
  }, [state, onUser]);

  if (!state) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Notice error={error} />
      <Meetups
        me={state.me}
        state={state.data}
        reload={reload}
        includeArchived={includeArchived}
        setIncludeArchived={setIncludeArchived}
      />
    </>
  );
}

function MembersPage({ onUser }: AccountViewProps) {
  const { data, error, reload } = useLoaded(async () => {
    const me = await api.me.query();
    if (me === null) return null;
    const allowed = can(me, "read", { type: "profiles" });
    return { me, members: allowed ? await api.members.query() : null };
  });

  useEffect(() => {
    if (data) onUser({ id: data.me.id, role: data.me.role });
  }, [data, onUser]);

  if (!data) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Notice error={error} />
      {data.members === null ? (
        <p>Your account can&apos;t see the member list.</p>
      ) : (
        <Members me={data.me} members={data.members} reload={reload} />
      )}
    </>
  );
}

function Account({ onUser }: AccountViewProps) {
  const { data: me, error, reload } = useLoaded(() => api.me.query());

  useEffect(() => {
    if (me) onUser({ id: me.id, role: me.role });
  }, [me, onUser]);

  if (!me) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <p>
        Signed in as <strong>{me.username}</strong> ({me.role}).
      </p>
      <RolesGuide currentRole={me.role} />
      <section>
        <h2>Name</h2>
        <Form
          action="Save name"
          submit={async (field) => {
            await api.setDisplayName.mutate({ displayName: field("displayName") });
            await reload();
            return "Saved.";
          }}
        >
          <Field
            label="Name"
            name="displayName"
            autoComplete="name"
            maxLength={80}
            defaultValue={me.displayName}
          />
        </Form>
      </section>
      <section>
        <h2>Password</h2>
        <Form
          action="Change password"
          submit={async (field) => {
            await api.changePassword.mutate({
              current: field("current"),
              next: field("password"),
            });
            return "Password changed. Your other devices are signed out, and any unused links you made are canceled.";
          }}
        >
          {/* Tells password managers which account this is. */}
          <input type="hidden" name="username" autoComplete="username" value={me.username} />
          <Field
            label="Current password"
            name="current"
            type="password"
            autoComplete="current-password"
          />
          <NewPasswordField label="New password" />
        </Form>
      </section>
      <CalendarSubscription />
      <RssSubscription />
    </>
  );
}

function CalendarSubscription() {
  const { data, error, reload } = useLoaded(() => api.calendarSubscription.query());
  const { busy, error: actionError, done, run } = useAction();
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);

  const rotate = () =>
    run(async () => {
      setCopied(false);
      const next = await api.rotateCalendarSubscription.mutate();
      setUrl(next.url);
      await reload();
      return "Copy this link now — it is not shown again.";
    });

  const revoke = () => {
    if (
      !window.confirm(
        "Revoke your calendar subscription link? Existing subscriptions will stop updating."
      )
    ) {
      return;
    }
    void run(async () => {
      setUrl(undefined);
      setCopied(false);
      await api.revokeCalendarSubscription.mutate();
      await reload();
      return "Calendar link revoked.";
    });
  };

  const copy = () => {
    if (!url) return;
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  };

  return (
    <section>
      <h2>Calendar subscription</h2>
      <p className="hint">
        Subscribe to announcements with dates in Apple Calendar, Google Calendar, or Proton
        Calendar. Treat this link like a private key: anyone with it can read your event feed,
        though it cannot sign in to the site.
      </p>
      {!data ? (
        error === undefined ? (
          <p>Loading…</p>
        ) : (
          <Notice error={error} />
        )
      ) : (
        <>
          <p>
            {data.active
              ? "A subscription link is active. Regenerating it immediately disables the old link."
              : "No subscription link yet."}
          </p>
          <div className="actions">
            <button
              type="button"
              className="button primary"
              aria-disabled={busy}
              onClick={() => void rotate()}
            >
              {data.active ? "Regenerate link" : "Create calendar link"}
            </button>
            {data.active && (
              <button type="button" className="button" aria-disabled={busy} onClick={revoke}>
                Revoke link
              </button>
            )}
          </div>
          {url !== undefined && (
            <div className="form">
              <Field
                label="Subscription URL"
                name="calendarUrl"
                readOnly
                value={url}
                onFocus={(e) => e.target.select()}
                hint="In Apple Calendar: File → New Calendar Subscription. In Google Calendar: Other calendars → From URL. In Proton Calendar: Settings → Calendars → Add calendar from URL."
              />
              <button type="button" className="button" onClick={() => void copy()}>
                Copy link
              </button>
              <Notice done={copied ? "Copied." : undefined} />
            </div>
          )}
          <Notice error={actionError} done={done} />
        </>
      )}
    </section>
  );
}
