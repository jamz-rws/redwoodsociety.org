// Valhalla routing client and pure coordinate/polyline helpers.
import polyline from "@mapbox/polyline";

export type LatLon = { lat: number; lon: number };
export type GeoJsonLngLat = [number, number];

export type RouteResult = {
  durationMinutes: number;
  distanceKm: number;
  /** Valhalla encoded polyline (precision 6). */
  shape: string;
};

export type RoutingEngine = {
  route(from: LatLon, to: LatLon): Promise<RouteResult | null>;
  matrix(sources: LatLon[], targets: LatLon[]): Promise<(number | null)[][] | null>;
  isochrone(origin: LatLon, contourMinutes: number): Promise<unknown | null>;
};

const EARTH_RADIUS_KM = 6371;
const REQUEST_TIMEOUT_MS = 5_000;
const ROAD_TORTUOSITY = 1.25;
const FALLBACK_SPEED_KMH = 78;

/** Round coordinates to 2 decimal places (~1.1 km) so exact home addresses are never stored. */
export function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rough drive-time estimate used only when Valhalla is unavailable. */
export function estimateDriveMinutes(a: LatLon, b: LatLon): number {
  const km = haversineKm(a, b);
  if (km <= 0.5) return 0;
  return Math.max(5, Math.round(((km * ROAD_TORTUOSITY) / FALLBACK_SPEED_KMH) * 60));
}

export function midpoint(a: LatLon, b: LatLon): LatLon {
  return {
    lat: (a.lat + b.lat) / 2,
    lon: (a.lon + b.lon) / 2,
  };
}

/** Decode a Valhalla precision-6 polyline into GeoJSON / MapLibre `[lon, lat]` pairs. */
export function decodeValhallaShape(shape: string): GeoJsonLngLat[] {
  if (!shape) return [];
  return polyline.decode(shape, 6).map(([lat, lon]): GeoJsonLngLat => [lon, lat]);
}

/** Find the coordinate halfway along a decoded `[lon, lat]` route path. */
export function midpointAlongCoords(coords: GeoJsonLngLat[]): LatLon | null {
  if (coords.length === 0) return null;
  if (coords.length === 1) {
    const [lon, lat] = coords[0]!;
    return { lat, lon };
  }
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lon1, lat1] = coords[i - 1]!;
    const [lon2, lat2] = coords[i]!;
    const len = haversineKm({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 });
    segLengths.push(len);
    total += len;
  }
  if (total === 0) {
    const [lon, lat] = coords[0]!;
    return { lat, lon };
  }
  const half = total / 2;
  let walked = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i]!;
    if (walked + len >= half && len > 0) {
      const t = (half - walked) / len;
      const [lon1, lat1] = coords[i]!;
      const [lon2, lat2] = coords[i + 1]!;
      return {
        lat: lat1 + (lat2 - lat1) * t,
        lon: lon1 + (lon2 - lon1) * t,
      };
    }
    walked += len;
  }
  const [lon, lat] = coords[coords.length - 1]!;
  return { lat, lon };
}

type ValhallaRouteResponse = {
  trip?: {
    summary?: { time?: number; length?: number };
    legs?: { shape?: string }[];
  };
};

type ValhallaMatrixResponse = {
  sources_to_targets?: ({ time?: number | null } | null)[][];
};

type ValhallaIsochroneResponse = {
  features?: { geometry?: unknown }[];
};

async function postJson<T>(
  base: string,
  path: string,
  body: unknown,
  fetcher: typeof fetch
): Promise<T | null> {
  try {
    const res = await fetcher(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function createValhallaClient(
  baseUrl?: string,
  fetcher: typeof fetch = fetch
): RoutingEngine | null {
  const trimmed = baseUrl?.trim().replace(/\/+$/, "") ?? "";
  if (trimmed === "") return null;

  return {
    async route(from, to) {
      const data = await postJson<ValhallaRouteResponse>(
        trimmed,
        "/route",
        {
          locations: [
            { lat: from.lat, lon: from.lon },
            { lat: to.lat, lon: to.lon },
          ],
          costing: "auto",
          units: "kilometers",
        },
        fetcher
      );
      const timeSec = data?.trip?.summary?.time;
      const lengthKm = data?.trip?.summary?.length;
      const shape = data?.trip?.legs?.[0]?.shape;
      if (
        typeof timeSec !== "number" ||
        typeof lengthKm !== "number" ||
        typeof shape !== "string" ||
        !Number.isFinite(timeSec) ||
        !Number.isFinite(lengthKm)
      ) {
        return null;
      }
      return {
        durationMinutes: Math.max(1, Math.round(timeSec / 60)),
        distanceKm: lengthKm,
        shape,
      };
    },

    async matrix(sources, targets) {
      if (sources.length === 0 || targets.length === 0) return [];
      const data = await postJson<ValhallaMatrixResponse>(
        trimmed,
        "/sources_to_targets",
        {
          sources: sources.map((p) => ({ lat: p.lat, lon: p.lon })),
          targets: targets.map((p) => ({ lat: p.lat, lon: p.lon })),
          costing: "auto",
          units: "kilometers",
        },
        fetcher
      );
      const rows = data?.sources_to_targets;
      if (!Array.isArray(rows) || rows.length !== sources.length) return null;
      return rows.map((row) => {
        if (!Array.isArray(row) || row.length !== targets.length) {
          return targets.map(() => null);
        }
        return row.map((cell) => {
          const sec = cell?.time;
          return typeof sec === "number" && Number.isFinite(sec)
            ? Math.max(1, Math.round(sec / 60))
            : null;
        });
      });
    },

    async isochrone(origin, contourMinutes) {
      const data = await postJson<ValhallaIsochroneResponse>(
        trimmed,
        "/isochrone",
        {
          locations: [{ lat: origin.lat, lon: origin.lon }],
          costing: "auto",
          contours: [{ time: contourMinutes }],
          polygons: true,
        },
        fetcher
      );
      return data?.features?.[0]?.geometry ?? null;
    },
  };
}
