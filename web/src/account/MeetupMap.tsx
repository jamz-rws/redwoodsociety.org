import { layers, namedFlavor } from "@protomaps/basemaps";
import * as maplibregl from "maplibre-gl";
import type { LayerSpecification, MapMouseEvent, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { Protocol } from "pmtiles";
import { useEffect, useRef, useState } from "react";
import { href } from "../page";
import { norcalTowns } from "./norcalTowns";

type NearbyPin = {
  id: number;
  name: string;
  city: string;
  category: string;
  lat: number;
  lon: number;
  distanceMiles: number;
};

export type MapPickedPlace = {
  name: string;
  category: string;
  lat: number;
  lon: number;
};

export type MeetupMapProps =
  | {
      mode: "picker";
      lat: number;
      lon: number;
      onPick: (lat: number, lon: number) => void;
      nearbyPlaces?: NearbyPin[];
      selectedPlace?: {
        id: number | null;
        name: string;
        category: string;
        lat: number;
        lon: number;
      } | null;
      onSelectPlace?: (id: number) => void;
      onPickMapPlace?: (place: MapPickedPlace) => void;
    }
  | {
      mode: "match";
      midpointLat: number;
      midpointLon: number;
      rangeMiles: number;
      selectedPlace: {
        id: number | null;
        name: string;
        category: string;
        lat: number;
        lon: number;
      } | null;
      suggestedPlaces?: {
        id: number;
        name: string;
        category: string;
        lat: number;
        lon: number;
        label: string;
      }[];
      myRouteCoords: [number, number][];
      nearbyPlaces: NearbyPin[];
      onSelectPlace: (id: number) => void;
      onPickMapPlace?: (place: MapPickedPlace) => void;
    };

let pmtilesRegistered = false;
function ensurePmtilesProtocol() {
  if (pmtilesRegistered) return;
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);
  pmtilesRegistered = true;
}

let workerConfigured = false;
function ensureWorkerUrl() {
  if (workerConfigured || typeof window === "undefined") return;
  maplibregl.setWorkerUrl(workerUrl);
  workerConfigured = true;
}

const CA_LAND: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-124.21, 42.0],
            [-120.0, 42.0],
            [-120.0, 39.0],
            [-114.63, 35.0],
            [-114.13, 34.25],
            [-114.72, 32.72],
            [-117.12, 32.53],
            [-117.5, 33.4],
            [-118.4, 33.85],
            [-119.3, 34.25],
            [-120.6, 34.5],
            [-120.85, 35.2],
            [-121.5, 35.9],
            [-121.95, 36.6],
            [-122.05, 36.96],
            [-122.4, 37.25],
            [-122.52, 37.78],
            [-122.48, 37.83],
            [-122.57, 37.85],
            [-123.02, 38.0],
            [-123.08, 38.35],
            [-123.75, 38.95],
            [-123.82, 39.5],
            [-124.35, 40.4],
            [-124.16, 40.82],
            [-124.18, 41.75],
            [-124.21, 42.0],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: { water: true },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-122.48, 37.83],
            [-122.42, 37.95],
            [-122.47, 38.12],
            [-122.28, 38.14],
            [-122.13, 38.06],
            [-122.05, 38.04],
            [-122.17, 37.98],
            [-122.26, 37.98],
            [-122.36, 37.91],
            [-122.32, 37.78],
            [-122.2, 37.67],
            [-122.12, 37.54],
            [-122.03, 37.45],
            [-122.16, 37.48],
            [-122.25, 37.57],
            [-122.38, 37.7],
            [-122.4, 37.8],
            [-122.48, 37.83],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: { water: true },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-120.16, 39.24],
            [-119.93, 39.23],
            [-119.94, 38.94],
            [-120.11, 38.94],
            [-120.16, 39.1],
            [-120.16, 39.24],
          ],
        ],
      },
    },
  ],
};

const CA_HIGHWAYS: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    // I-80 SF -> Sacramento -> Truckee
    {
      type: "Feature",
      properties: { name: "I-80" },
      geometry: {
        type: "LineString",
        coordinates: [
          [-122.42, 37.77],
          [-122.27, 37.83],
          [-122.25, 38.06],
          [-122.04, 38.25],
          [-121.99, 38.36],
          [-121.74, 38.54],
          [-121.49, 38.58],
          [-121.29, 38.75],
          [-121.08, 38.9],
          [-120.18, 39.33],
        ],
      },
    },
    // US-101 San Jose -> SF -> Santa Rosa -> Eureka
    {
      type: "Feature",
      properties: { name: "US-101" },
      geometry: {
        type: "LineString",
        coordinates: [
          [-121.57, 37.01],
          [-121.89, 37.34],
          [-122.24, 37.49],
          [-122.42, 37.77],
          [-122.53, 37.97],
          [-122.64, 38.23],
          [-122.71, 38.44],
          [-122.87, 38.61],
          [-123.21, 39.15],
          [-124.16, 40.8],
        ],
      },
    },
    // I-5 Gilroy-ish east / Stockton / Sacramento / Redding
    {
      type: "Feature",
      properties: { name: "I-5" },
      geometry: {
        type: "LineString",
        coordinates: [
          [-121.29, 37.96],
          [-121.49, 38.58],
          [-121.77, 38.68],
          [-122.19, 39.52],
          [-122.39, 40.59],
          [-122.38, 41.31],
        ],
      },
    },
    // I-580 / I-680 East Bay corridor
    {
      type: "Feature",
      properties: { name: "I-680" },
      geometry: {
        type: "LineString",
        coordinates: [
          [-122.16, 38.05],
          [-122.07, 37.91],
          [-121.87, 37.66],
          [-121.99, 37.55],
          [-121.89, 37.34],
        ],
      },
    },
    {
      type: "Feature",
      properties: { name: "US-50" },
      geometry: {
        type: "LineString",
        coordinates: [
          [-121.49, 38.58],
          [-121.18, 38.68],
          [-120.8, 38.73],
          [-119.98, 38.94],
        ],
      },
    },
  ],
};

function circlePolygon(lat: number, lon: number, radiusKm = 1.2): GeoJSON.FeatureCollection {
  const steps = 32;
  const latDeg = radiusKm / 111.32;
  const lonDeg = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([lon + Math.cos(angle) * lonDeg, lat + Math.sin(angle) * latDeg]);
  }
  return {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } },
    ],
  };
}

function emptyFeatureCollection(): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function fallbackStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      land: { type: "geojson", data: CA_LAND },
      highways: { type: "geojson", data: CA_HIGHWAYS },
    },
    layers: [
      { id: "ocean", type: "background", paint: { "background-color": "#d9e4e8" } },
      {
        id: "ca-land",
        type: "fill",
        source: "land",
        filter: ["!", ["boolean", ["get", "water"], false]],
        paint: { "fill-color": "#f6ece1", "fill-outline-color": "#cbb6a6" },
      },
      {
        id: "ca-water",
        type: "fill",
        source: "land",
        filter: ["boolean", ["get", "water"], false],
        paint: { "fill-color": "#c9dbe3" },
      },
      {
        id: "ca-highways",
        type: "line",
        source: "highways",
        paint: { "line-color": "#c7a38e", "line-width": 2.2 },
      },
    ],
  };
}

function pmtilesStyle(origin: string): StyleSpecification {
  const archive = `pmtiles://${origin}${href("/maps/norcal.pmtiles")}`;
  return {
    version: 8,
    glyphs: `${origin}${href("/maps/fonts/{fontstack}/{range}.pbf")}`,
    sprite: `${origin}${href("/maps/sprites/v4/light")}`,
    sources: {
      protomaps: {
        type: "vector",
        url: archive,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
    layers: layers("protomaps", namedFlavor("light"), {
      lang: "en",
    }).map((layer) => {
      if (layer.id !== "pois" || layer.type !== "symbol") return layer;
      const filter = Array.isArray(layer.filter)
        ? layer.filter.map((clause) =>
            Array.isArray(clause) && clause[0] === ">="
              ? [">=", ["zoom"], ["-", ["coalesce", ["get", "min_zoom"], 15], 2]]
              : clause
          )
        : layer.filter;
      return {
        ...layer,
        filter,
        layout: {
          ...layer.layout,
          "text-size": ["interpolate", ["linear"], ["zoom"], 13, 11, 17, 14],
        },
      };
    }) as unknown as LayerSpecification[],
  };
}

function addOverlayLayers(map: maplibregl.Map) {
  if (!map.getSource("privacy-zone")) {
    map.addSource("privacy-zone", { type: "geojson", data: emptyFeatureCollection() });
    map.addLayer({
      id: "privacy-zone-fill",
      type: "fill",
      source: "privacy-zone",
      paint: { "fill-color": "#c62742", "fill-opacity": 0.14 },
    });
    map.addLayer({
      id: "privacy-zone-outline",
      type: "line",
      source: "privacy-zone",
      paint: { "line-color": "#c62742", "line-width": 1.5, "line-opacity": 0.6 },
    });
  }
  if (!map.getSource("range-circle")) {
    map.addSource("range-circle", { type: "geojson", data: emptyFeatureCollection() });
    map.addLayer({
      id: "range-circle-fill",
      type: "fill",
      source: "range-circle",
      paint: { "fill-color": "#c62742", "fill-opacity": 0.06 },
    });
    map.addLayer({
      id: "range-circle-outline",
      type: "line",
      source: "range-circle",
      paint: {
        "line-color": "#8e1b30",
        "line-width": 2,
        "line-opacity": 0.55,
        "line-dasharray": [4, 3],
      },
    });
  }
  if (!map.getSource("my-route")) {
    map.addSource("my-route", { type: "geojson", data: emptyFeatureCollection() });
    map.addLayer({
      id: "my-route-line",
      type: "line",
      source: "my-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#c62742", "line-width": 4, "line-opacity": 0.85 },
    });
  }
}

export default function MeetupMap(props: MeetupMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const lastCameraKeyRef = useRef("");
  const pickHandlerRef = useRef<((lat: number, lon: number) => void) | undefined>(
    props.mode === "picker" ? props.onPick : undefined
  );
  const selectHandlerRef = useRef<((id: number) => void) | undefined>(props.onSelectPlace);
  const pickMapPlaceHandlerRef = useRef<((place: MapPickedPlace) => void) | undefined>(
    props.onPickMapPlace
  );
  const [mapReady, setMapReady] = useState(false);
  const [tileMode, setTileMode] = useState<"checking" | "pmtiles" | "fallback">("checking");

  pickHandlerRef.current = props.mode === "picker" ? props.onPick : undefined;
  selectHandlerRef.current = props.onSelectPlace;
  pickMapPlaceHandlerRef.current = props.onPickMapPlace;

  useEffect(() => {
    let active = true;
    const probeUrl = href("/maps/norcal.pmtiles");
    fetch(probeUrl, { method: "GET", headers: { Range: "bytes=0-6" } })
      .then(async (res) => {
        if (!active) return;
        const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
        if (!res.ok || contentType.includes("text/html")) {
          setTileMode("fallback");
          return;
        }
        const magic = (await res.text()).slice(0, 7);
        setTileMode(magic === "PMTiles" ? "pmtiles" : "fallback");
      })
      .catch(() => {
        if (!active) return;
        setTileMode("fallback");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (tileMode === "checking" || !containerRef.current) return;
    ensureWorkerUrl();
    if (tileMode === "pmtiles") ensurePmtilesProtocol();

    const style = tileMode === "pmtiles" ? pmtilesStyle(window.location.origin) : fallbackStyle();

    const initialLat = props.mode === "picker" ? props.lat : props.midpointLat;
    const initialLon = props.mode === "picker" ? props.lon : props.midpointLon;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style,
      center: [initialLon, initialLat],
      zoom: 11,
      maxBounds: [
        [-126, 32],
        [-113, 43],
      ],
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    map.on("load", () => {
      addOverlayLayers(map);
      if (map.getLayer("pois")) {
        map.on("mouseenter", "pois", () => {
          if (pickMapPlaceHandlerRef.current) map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", "pois", () => {
          map.getCanvas().style.cursor = "";
        });
      }
      setMapReady(true);
    });

    map.on("click", (event: MapMouseEvent) => {
      if (pickMapPlaceHandlerRef.current && map.getLayer("pois")) {
        const hits = map.queryRenderedFeatures(event.point, { layers: ["pois"] });
        const hit = hits[0];
        const rawName = hit?.properties?.name;
        const name = typeof rawName === "string" ? rawName.trim() : "";
        if (hit && name.length > 0) {
          const kind = typeof hit.properties?.kind === "string" ? hit.properties.kind : "spot";
          const geom = hit.geometry;
          const [lon, lat] =
            geom.type === "Point"
              ? (geom.coordinates as [number, number])
              : [event.lngLat.lng, event.lngLat.lat];
          pickMapPlaceHandlerRef.current({ name, category: kind, lat, lon });
          return;
        }
      }
      if (pickHandlerRef.current) {
        pickHandlerRef.current(event.lngLat.lat, event.lngLat.lng);
      }
    });

    mapRef.current = map;
    return () => {
      setMapReady(false);
      lastCameraKeyRef.current = "";
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [tileMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    const privacySrc = map.getSource("privacy-zone") as maplibregl.GeoJSONSource | undefined;
    const rangeSrc = map.getSource("range-circle") as maplibregl.GeoJSONSource | undefined;
    const routeSrc = map.getSource("my-route") as maplibregl.GeoJSONSource | undefined;

    if (tileMode === "fallback") {
      // Minimal reference labels as DOM markers so the offline fallback needs zero glyph fetches.
      for (const townName of [
        "San Francisco",
        "Oakland",
        "San Jose",
        "Santa Rosa",
        "Sacramento",
        "Napa",
        "Truckee",
        "Chico",
        "Redding",
        "Eureka",
      ]) {
        const town = norcalTowns.find((t) => t.name === townName);
        if (!town) continue;
        const el = document.createElement("span");
        el.textContent = town.name;
        el.style.cssText =
          "font: 600 11px system-ui,sans-serif; color: #5c332c; text-shadow: 0 0 3px #fff; pointer-events: none;";
        const label = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([town.lon, town.lat])
          .addTo(map);
        markersRef.current.push(label);
      }
    }

    if (props.mode === "picker") {
      privacySrc?.setData(circlePolygon(props.lat, props.lon, 1.5));
      rangeSrc?.setData(emptyFeatureCollection());
      routeSrc?.setData(emptyFeatureCollection());

      const selected = props.selectedPlace ?? null;
      const shownIds = new Set<number>();
      for (const pin of props.nearbyPlaces ?? []) {
        if (shownIds.has(pin.id)) continue;
        if (
          selected &&
          (pin.id === selected.id ||
            (Math.abs(pin.lat - selected.lat) < 0.0001 &&
              Math.abs(pin.lon - selected.lon) < 0.0001))
        ) {
          continue;
        }
        shownIds.add(pin.id);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = `${pin.name} · ${pin.category} (${pin.distanceMiles} mi)`;
        btn.setAttribute("aria-label", pin.name);
        btn.style.cssText =
          "width:14px;height:14px;border-radius:999px;border:2px solid #fff;background:#5c332c;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.35);padding:0;";
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          selectHandlerRef.current?.(pin.id);
        });
        markersRef.current.push(
          new maplibregl.Marker({ element: btn }).setLngLat([pin.lon, pin.lat]).addTo(map)
        );
      }

      const cameraKey = `picker:${props.lat}:${props.lon}:${selected?.lat ?? ""}:${selected?.lon ?? ""}`;
      const cameraChanged = lastCameraKeyRef.current !== cameraKey;
      lastCameraKeyRef.current = cameraKey;

      if (selected) {
        const areaDot = document.createElement("div");
        areaDot.title = "Your approximate area";
        areaDot.style.cssText =
          "width:12px;height:12px;border-radius:999px;border:2px solid #fff;background:#1d4ed8;box-shadow:0 1px 4px rgba(0,0,0,.35);";
        markersRef.current.push(
          new maplibregl.Marker({ element: areaDot }).setLngLat([props.lon, props.lat]).addTo(map)
        );
        const primary = new maplibregl.Marker({ color: "#c62742" })
          .setLngLat([selected.lon, selected.lat])
          .setPopup(new maplibregl.Popup({ offset: 24 }).setText(selected.name))
          .addTo(map);
        primary.getElement().style.cursor = "pointer";
        markersRef.current.push(primary);
        if (cameraChanged) {
          map.easeTo({
            center: [selected.lon, selected.lat],
            zoom: Math.max(map.getZoom(), 13),
            duration: 350,
          });
        }
        return;
      }

      const marker = new maplibregl.Marker({ color: "#c62742", draggable: true })
        .setLngLat([props.lon, props.lat])
        .addTo(map);
      marker.getElement().style.cursor = "grab";
      marker.on("dragend", () => {
        const pos = marker.getLngLat();
        pickHandlerRef.current?.(pos.lat, pos.lng);
      });
      markersRef.current.push(marker);
      if (cameraChanged) {
        map.easeTo({ center: [props.lon, props.lat], duration: 350 });
      }
      return;
    }

    privacySrc?.setData(emptyFeatureCollection());
    const radiusKm = props.rangeMiles * 1.60934;
    const rangeGeo = circlePolygon(props.midpointLat, props.midpointLon, radiusKm);
    rangeSrc?.setData(rangeGeo);

    const coords = props.myRouteCoords;
    if (coords.length >= 2) {
      routeSrc?.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: coords },
          },
        ],
      });
    } else {
      routeSrc?.setData(emptyFeatureCollection());
    }

    const selected = props.selectedPlace;
    const suggested = props.suggestedPlaces ?? [];
    const matchCameraKey = `match:${props.midpointLat}:${props.midpointLon}:${props.rangeMiles}:${selected?.lat ?? ""}:${selected?.lon ?? ""}:${coords.length}`;
    const matchCameraChanged = lastCameraKeyRef.current !== matchCameraKey;
    lastCameraKeyRef.current = matchCameraKey;

    const shownIds = new Set<number>();
    for (const pin of props.nearbyPlaces) {
      if (shownIds.has(pin.id)) continue;
      if (
        selected &&
        (pin.id === selected.id ||
          (Math.abs(pin.lat - selected.lat) < 0.0001 && Math.abs(pin.lon - selected.lon) < 0.0001))
      ) {
        continue;
      }
      if (
        suggested.some(
          (s) => Math.abs(pin.lat - s.lat) < 0.0001 && Math.abs(pin.lon - s.lon) < 0.0001
        )
      ) {
        continue;
      }
      shownIds.add(pin.id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.title = `${pin.name} · ${pin.category} (${pin.distanceMiles} mi)`;
      btn.setAttribute("aria-label", pin.name);
      btn.style.cssText =
        "width:14px;height:14px;border-radius:999px;border:2px solid #fff;background:#5c332c;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.35);padding:0;";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        selectHandlerRef.current?.(pin.id);
      });
      const marker = new maplibregl.Marker({ element: btn })
        .setLngLat([pin.lon, pin.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    for (const suggestion of suggested) {
      if (
        selected &&
        Math.abs(suggestion.lat - selected.lat) < 0.0001 &&
        Math.abs(suggestion.lon - selected.lon) < 0.0001
      ) {
        continue;
      }
      const el = document.createElement("div");
      el.title = suggestion.label;
      el.setAttribute("aria-label", suggestion.label);
      el.style.cssText =
        "width:18px;height:18px;border-radius:999px;border:2px solid #fff;background:#b45309;cursor:pointer;box-shadow:0 1px 5px rgba(0,0,0,.4);";
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([suggestion.lon, suggestion.lat])
          .setPopup(new maplibregl.Popup({ offset: 18 }).setText(suggestion.label))
          .addTo(map)
      );
    }

    if (selected) {
      const primary = new maplibregl.Marker({ color: "#c62742" })
        .setLngLat([selected.lon, selected.lat])
        .setPopup(new maplibregl.Popup({ offset: 24 }).setText(selected.name))
        .addTo(map);
      primary.getElement().style.cursor = "pointer";
      markersRef.current.push(primary);
      if (matchCameraChanged) {
        if (coords.length >= 2) {
          const bounds = new maplibregl.LngLatBounds(
            [selected.lon, selected.lat],
            [selected.lon, selected.lat]
          );
          for (const c of coords) bounds.extend(c);
          map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 400 });
        } else {
          map.easeTo({ center: [selected.lon, selected.lat], zoom: 14, duration: 400 });
        }
      }
      return;
    }

    // Neutral dot marking the common midpoint before a venue is selected.
    const centerDot = document.createElement("div");
    centerDot.title = "Common meeting point";
    centerDot.style.cssText =
      "width:14px;height:14px;border-radius:999px;border:3px solid #fff;background:#1d4ed8;box-shadow:0 1px 5px rgba(0,0,0,.4);";
    markersRef.current.push(
      new maplibregl.Marker({ element: centerDot })
        .setLngLat([props.midpointLon, props.midpointLat])
        .addTo(map)
    );

    if (matchCameraChanged) {
      const ring = (rangeGeo.features[0]?.geometry as GeoJSON.Polygon | undefined)?.coordinates[0];
      if (ring && ring.length > 0) {
        const bounds = new maplibregl.LngLatBounds(
          ring[0] as [number, number],
          ring[0] as [number, number]
        );
        for (const coord of ring) bounds.extend(coord as [number, number]);
        map.fitBounds(bounds, { padding: 36, maxZoom: 13, duration: 400 });
      }
    }
  }, [mapReady, props, tileMode]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={containerRef} className="meetup-map-canvas" />
      {tileMode === "fallback" && (
        <div className="meetup-map-badge">
          Base map preview — run <code>redwood-sync-maps</code> on the server for street tiles
        </div>
      )}
    </div>
  );
}
