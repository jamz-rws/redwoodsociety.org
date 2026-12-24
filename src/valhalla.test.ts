import polyline from "@mapbox/polyline";
import { describe, expect, it, vi } from "vitest";
import {
  createValhallaClient,
  decodeValhallaShape,
  estimateDriveMinutes,
  haversineKm,
  midpointAlongCoords,
  roundCoord,
} from "./valhalla";

describe("geometry helpers", () => {
  it("rounds coordinates to 2 decimal places", () => {
    expect(roundCoord(37.774929)).toBe(37.77);
    expect(roundCoord(-122.419416)).toBe(-122.42);
  });

  it("computes approximate distance and fallback drive time between SF and Sacramento", () => {
    const sf = { lat: 37.77, lon: -122.42 };
    const sac = { lat: 38.58, lon: -121.49 };
    const km = haversineKm(sf, sac);
    expect(km).toBeGreaterThan(110);
    expect(km).toBeLessThan(135);
    const mins = estimateDriveMinutes(sf, sac);
    expect(mins).toBeGreaterThan(100);
    expect(mins).toBeLessThan(140);
  });

  it("decodes Valhalla precision-6 polylines as [lon, lat]", () => {
    const shape = polyline.encode(
      [
        [37.7749, -122.4194],
        [38.5816, -121.4944],
      ],
      6
    );
    const coords = decodeValhallaShape(shape);
    expect(coords).toHaveLength(2);
    expect(coords[0]?.[0]).toBeCloseTo(-122.4194, 5);
    expect(coords[0]?.[1]).toBeCloseTo(37.7749, 5);
    expect(coords[1]?.[0]).toBeCloseTo(-121.4944, 5);
    expect(coords[1]?.[1]).toBeCloseTo(38.5816, 5);
    expect(decodeValhallaShape("")).toEqual([]);
  });

  it("picks the midpoint along a route polyline", () => {
    const mid = midpointAlongCoords([
      [-122.42, 37.77],
      [-122.04, 38.25],
      [-121.49, 38.58],
    ]);
    expect(mid).not.toBeNull();
    expect(mid!.lat).toBeGreaterThan(38.1);
    expect(mid!.lat).toBeLessThan(38.35);
    expect(mid!.lon).toBeGreaterThan(-122.15);
    expect(mid!.lon).toBeLessThan(-121.9);
  });
});

describe("createValhallaClient", () => {
  it("returns null when base URL is unset", () => {
    expect(createValhallaClient(undefined)).toBeNull();
    expect(createValhallaClient("   ")).toBeNull();
  });

  it("parses route, matrix, and isochrone responses", async () => {
    const shape = polyline.encode(
      [
        [37.77, -122.42],
        [38.58, -121.49],
      ],
      6
    );
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/route")) {
        return new Response(
          JSON.stringify({ trip: { summary: { time: 2400, length: 58.2 }, legs: [{ shape }] } }),
          { status: 200 }
        );
      }
      if (target.endsWith("/sources_to_targets")) {
        return new Response(
          JSON.stringify({
            sources_to_targets: [
              [{ time: 1800 }, { time: null }],
              [{ time: 2100 }, { time: 900 }],
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ features: [{ geometry: { type: "Polygon", coordinates: [] } }] }),
        { status: 200 }
      );
    });

    const client = createValhallaClient("http://127.0.0.1:8002/", fetcher)!;
    const route = await client.route({ lat: 37.77, lon: -122.42 }, { lat: 38.58, lon: -121.49 });
    expect(route).toEqual({ durationMinutes: 40, distanceKm: 58.2, shape });

    const matrix = await client.matrix(
      [
        { lat: 37.77, lon: -122.42 },
        { lat: 38.58, lon: -121.49 },
      ],
      [
        { lat: 38.25, lon: -122.04 },
        { lat: 38.55, lon: -121.74 },
      ]
    );
    expect(matrix).toEqual([
      [30, null],
      [35, 15],
    ]);

    const iso = await client.isochrone({ lat: 37.77, lon: -122.42 }, 45);
    expect(iso).toEqual({ type: "Polygon", coordinates: [] });
  });

  it("returns null on HTTP or network failure", async () => {
    const httpErr = vi.fn(async () => new Response("boom", { status: 503 }));
    const clientA = createValhallaClient("http://127.0.0.1:8002", httpErr)!;
    expect(
      await clientA.route({ lat: 37.77, lon: -122.42 }, { lat: 38.58, lon: -121.49 })
    ).toBeNull();

    const netErr = vi.fn(async () => {
      throw new Error("connection refused");
    });
    const clientB = createValhallaClient("http://127.0.0.1:8002", netErr)!;
    expect(
      await clientB.matrix([{ lat: 37.77, lon: -122.42 }], [{ lat: 38.58, lon: -121.49 }])
    ).toBeNull();
  });
});
