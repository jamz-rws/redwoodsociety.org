import type { ReactNode } from "react";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <main id="main">{children}</main>
      <footer className="colophon">
        <p>The Redwood Society · California</p>
      </footer>
    </>
  );
}
