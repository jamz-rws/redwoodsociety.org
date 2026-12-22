import { useEffect, useState } from "react";
import { Home } from "./Home";
import { Layout } from "./Layout";
import type { Page } from "./page";
import { isSignedIn } from "./session";

export function App({ page }: { page: Page }) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let active = true;
    void isSignedIn().then((ok) => {
      if (active && ok) setSignedIn(true);
    });
    return () => {
      active = false;
    };
  }, []);

  if (page.kind !== "home") return null;
  return (
    <Layout
      topAction={
        signedIn
          ? { label: "Announcements", to: "/announcements/" }
          : { label: "Sign in", to: "/login/" }
      }
    >
      <Home />
    </Layout>
  );
}
