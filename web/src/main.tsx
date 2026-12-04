import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";
import { href, pageForPath, type Page } from "./page";
import "./styles.css";

declare global {
  interface Window {
    /** Set by the prerender. Absent in `make dev`, which reads the URL. */
    __PAGE__?: Page;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

const page = window.__PAGE__ ?? pageForPath(window.location.pathname);
if (page.kind === "not-found") {
  window.location.replace(href("/"));
} else {
  const app = <App page={page} />;
  if (window.__PAGE__) hydrateRoot(root, app);
  else createRoot(root).render(app);
}
