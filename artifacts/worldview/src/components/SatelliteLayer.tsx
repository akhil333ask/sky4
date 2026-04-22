import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import * as satellite from "satellite.js";

// ──────────────────────────────────────────────────────────────────────────────
// OSINT classification — maps a satellite's catalog NAME to its operating
// origin and intel class. The first matching rule wins, so order matters
// (LEO swarms must be checked first to suppress noise from huge constellations).
// All matched mil/intel assets render in the standard tactical red/orange,
// except LEO swarms which are intentionally dimmed to reduce visual noise.
// ──────────────────────────────────────────────────────────────────────────────

export type IntelOrigin =
  | "USA" | "RUSSIA" | "CHINA" | "INDIA" | "NORTH KOREA"
  | "UK" | "FRANCE" | "GERMANY" | "ITALY" | "SPAIN"
  | "ISRAEL" | "JAPAN"
  | "UNKNOWN/COALITION";

export interface IntelTags {
  origin: IntelOrigin;
  intelClass: string;
  color: string;     // render color
  opacity: number;   // render opacity (0..1)
  isSwarm: boolean;  // dimmed swarm asset
}

// Standard tactical colors
const C_RED  = "#ff5b2e"; // mil / intel
const C_DIM  = "#ff5b2e"; // swarm — same hue, opacity reduced
const C_NEUT = "#7fb6c4"; // unclassified / coalition (muted teal)

interface ClassifierRule {
  patterns: string[];        // case-insensitive substring matches
  origin: IntelOrigin;
  intelClass: string;
  color?: string;
  opacity?: number;
  isSwarm?: boolean;
}

// Rules are evaluated top-to-bottom; FIRST match wins.
const CLASSIFIER: ClassifierRule[] = [
  // ── SWARM / NOISE REDUCTION (must be first) ────────────────────────────────
  {
    patterns: ["SDA", "PRAETORIAN", "STARLINK"],
    origin: "USA", intelClass: "LEO SWARM",
    color: C_DIM, opacity: 0.5, isSwarm: true,
  },

  // ── RUSSIA ─────────────────────────────────────────────────────────────────
  {
    patterns: ["COSMOS", "KOSMOS", "LOUCH", "PION", "GLONASS", "PARUS",
               "STRELA", "MERIDIAN", "RADUGA", "GORIZONT", "EKSRAN", "BLITS"],
    origin: "RUSSIA", intelClass: "MILITARY/INTEL",
  },

  // ── CHINA ──────────────────────────────────────────────────────────────────
  {
    patterns: ["YAOGAN", "JIANBING", "GAOFEN", "SHIYAN", "BEIDOU",
               "COMPASS", "TIANLIAN", "CHUANGXIN", "QIANXING"],
    origin: "CHINA", intelClass: "RECON/MILITARY",
  },

  // ── UNITED STATES (Heavy Assets) ───────────────────────────────────────────
  {
    patterns: ["USA ", "NROL", "FIA-RADAR", "LACROSSE", "KEYHOLE", "KH-",
               "WGS", "AEHF", "MILSTAR", "GPS", "NAVSTAR", "MUOS",
               "SBIRS", "DSP", "GSSAP", "TRUMPET", "MENTOR"],
    origin: "USA", intelClass: "HEAVY INTEL/COMMS",
  },

  // ── INDIA ──────────────────────────────────────────────────────────────────
  {
    patterns: ["RISAT", "EMISAT", "CARTOSAT", "GSAT-7", "MICROSAT-R"],
    origin: "INDIA", intelClass: "MILITARY/RECON",
  },

  // ── NORTH KOREA ────────────────────────────────────────────────────────────
  {
    patterns: ["MALLIGYONG", "KWANGMYONGSONG"],
    origin: "NORTH KOREA", intelClass: "MILITARY",
  },

  // ── EUROPEAN ALLIES ────────────────────────────────────────────────────────
  { patterns: ["SKYNET"],
    origin: "UK", intelClass: "STRATCOM" },

  { patterns: ["SYRACUSE", "HELIOS", "CSO", "CERES", "PLEIADES"],
    origin: "FRANCE", intelClass: "MIL/RECON" },

  { patterns: ["SAR-LUPE", "SARAH"],
    origin: "GERMANY", intelClass: "RADAR INTEL" },

  { patterns: ["COSMO-SKYMED", "SICRAL"],
    origin: "ITALY", intelClass: "DUAL-USE/MIL" },

  { patterns: ["PAZ", "SPAINSAT"],
    origin: "SPAIN", intelClass: "DUAL-USE/MIL" },

  // ── MIDDLE EAST / ASIA ─────────────────────────────────────────────────────
  { patterns: ["OFEQ", "TECSAR"],
    origin: "ISRAEL", intelClass: "RECON" },

  { patterns: ["IGS "],
    origin: "JAPAN", intelClass: "INFO GATHERING" },
];

function classify(name: string): IntelTags {
  const upper = name.toUpperCase();
  for (const rule of CLASSIFIER) {
    for (const p of rule.patterns) {
      if (upper.includes(p.toUpperCase())) {
        return {
          origin: rule.origin,
          intelClass: rule.intelClass,
          color: rule.color ?? C_RED,
          opacity: rule.opacity ?? 1,
          isSwarm: rule.isSwarm ?? false,
        };
      }
    }
  }
  return {
    origin: "UNKNOWN/COALITION",
    intelClass: "UNCLASSIFIED",
    color: C_NEUT,
    opacity: 0.7,
    isSwarm: false,
  };
}

// ──────────────────────────────────────────────────────────────────────────────

export interface SatRecord {
  noradId: string;
  name: string;
  tags: IntelTags;
  satrec: satellite.SatRec;
}

export interface SatPosition {
  noradId: string;
  name: string;
  origin: IntelOrigin;
  intelClass: string;
  color: string;
  opacity: number;
  isSwarm: boolean;
  lat: number;
  lon: number;
  altKm: number;
  velocityKms: number;
  isGeo: boolean;
}

interface Props {
  base: string;
  map: maplibregl.Map | null;
  mapLoaded: boolean;
  selectedNoradId: string | null;
  onSelect: (sat: SatPosition | null) => void;
  onPositionsUpdated?: (positions: SatPosition[]) => void;
}

// CelesTrak groups for maximum coverage of disguised assets.
// We pull comprehensive lists; classification happens client-side from NAMES.
const GROUP_FETCH: Array<{ group: string; cap: number }> = [
  { group: "military",   cap: 400 },
  { group: "resource",   cap: 200 },
  { group: "radar",      cap: 200 },
  // CelesTrak doesn't expose a "navigation" group; the combined GNSS feed
  // (GPS / GLONASS / BEIDOU / GALILEO) is published under "gnss".
  { group: "gnss",       cap: 200 },
];

function parseTle(text: string, cap: number): SatRecord[] {
  const out: SatRecord[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i + 2 < lines.length; i += 3) {
    if (out.length >= cap) break;
    const name = lines[i];
    const l1 = lines[i + 1];
    const l2 = lines[i + 2];
    if (!l1.startsWith("1 ") || !l2.startsWith("2 ")) continue;
    try {
      const satrec = satellite.twoline2satrec(l1, l2);
      const noradId = l1.substring(2, 7).trim();
      out.push({ noradId, name, tags: classify(name), satrec });
    } catch { /* skip bad TLE */ }
  }
  return out;
}

function propagate(rec: SatRecord, when: Date): SatPosition | null {
  const pv = satellite.propagate(rec.satrec, when);
  if (!pv.position || typeof pv.position === "boolean") return null;
  const gmst = satellite.gstime(when);
  const geo = satellite.eciToGeodetic(pv.position, gmst);
  const lat = satellite.degreesLat(geo.latitude);
  const lon = satellite.degreesLong(geo.longitude);
  const altKm = geo.height;
  let velocityKms = 0;
  if (pv.velocity && typeof pv.velocity !== "boolean") {
    const v = pv.velocity;
    velocityKms = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  }
  // Geostationary heuristic: ~35,786 km altitude, near-equatorial, period ~1436 min
  const meanMotion = rec.satrec.no; // rad/min
  const periodMin = (2 * Math.PI) / meanMotion;
  const isGeo = altKm > 33000 && altKm < 38000 && Math.abs(lat) < 10 && periodMin > 1300;
  return {
    noradId: rec.noradId,
    name: rec.name,
    origin: rec.tags.origin,
    intelClass: rec.tags.intelClass,
    color: rec.tags.color,
    opacity: rec.tags.opacity,
    isSwarm: rec.tags.isSwarm,
    lat,
    lon,
    altKm,
    velocityKms,
    isGeo,
  };
}

function buildGeoJson(positions: SatPosition[], selectedId: string | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: positions.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      properties: {
        noradId: p.noradId,
        name: p.name,
        color: p.color,
        opacity: p.opacity,
        altKm: p.altKm,
        // visual size — slightly bigger for higher orbits so altitude reads,
        // selected satellite gets a boost.
        size: (p.altKm > 30000 ? 1.6 : p.altKm > 5000 ? 1.2 : 0.9) *
              (p.noradId === selectedId ? 1.7 : 1.0),
      },
    })),
  };
}

function buildOrbitGeoJson(rec: SatRecord, when: Date): GeoJSON.Feature | null {
  const stepSec = 30;
  const totalSec = 100 * 60;
  const coords: [number, number][] = [];
  let lastLon: number | null = null;
  for (let t = 0; t <= totalSec; t += stepSec) {
    const dt = new Date(when.getTime() + t * 1000);
    const pos = propagate(rec, dt);
    if (!pos) continue;
    let lon = pos.lon;
    if (lastLon !== null && Math.abs(lon - lastLon) > 180) {
      lon += lon < lastLon ? 360 : -360;
    }
    coords.push([lon, pos.lat]);
    lastLon = lon;
  }
  if (coords.length < 2) return null;
  return {
    type: "Feature",
    geometry: { type: "LineString", coordinates: coords },
    properties: {},
  };
}

// Build a clearly-spacecraft icon: square bus + 4-cell solar wings + antenna.
// SDF mode uses only the alpha channel, so we paint solid white shapes.
function makeSatelliteIcon(): ImageData {
  const size = 36;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#ffffff";

  const cx = size / 2;
  const cy = size / 2;

  ctx.fillRect(cx - 4, cy - 4, 8, 8);
  ctx.fillRect(cx - 1, cy - 8, 2, 4);
  ctx.beginPath(); ctx.arc(cx, cy - 9, 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx, cy + 7, 2.2, 0, Math.PI * 2); ctx.fill();

  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 4, cy); ctx.lineTo(cx - 17, cy);
  ctx.moveTo(cx + 4, cy); ctx.lineTo(cx + 17, cy);
  ctx.stroke();

  ctx.fillRect(cx - 16, cy - 4, 5, 8);
  ctx.fillRect(cx - 10, cy - 4, 5, 8);
  ctx.fillRect(cx + 5,  cy - 4, 5, 8);
  ctx.fillRect(cx + 11, cy - 4, 5, 8);

  return ctx.getImageData(0, 0, size, size);
}

export function SatelliteLayer({
  base,
  map,
  mapLoaded,
  selectedNoradId,
  onSelect,
  onPositionsUpdated,
}: Props) {
  const recordsRef = useRef<SatRecord[]>([]);
  const positionsRef = useRef<SatPosition[]>([]);
  const selectedIdRef = useRef<string | null>(selectedNoradId);
  selectedIdRef.current = selectedNoradId;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPositionsUpdatedRef = useRef(onPositionsUpdated);
  onPositionsUpdatedRef.current = onPositionsUpdated;

  // ---- Fetch + parse TLE for all groups once ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const all: SatRecord[] = [];
      await Promise.all(
        GROUP_FETCH.map(async ({ group, cap }) => {
          try {
            const r = await fetch(`${base}/api/proxy/satellites/${group}`);
            if (!r.ok) return;
            const txt = await r.text();
            all.push(...parseTle(txt, cap));
          } catch (e) {
            console.warn(`TLE fetch failed: ${group}`, e);
          }
        }),
      );
      if (cancelled) return;
      // Dedupe by NORAD catalog number — a sat may appear in multiple groups.
      const seen = new Set<string>();
      recordsRef.current = all.filter((r) => {
        if (seen.has(r.noradId)) return false;
        seen.add(r.noradId);
        return true;
      });
    })();
    return () => { cancelled = true; };
  }, [base]);

  // ---- Set up MapLibre layers (mount/unmount) ----
  useEffect(() => {
    if (!map || !mapLoaded) return;

    const ensureImage = () => {
      if (!map.hasImage("satellite-icon")) {
        map.addImage("satellite-icon", makeSatelliteIcon(), { sdf: true });
      }
    };
    ensureImage();

    if (!map.getSource("satellites")) {
      map.addSource("satellites", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }
    if (!map.getSource("sat-orbit")) {
      map.addSource("sat-orbit", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }
    if (!map.getSource("sat-nadir")) {
      map.addSource("sat-nadir", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }

    if (!map.getLayer("sat-orbit-glow")) {
      map.addLayer({
        id: "sat-orbit-glow", type: "line", source: "sat-orbit",
        paint: { "line-color": "#ffb38a", "line-width": 4, "line-opacity": 0.25, "line-blur": 4 },
      });
    }
    if (!map.getLayer("sat-orbit-line")) {
      map.addLayer({
        id: "sat-orbit-line", type: "line", source: "sat-orbit",
        paint: { "line-color": "#ffd5b8", "line-width": 1.3, "line-opacity": 0.85 },
      });
    }
    if (!map.getLayer("sat-nadir-line")) {
      map.addLayer({
        id: "sat-nadir-line", type: "circle", source: "sat-nadir",
        paint: {
          "circle-radius": 10, "circle-color": "transparent",
          "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.2, "circle-stroke-opacity": 0.55,
        },
      });
    }
    if (!map.getLayer("sat-nadir-dot")) {
      map.addLayer({
        id: "sat-nadir-dot", type: "circle", source: "sat-nadir",
        paint: { "circle-radius": 3, "circle-color": "#ffffff", "circle-opacity": 0.9 },
      });
    }
    if (!map.getLayer("satellites-layer")) {
      map.addLayer({
        id: "satellites-layer", type: "symbol", source: "satellites",
        layout: {
          "icon-image": "satellite-icon",
          "icon-size": ["get", "size"],
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-anchor": "center",
        },
        paint: {
          "icon-color": ["get", "color"],
          "icon-opacity": ["get", "opacity"],
          "icon-halo-color": ["get", "color"],
          "icon-halo-width": 1.6,
          "icon-halo-blur": 2,
        },
      });
    }
    // Force satellite layers above the aircraft layer.
    ["sat-orbit-glow", "sat-orbit-line", "sat-nadir-line", "sat-nadir-dot", "satellites-layer"].forEach((id) => {
      if (map.getLayer(id)) { try { map.moveLayer(id); } catch { /* noop */ } }
    });

    const onClick = (e: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
      const f = e.features?.[0];
      if (!f) return;
      const id = f.properties?.["noradId"] as string;
      const found = positionsRef.current.find((p) => p.noradId === id);
      if (found) onSelectRef.current(found);
    };
    map.on("click", "satellites-layer", onClick);

    return () => {
      try {
        map.off("click", "satellites-layer", onClick);
        ["satellites-layer", "sat-orbit-line", "sat-orbit-glow", "sat-nadir-line", "sat-nadir-dot"].forEach((id) => {
          if (map.getLayer(id)) map.removeLayer(id);
        });
        ["satellites", "sat-orbit", "sat-nadir"].forEach((s) => {
          if (map.getSource(s)) map.removeSource(s);
        });
      } catch { /* map may be torn down */ }
    };
  }, [map, mapLoaded]);

  // ---- Tick: propagate positions every 2s, recompute orbit on selection ----
  useEffect(() => {
    if (!map || !mapLoaded) return;
    let stopped = false;

    const tick = () => {
      if (stopped) return;
      const now = new Date();
      const positions: SatPosition[] = [];
      for (const rec of recordsRef.current) {
        const p = propagate(rec, now);
        if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) positions.push(p);
      }
      positionsRef.current = positions;
      onPositionsUpdatedRef.current?.(positions);

      const src = map.getSource("satellites") as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(buildGeoJson(positions, selectedIdRef.current));

      const selected = selectedIdRef.current
        ? positions.find((p) => p.noradId === selectedIdRef.current)
        : null;
      const orbitSrc = map.getSource("sat-orbit") as maplibregl.GeoJSONSource | undefined;
      const nadirSrc = map.getSource("sat-nadir") as maplibregl.GeoJSONSource | undefined;
      if (selected) {
        const rec = recordsRef.current.find((r) => r.noradId === selected.noradId);
        if (orbitSrc) {
          if (!selected.isGeo && rec) {
            const orbit = buildOrbitGeoJson(rec, now);
            orbitSrc.setData(orbit
              ? { type: "FeatureCollection", features: [orbit] }
              : { type: "FeatureCollection", features: [] });
          } else {
            orbitSrc.setData({ type: "FeatureCollection", features: [] });
          }
        }
        if (nadirSrc) {
          nadirSrc.setData({
            type: "FeatureCollection",
            features: [
              { type: "Feature", geometry: { type: "Point", coordinates: [selected.lon, selected.lat] }, properties: {} },
            ],
          });
        }
      } else {
        orbitSrc?.setData({ type: "FeatureCollection", features: [] });
        nadirSrc?.setData({ type: "FeatureCollection", features: [] });
      }
    };

    tick();
    const interval = setInterval(tick, 2000);
    return () => { stopped = true; clearInterval(interval); };
  }, [map, mapLoaded, selectedNoradId]);

  return null;
}
