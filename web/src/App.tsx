import { Home } from "./Home";
import { Layout } from "./Layout";
import type { Page } from "./page";

export function App({ page }: { page: Page }) {
  if (page.kind !== "home") return null;
  return (
    <Layout showSignIn>
      <Home />
    </Layout>
  );
}
