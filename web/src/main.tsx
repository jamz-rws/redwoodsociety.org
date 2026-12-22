import type { ReactNode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";
import { href, isAccountPage, pageForPath, type Page } from "./page";
import "./styles.css";

declare global {
  interface Window {
    /** Set by the prerender. Absent in `make dev`, which reads the URL. */
    __PAGE__?: Page;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

const show = (app: ReactNode) => {
  if (window.__PAGE__) hydrateRoot(root, app);
  else createRoot(root).render(app);
};

const page = window.__PAGE__ ?? pageForPath(window.location.pathname);
const { kind } = page;
if (kind === "not-found") {
  window.location.replace(href("/"));
} else if (isAccountPage(kind)) {
  // Loaded only here, so the home page doesn't carry it.
  void import("./account/AccountApp").then(({ AccountApp }) => show(<AccountApp kind={kind} />));
} else {
  show(<App page={page} />);
}
