import { useEffect, useState } from "react";
import { Home } from "./Home";
import { Layout, type TopAction } from "./Layout";
import type { Page } from "./page";
import { fetchSession, signedInTopActions, signOutSession, type SessionUser } from "./session";

export function homeTopActions(user: SessionUser | null): TopAction[] {
  if (!user) return [{ label: "Sign in", to: "/login/" }];
  return signedInTopActions(user, "home");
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
    <Layout
      topActions={homeTopActions(user)}
      accountMenu={
        user
          ? {
              onSignOut: async () => {
                await signOutSession();
                setUser(null);
              },
            }
          : undefined
      }
    >
      <Home />
    </Layout>
  );
}
