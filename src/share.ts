import { randomBytes } from "node:crypto";

export { safeNextPath } from "../web/src/page";

const previewDescription = "Sign in to view this announcement on The Redwood Society.";

const htmlEscapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Generate an unguessable URL-safe code (22 base64url chars) for announcement share links. */
export function newShareCode(): string {
  return randomBytes(16).toString("base64url");
}

/** Escape text for safe interpolation into HTML text nodes and double-quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => htmlEscapes[char] ?? char);
}

/** Render a minimal link-preview page that exposes only the title and redirects to sign-in. */
export function renderSharePreviewHtml({
  origin,
  shareCode,
  title,
}: {
  origin: string;
  shareCode: string;
  title: string;
}): string {
  const escapedTitle = escapeHtml(title);
  const url = escapeHtml(`${origin}/a/${shareCode}`);
  const image = escapeHtml(`${origin}/redwoodsociety.jpg`);
  const loginPath = `/login/?next=${encodeURIComponent(`/a/${shareCode}`)}`;
  const redirectJson = JSON.stringify(loginPath).replace(/</g, "\\u003c");

  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '    <meta name="robots" content="noindex" />',
    `    <title>${escapedTitle}: The Redwood Society</title>`,
    '    <meta property="og:type" content="article" />',
    '    <meta property="og:site_name" content="The Redwood Society" />',
    `    <meta property="og:title" content="${escapedTitle}" />`,
    `    <meta property="og:description" content="${previewDescription}" />`,
    `    <meta property="og:url" content="${url}" />`,
    `    <meta property="og:image" content="${image}" />`,
    '    <meta property="og:image:type" content="image/jpeg" />',
    '    <meta property="og:image:width" content="1800" />',
    '    <meta property="og:image:height" content="1200" />',
    '    <meta property="og:image:alt" content="The Redwood Society" />',
    '    <meta name="twitter:card" content="summary_large_image" />',
    `    <meta name="twitter:title" content="${escapedTitle}" />`,
    `    <meta name="twitter:description" content="${previewDescription}" />`,
    `    <meta name="twitter:image" content="${image}" />`,
    "  </head>",
    "  <body>",
    `    <h1>${escapedTitle}</h1>`,
    "    <p>Sign in to view this announcement.</p>",
    `    <p><a href="${escapeHtml(loginPath)}">Sign in to view</a></p>`,
    `    <script>window.location.replace(${redirectJson});</script>`,
    "  </body>",
    "</html>",
    "",
  ].join("\n");
}

/** Render a generic 404 page for missing or unavailable share links. */
export function renderShareNotFoundHtml(): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="utf-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '    <meta name="robots" content="noindex" />',
    "    <title>Not found: The Redwood Society</title>",
    "  </head>",
    "  <body>",
    "    <h1>Not found</h1>",
    "    <p>That announcement link is not available.</p>",
    '    <p><a href="/">Return to The Redwood Society</a></p>',
    "  </body>",
    "</html>",
    "",
  ].join("\n");
}
