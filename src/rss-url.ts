// Pure URL safety and tracking-parameter stripping helpers shared by server and browser.

export const TRACKING_PARAMETER_PREFIX = "utm_";

export const TRACKING_PARAMETER_NAMES: ReadonlySet<string> = new Set([
  // Share-sheet ids.
  "si",
  "is",
  // Ad click ids.
  "gclid",
  "gclsrc",
  "dclid",
  "wbraid",
  "gbraid",
  "fbclid",
  "igshid",
  "msclkid",
  "twclid",
  "ttclid",
  "li_fat_id",
  "rdt_cid",
  "epik",
  "yclid",
  "_openstat",
  "s_kwcid",
  "irclickid",
  "cjevent",
  // Email recipient tracking ids.
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "hsctatracking",
  "mkt_tok",
  "vero_id",
  "vero_conv",
  "oly_anon_id",
  "oly_enc_id",
  "ck_subscriber_id",
]);

/** Only absolute http:// and https:// URLs are safe to store or render as links. */
export function isSafeHttpUrl(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const { protocol } = new URL(raw);
  return protocol === "http:" || protocol === "https:";
}

function decodeParameterName(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll("+", " "));
  } catch {
    return raw;
  }
}

function isTrackingParameter(segment: string): boolean {
  const separator = segment.indexOf("=");
  const name = decodeParameterName(
    separator === -1 ? segment : segment.slice(0, separator)
  ).toLowerCase();
  return name.startsWith(TRACKING_PARAMETER_PREFIX) || TRACKING_PARAMETER_NAMES.has(name);
}

/**
 * Removes known tracking parameters from `value` while keeping the rest of the
 * URL's raw encoding, functional query parameters, and fragment intact.
 */
export function stripTrackingParams(value: string): string {
  if (!URL.canParse(value)) return value;
  const hashIndex = value.indexOf("#");
  const beforeHash = hashIndex === -1 ? value : value.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf("?");
  if (queryIndex === -1) return value;

  const fragment = hashIndex === -1 ? "" : value.slice(hashIndex);
  const kept = beforeHash
    .slice(queryIndex + 1)
    .split("&")
    .filter((segment) => !isTrackingParameter(segment));
  const query = kept.some((segment) => segment.length > 0) ? `?${kept.join("&")}` : "";
  return beforeHash.slice(0, queryIndex) + query + fragment;
}
