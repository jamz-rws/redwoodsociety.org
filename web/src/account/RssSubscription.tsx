import { useState } from "react";
import { api, useAction, useLoaded } from "./api";
import { Field, Notice } from "./form";

export function RssSubscription({ compact = false }: { compact?: boolean }) {
  const { data, error, reload } = useLoaded(() => api.rssSubscription.query());
  const { busy, error: actionError, done, run } = useAction();
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);

  const rotate = () =>
    run(async () => {
      setCopied(false);
      const next = await api.rotateRssSubscription.mutate();
      setUrl(next.url);
      await reload();
      return "Copy this link now — it is not shown again.";
    });

  const revoke = () => {
    if (
      !window.confirm("Revoke your RSS subscription link? Existing RSS readers will stop updating.")
    ) {
      return;
    }
    void run(async () => {
      setUrl(undefined);
      setCopied(false);
      await api.revokeRssSubscription.mutate();
      await reload();
      return "RSS link revoked.";
    });
  };

  const copy = () => {
    if (!url) return;
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  };

  const body = (
    <>
      <p className="hint">
        Subscribe in any RSS reader. Treat this link like a private key: anyone with it can read the
        feed, though it cannot sign in to the site.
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
              {data.active ? "Regenerate link" : "Create RSS link"}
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
                label="RSS subscription URL"
                name={compact ? "rssUrlInline" : "rssUrl"}
                readOnly
                value={url}
                onFocus={(e) => e.target.select()}
                hint="Paste this URL into your RSS reader."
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
    </>
  );

  if (compact) {
    return (
      <details className="rss-subscribe-inline">
        <summary>Subscribe in an RSS reader</summary>
        {body}
      </details>
    );
  }

  return (
    <section>
      <h2>RSS subscription</h2>
      {body}
    </section>
  );
}
