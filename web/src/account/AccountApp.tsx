import { useCallback, useEffect, useState, type ReactNode } from "react";
import { can } from "../../../src/access";
import { Layout } from "../Layout";
import { head, href, safeNextPath, type AccountPage } from "../page";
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
  type Member,
} from "./api";
import { Feed } from "./Feed";
import { Field, Form, NewPasswordField, Notice, UsernameField } from "./form";
import { Members } from "./Members";
import { RolesGuide } from "./RolesGuide";
import { RssSubscription } from "./RssSubscription";

const pages: Record<AccountPage, () => ReactNode> = {
  login: Login,
  invite: AcceptInvite,
  reset: AcceptReset,
  announcements: AnnouncementsPage,
  feed: FeedPage,
  members: MembersPage,
  account: Account,
};

export function AccountApp({ kind }: { kind: AccountPage }) {
  const Content = pages[kind];
  const wide = kind === "announcements" || kind === "feed";
  return (
    <Layout>
      <div className={wide ? "account account-wide" : "account"}>
        <h1>{head({ kind }).title.split(":")[0]}</h1>
        <noscript>
          <p>This page needs JavaScript. Turn it on and reload.</p>
        </noscript>
        <Content />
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

function Navigation({ current, showMembers }: { current: AccountPage; showMembers: boolean }) {
  const { run, busy, error } = useAction();
  const signOut = () =>
    run(async () => {
      await api.logout.mutate();
      go("/login/");
    });
  return (
    <>
      <nav className="actions" aria-label="Account">
        <a
          className="button"
          href={href("/announcements/")}
          aria-current={current === "announcements" ? "page" : undefined}
        >
          Announcements
        </a>
        <a
          className="button"
          href={href("/feed/")}
          aria-current={current === "feed" ? "page" : undefined}
        >
          RSS feed
        </a>
        {showMembers && (
          <a
            className="button"
            href={href("/members/")}
            aria-current={current === "members" ? "page" : undefined}
          >
            Members
          </a>
        )}
        <a
          className="button"
          href={href("/account/")}
          aria-current={current === "account" ? "page" : undefined}
        >
          Your account
        </a>
        <button className="button" aria-disabled={busy} onClick={() => void signOut()}>
          Sign out
        </button>
      </nav>
      <Notice error={error} />
    </>
  );
}

function AnnouncementsPage() {
  const [includeArchived, setIncludeArchived] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("archived") === "1"
  );
  const [data, setData] = useState<{ me: Member; items: Announcement[] }>();
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    try {
      const me = await api.me.query();
      if (me === null) {
        go("/login/");
        return;
      }
      const canWrite = can(me, "write", { type: "announcements" });
      const items = await api.announcements.query({
        includeArchived: canWrite && includeArchived,
      });
      setData({ me, items });
      setError(undefined);
    } catch (e) {
      if (signedOut(e)) go("/login/");
      else setError(message(e));
    }
  }, [includeArchived]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (!data) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Navigation
        current="announcements"
        showMembers={can(data.me, "read", { type: "profiles" })}
      />
      <Notice error={error} />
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

function initialFeedParams(): { page: number; query: string } {
  if (typeof window === "undefined") return { page: 1, query: "" };
  const params = new URLSearchParams(window.location.search);
  const rawPage = params.get("page") ?? "";
  const page = /^\d{1,9}$/.test(rawPage) ? Math.max(1, Number.parseInt(rawPage, 10)) : 1;
  return { page, query: (params.get("q") ?? "").trim() };
}

function FeedPage() {
  const [params, setParams] = useState(initialFeedParams);
  const [state, setState] = useState<{ me: Member; data: FeedPageData }>();
  const [error, setError] = useState<string>();

  const syncUrl = (next: { page: number; query: string }) => {
    const search = new URLSearchParams();
    if (next.query.length > 0) search.set("q", next.query);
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
        setError("Your account can't see the RSS feed.");
        return;
      }
      const data = await api.feedEntries.query({ page: params.page, query: params.query });
      setState({ me, data });
      setError(undefined);
    } catch (e) {
      if (signedOut(e)) go("/login/");
      else setError(message(e));
    }
  }, [params.page, params.query]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (!state) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Navigation current="feed" showMembers={can(state.me, "read", { type: "profiles" })} />
      <Notice error={error} />
      <Feed
        me={state.me}
        data={state.data}
        onQueryChange={(query) => {
          const next = { page: 1, query };
          syncUrl(next);
          setParams(next);
        }}
        onPageChange={(page) => {
          const next = { page, query: params.query };
          syncUrl(next);
          setParams(next);
        }}
        reload={reload}
      />
    </>
  );
}

function MembersPage() {
  const { data, error, reload } = useLoaded(async () => {
    const me = await api.me.query();
    if (me === null) return null;
    const allowed = can(me, "read", { type: "profiles" });
    return { me, members: allowed ? await api.members.query() : null };
  });
  if (!data) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Navigation current="members" showMembers={data.members !== null} />
      <Notice error={error} />
      {data.members === null ? (
        <p>Your account can&apos;t see the member list.</p>
      ) : (
        <Members me={data.me} members={data.members} reload={reload} />
      )}
    </>
  );
}

function Account() {
  const { data: me, error, reload } = useLoaded(() => api.me.query());
  if (!me) return error === undefined ? <p>Loading…</p> : <Notice error={error} />;
  return (
    <>
      <Navigation current="account" showMembers={can(me, "read", { type: "profiles" })} />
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
