import { useEffect, useState } from "react";
import { can } from "../../src/access";
import { Home } from "./Home";
import { Layout, type TopAction } from "./Layout";
import type { Page } from "./page";
import { fetchSession, type SessionUser } from "./session";

export function homeTopActions(user: SessionUser | null): TopAction[] {
  if (!user) return [{ label: "Sign in", to: "/login/" }];
  const actions: TopAction[] = [{ label: "Announcements", to: "/announcements/" }];
  if (can(user, "read", { type: "feed" })) {
    actions.push({ label: "Feed", to: "/feed/" });
  }
  if (can(user, "read", { type: "profiles" })) {
    actions.push({ label: "Members", to: "/members/" });
  }
  return actions;
}

export function App({ page }: { page: Page }) {
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    let active = true;
    void fetchSession().then((session) => {
      if (active && session) setUser(session);
    });
    return () => {
      active = false;
    };
  }, []);

  if (page.kind !== "home") return null;
  return (
    <Layout topActions={homeTopActions(user)}>
      <Home />
    </Layout>
  );
}
