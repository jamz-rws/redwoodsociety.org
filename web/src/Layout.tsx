import type { ReactNode } from "react";
import { href } from "./page";

export type TopAction = { label: string; to: string };

export function Layout({ children, topAction }: { children: ReactNode; topAction?: TopAction }) {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="wordmark" href={href("/")}>
            <img src={href("/redwoodsociety.jpg")} alt="" width={42} height={28} />
            <span>The Redwood Society</span>
          </a>
          {topAction && (
            <nav aria-label="Site">
              <a className="button" href={href(topAction.to)}>
                {topAction.label}
              </a>
            </nav>
          )}
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="colophon">
        <p>The Redwood Society · California</p>
      </footer>
    </>
  );
}
