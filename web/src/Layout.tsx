import { useEffect, useRef, useState, type ReactNode } from "react";
import { href } from "./page";

export type TopAction = { label: string; to: string; current?: boolean };
export type AccountMenuProps = {
  current?: boolean;
  onSignOut: () => Promise<void> | void;
  defaultOpen?: boolean;
};

function AccountIcon() {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx={12} cy={8} r={4} />
      <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
    </svg>
  );
}

export function AccountMenu({ current = false, onSignOut, defaultOpen = false }: AccountMenuProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleSignOut = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSignOut();
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign out. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="account-menu" ref={containerRef}>
      <button
        ref={buttonRef}
        type="button"
        className="button button-icon"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-current={current ? "page" : undefined}
        title="Account"
        onClick={() => {
          setError(undefined);
          setOpen((prev) => !prev);
        }}
      >
        <AccountIcon />
      </button>
      {open && (
        <div className="account-dropdown" role="menu">
          <a
            role="menuitem"
            className="account-dropdown-item"
            href={href("/account/")}
            aria-current={current ? "page" : undefined}
            onClick={() => setOpen(false)}
          >
            Account
          </a>
          <button
            type="button"
            role="menuitem"
            className="account-dropdown-item"
            aria-disabled={busy}
            onClick={() => void handleSignOut()}
          >
            {busy ? "Signing out…" : "Sign out"}
          </button>
          {error !== undefined && (
            <p className="error account-dropdown-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function Layout({
  children,
  topActions,
  accountMenu,
}: {
  children: ReactNode;
  topActions?: TopAction[];
  accountMenu?: AccountMenuProps;
}) {
  const showNav = (topActions !== undefined && topActions.length > 0) || accountMenu !== undefined;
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
          {showNav && (
            <nav className="topbar-actions" aria-label="Site">
              {topActions?.map((action) => (
                <a
                  key={action.to}
                  className="button"
                  href={href(action.to)}
                  aria-current={action.current ? "page" : undefined}
                >
                  {action.label}
                </a>
              ))}
              {accountMenu && <AccountMenu {...accountMenu} />}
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
