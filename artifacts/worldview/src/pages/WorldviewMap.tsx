import { useEffect, useRef, useState, useCallback } from "react";
import maplibregl from "maplibre-gl";
import { CesiumFollowCam } from "../components/CesiumFollowCam";
import { SatelliteLayer, type SatPosition } from "../components/SatelliteLayer";

interface Aircraft {
  hex: string;
  flight?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | string;
  gs?: number;
  track?: number;
  squawk?: string;
  t?: string;
  desc?: string;
  r?: string;
}

type FilterMode = "civil" | "military";
type AreaMode = "global" | "local";
type ViewMode = "2d" | "3d";

/**
 * Renders the Cesium follow-cam and keeps it mounted across brief gaps in
 * the ADS-B feed (planes routinely drop out of a single poll). It always
 * passes the freshest data when available, but falls back to the last
 * complete snapshot so the cinematic view doesn't snap away mid-flight.
 */
function FollowCamMount({
  trackedHex,
  aircraft,
  modelUrl,
}: {
  trackedHex: string | null;
  aircraft: Aircraft[];
  modelUrl: string;
}) {
  const lastGoodRef = useRef<Aircraft | null>(null);
  if (!trackedHex) {
    lastGoodRef.current = null;
    return null;
  }
  const fresh = aircraft.find((x) => x.hex === trackedHex);
  // Merge: prefer fresh fields, but keep last-known lat/lon/alt/track/gs
  // when the current poll omits them so the camera stays anchored.
  if (fresh) {
    const prev = lastGoodRef.current;
    const merged: Aircraft = { ...(prev ?? {}), ...fresh } as Aircraft;
    if (fresh.lat === undefined && prev?.lat !== undefined) merged.lat = prev.lat;
    if (fresh.lon === undefined && prev?.lon !== undefined) merged.lon = prev.lon;
    if (fresh.alt_baro === undefined && prev?.alt_baro !== undefined) merged.alt_baro = prev.alt_baro;
    if (fresh.track === undefined && prev?.track !== undefined) merged.track = prev.track;
    if (fresh.gs === undefined && prev?.gs !== undefined) merged.gs = prev.gs;
    lastGoodRef.current = merged;
  }
  const tracked = lastGoodRef.current;
  if (!tracked || tracked.lat === undefined || tracked.lon === undefined) {
    return null;
  }
  return <CesiumFollowCam aircraft={tracked} modelUrl={modelUrl} />;
}

const MIL_COLOR = "#ff6b35";
const CIV_COLOR = "#00ffff";
const RADIUS_OPTIONS = [100, 250, 500, 1000, 2500];

function formatAlt(alt: number | string | undefined): string {
  if (alt === undefined || alt === null) return "N/A";
  if (alt === "ground") return "GND";
  const n = Number(alt);
  if (isNaN(n)) return String(alt);
  return `${n.toLocaleString()} ft`;
}

function formatSpeed(gs: number | undefined): string {
  if (gs === undefined || gs === null) return "N/A";
  return `${Math.round(gs)} kts`;
}

function formatCallsign(a: Aircraft): string {
  return a.flight?.trim() || a.hex?.toUpperCase() || "UNKNOWN";
}

function createAircraftSdfImage(size = 32): { width: number; height: number; data: Uint8Array } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const cx = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.moveTo(cx, 1);
  ctx.lineTo(cx + size * 0.26, size - 3);
  ctx.lineTo(cx, size * 0.7);
  ctx.lineTo(cx - size * 0.26, size - 3);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 0.75;
  ctx.fillRect(size * 0.08, size * 0.38, size * 0.84, size * 0.13);
  ctx.globalAlpha = 0.5;
  ctx.fillRect(size * 0.2, size * 0.62, size * 0.6, size * 0.1);
  ctx.globalAlpha = 1;
  const imageData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(imageData.data.buffer) };
}

function AircraftSVG({ isMil, size = 10 }: { isMil: boolean; size?: number }) {
  const color = isMil ? MIL_COLOR : CIV_COLOR;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M12 2 L16 18 L12 15 L8 18 Z" />
      <path d="M6 10 L18 10 L17 13 L12 11 L7 13 Z" fill={color} opacity="0.7" />
    </svg>
  );
}

function StatRow({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "5px 0", borderBottom: "1px solid rgba(0,255,255,0.06)" }}>
      <span style={{ fontSize: "9px", letterSpacing: "0.15em", color: "rgba(0,255,255,0.4)", textTransform: "uppercase" }}>{label}</span>
      <span style={{ fontSize: "11px", fontWeight: 500, letterSpacing: "0.05em", color: accent ? CIV_COLOR : "rgba(0,255,255,0.85)" }}>{value}</span>
    </div>
  );
}

function WebGLFallback() {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "#020408" }}>
      <div style={{ textAlign: "center", maxWidth: 380, padding: 32 }}>
        <div style={{ fontSize: "10px", letterSpacing: "0.3em", color: "rgba(0,255,255,0.4)", textTransform: "uppercase", marginBottom: 12 }}>SYSTEM NOTICE</div>
        <div style={{ fontSize: "14px", letterSpacing: "0.15em", color: "#00ffff", textShadow: "0 0 10px rgba(0,255,255,0.5)", marginBottom: 10 }}>WebGL Required</div>
        <div style={{ fontSize: "10px", letterSpacing: "0.08em", color: "rgba(0,255,255,0.5)", lineHeight: 1.9 }}>
          MapLibre needs hardware GPU acceleration.<br />
          This preview sandbox disables it.<br /><br />
          Deploy the app or open in a standard browser<br />
          to experience the full WORLDVIEW interface.
        </div>
        <div style={{ marginTop: 20, padding: "6px 14px", display: "inline-block", border: "1px solid rgba(0,255,255,0.3)", color: "rgba(0,255,255,0.5)", fontSize: "9px", letterSpacing: "0.2em" }}>
          ADS-B LIVE FEED ACTIVE
        </div>
      </div>
    </div>
  );
}

function Divider() {
  return <div style={{ height: 1, background: "linear-gradient(90deg,transparent,rgba(0,255,255,0.2),transparent)", margin: "0 16px 10px" }} />;
}

function StarField({ visible }: { visible: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = (canvas.width = window.innerWidth);
    const h = (canvas.height = window.innerHeight);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000005";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 800; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const r = Math.random() * 1.2;
      const a = 0.25 + Math.random() * 0.75;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fill();
    }
    for (let i = 0; i < 60; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(180,220,255,${0.4 + Math.random() * 0.5})`;
      ctx.fill();
    }
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        opacity: visible ? 1 : 0,
        transition: "opacity 0.7s ease",
        pointerEvents: "none",
        zIndex: 0,
        background: "#000005",
      }}
    />
  );
}

export default function WorldviewMap() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoaded = useRef(false);
  const pendingUpdate = useRef<GeoJSON.FeatureCollection | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>("2d");
  const [mode, setMode] = useState<FilterMode>("civil");
  const [areaMode, setAreaMode] = useState<AreaMode>("global");
  const [radius, setRadius] = useState(500);
  const [aircraft, setAircraft] = useState<Aircraft[]>([]);
  const [selectedAircraft, setSelectedAircraft] = useState<Aircraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [civCount, setCivCount] = useState(0);
  const [milCount, setMilCount] = useState(0);
  const [webglError, setWebglError] = useState(false);
  const [mapLoadedState, setMapLoadedState] = useState(false);
  const [trackedHex, setTrackedHex] = useState<string | null>(null);
  const [satIntelOn, setSatIntelOn] = useState(false);
  const [selectedSat, setSelectedSat] = useState<SatPosition | null>(null);
  const [visibility, setVisibility] = useState<"both" | "flights" | "satellites">("both");

  const selectedRef = useRef<Aircraft | null>(null);
  selectedRef.current = selectedAircraft;
  const aircraftRef = useRef<Aircraft[]>([]);
  aircraftRef.current = aircraft;
  const modeRef = useRef<FilterMode>("civil");
  modeRef.current = mode;
  const trackedHexRef = useRef<string | null>(null);
  trackedHexRef.current = trackedHex;
  const trackedHeadingRef = useRef<number>(0);
  const trackedBearingRef = useRef<number>(0);
  const trackedPitchRef = useRef<number>(0);
  const preTrackCameraRef = useRef<{ center: [number, number]; zoom: number; pitch: number; bearing: number; projection: "mercator" | "globe" } | null>(null);

  const base = import.meta.env.BASE_URL.replace(/\/$/, "");

  const buildGeoJson = useCallback((data: Aircraft[], selectedHex: string | undefined, isMil: boolean): GeoJSON.FeatureCollection => {
    const color = isMil ? MIL_COLOR : CIV_COLOR;
    const selectedColor = isMil ? "#ff8c42" : "#aaffff";
    return {
      type: "FeatureCollection",
      features: data
        .filter((a) => a.lat !== undefined && a.lon !== undefined)
        .map((a) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [a.lon!, a.lat!] },
          properties: {
            hex: a.hex,
            heading: a.track ?? 0,
            color: a.hex === selectedHex ? selectedColor : color,
            size: a.hex === selectedHex ? 1.3 : 0.75,
            flight: a.flight?.trim() || a.hex,
            alt_baro: a.alt_baro ?? null,
            gs: a.gs ?? null,
            t: a.t || "",
            squawk: a.squawk || "",
            r: a.r || "",
            lat: a.lat,
            lon: a.lon,
          },
        })),
    };
  }, []);

  const pushToMap = useCallback((geojson: GeoJSON.FeatureCollection) => {
    const map = mapRef.current;
    if (!map || !mapLoaded.current) {
      pendingUpdate.current = geojson;
      return;
    }
    const src = map.getSource("aircraft") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(geojson);
  }, []);

  const fetchData = useCallback(async (currentMode: FilterMode, currentAreaMode: AreaMode, currentRadius: number) => {
    setLoading(true);
    setError(null);
    try {
      let url: string;
      if (currentMode === "military") {
        url = `${base}/api/proxy/adsb/mil`;
      } else if (currentAreaMode === "local" && mapRef.current) {
        const center = mapRef.current.getCenter();
        const lat = center.lat.toFixed(4);
        const lon = center.lng.toFixed(4);
        url = `${base}/api/proxy/adsb/area?lat=${lat}&lon=${lon}&radius=${currentRadius}`;
      } else {
        url = `${base}/api/proxy/adsb/global`;
      }

      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const raw: Aircraft[] = json.ac || json.aircraft || [];
      const data = raw.filter((a) => a.lat !== undefined && a.lon !== undefined);

      if (currentMode === "military") {
        setMilCount(data.length);
      } else {
        setCivCount(data.length);
      }

      setAircraft(data);
      setLastUpdate(new Date());

      const isMil = currentMode === "military";
      const selectedHex = selectedRef.current?.hex;
      const geojson = buildGeoJson(data, selectedHex, isMil);
      pushToMap(geojson);

      if (selectedRef.current) {
        const updated = data.find((a) => a.hex === selectedRef.current!.hex);
        if (updated) setSelectedAircraft(updated);
      }
    } catch (e: unknown) {
      if (e instanceof Error && e.name !== "AbortError") {
        setError("FEED INTERRUPTED");
      }
    } finally {
      setLoading(false);
    }
  }, [base, buildGeoJson, pushToMap]);

  useEffect(() => {
    if (!mapContainer.current || webglError) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: mapContainer.current,
        style: {
          version: 8,
          sources: {
            carto: {
              type: "raster",
              tiles: [
                "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
                "https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
                "https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
              ],
              tileSize: 256,
              attribution: "© CARTO © OpenStreetMap contributors",
              maxzoom: 19,
            },
          },
          layers: [{ id: "carto-tiles", type: "raster", source: "carto" }],
          glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
        },
        center: [0, 20],
        zoom: 2.5,
        minZoom: 1,
        maxZoom: 16,
        maxPitch: 85,
        attributionControl: false,
      });

      map.on("error", (e) => {
        const msg = String((e.error as Error)?.message || "");
        if (msg.toLowerCase().includes("webgl") || msg.includes("context") || msg.includes("WebGL")) {
          setWebglError(true);
        }
      });

      map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");
      map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
      map.doubleClickZoom.disable();

      map.on("load", () => {
        const imgData = createAircraftSdfImage(32);
        map.addImage("aircraft-icon", imgData, { sdf: true });

        map.addSource("aircraft", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });

        map.addLayer({
          id: "aircraft-layer",
          type: "symbol",
          source: "aircraft",
          layout: {
            "icon-image": "aircraft-icon",
            "icon-rotate": ["get", "heading"],
            "icon-rotation-alignment": "map",
            "icon-pitch-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "icon-size": ["get", "size"],
          },
          paint: {
            "icon-color": ["get", "color"],
            "icon-opacity": 0.92,
          },
        });

        map.on("click", "aircraft-layer", (e) => {
          const features = e.features;
          if (!features?.length) return;
          const hex = features[0].properties?.hex as string;
          const found = aircraftRef.current.find((a) => a.hex === hex);
          if (found) setSelectedAircraft(found);
        });

        map.on("dblclick", "aircraft-layer", (e) => {
          e.preventDefault();
          const features = e.features;
          if (!features?.length) return;
          const hex = features[0].properties?.hex as string;
          const found = aircraftRef.current.find((a) => a.hex === hex);
          if (found) {
            setSelectedAircraft(found);
            setTrackedHex(hex);
          }
        });

        map.on("mouseenter", "aircraft-layer", () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", "aircraft-layer", () => {
          map.getCanvas().style.cursor = "";
        });

        mapLoaded.current = true;
        setMapLoadedState(true);

        if (pendingUpdate.current) {
          const src = map.getSource("aircraft") as maplibregl.GeoJSONSource | undefined;
          if (src) src.setData(pendingUpdate.current);
          pendingUpdate.current = null;
        }
      });

      mapRef.current = map;
    } catch {
      setWebglError(true);
    }

    return () => {
      mapLoaded.current = false;
      try { map?.remove(); } catch { /* ignore */ }
      mapRef.current = null;
    };
  }, [webglError]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedState) return;

    const apply = () => {
      try {
        if (viewMode === "3d") {
          map.setProjection({ type: "globe" });
          map.setSky({ "atmosphere-blend": 1 });
          if (map.getZoom() > 5) {
            map.flyTo({ zoom: 2.5, duration: 900 });
          }
        } else {
          map.setProjection({ type: "mercator" });
          map.setSky({ "atmosphere-blend": 0 });
        }
      } catch { /* style not ready yet — handled by once('idle') below */ }
    };
    if (map.isStyleLoaded()) apply();
    else map.once("idle", apply);
  }, [viewMode, mapLoadedState]);

  useEffect(() => {
    fetchData(mode, areaMode, radius);
  }, [mode, areaMode, radius, fetchData]);

  useEffect(() => {
    const interval = setInterval(() => fetchData(mode, areaMode, radius), 1000);
    return () => clearInterval(interval);
  }, [mode, areaMode, radius, fetchData]);

  useEffect(() => {
    if (!mapLoadedState) return;
    const isMil = mode === "military";
    const geojson = buildGeoJson(aircraft, selectedAircraft?.hex, isMil);
    pushToMap(geojson);
  }, [selectedAircraft, mapLoadedState, aircraft, mode, buildGeoJson, pushToMap]);

  // Hide the SVG marker for the tracked aircraft (3D model takes over)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedState) return;
    if (!map.getLayer("aircraft-layer")) return;
    if (trackedHex) {
      map.setFilter("aircraft-layer", ["!=", ["get", "hex"], trackedHex]);
    } else {
      map.setFilter("aircraft-layer", null);
    }
  }, [trackedHex, mapLoadedState]);

  // VISIBILITY toggle — flights / satellites / both
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedState) return;
    const showFlights = visibility !== "satellites";
    const showSats = visibility !== "flights";
    const setVis = (id: string, on: boolean) => {
      if (map.getLayer(id)) {
        try { map.setLayoutProperty(id, "visibility", on ? "visible" : "none"); } catch { /* noop */ }
      }
    };
    setVis("aircraft-layer", showFlights);
    ["satellites-layer", "sat-orbit-line", "sat-orbit-glow", "sat-nadir-line", "sat-nadir-dot"].forEach((id) => setVis(id, showSats && satIntelOn));
    if (!showFlights && trackedHex) setTrackedHex(null);
    if (!showSats) setSelectedSat(null);
  }, [visibility, mapLoadedState, satIntelOn, trackedHex]);

  // Smoothly follow the tracked aircraft: pan the map to its latest position on each data refresh
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedState || !trackedHex) return;
    const a = aircraft.find((x) => x.hex === trackedHex);
    if (!a || a.lat === undefined || a.lon === undefined) return;
    trackedHeadingRef.current = a.track ?? trackedHeadingRef.current;
    map.easeTo({
      center: [a.lon, a.lat],
      duration: 2500,
      easing: (t) => t,
    });
  }, [aircraft, trackedHex, mapLoadedState]);

  // Activate / deactivate cinematic tracking
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedState) return;

    if (!trackedHex) {
      const prev = preTrackCameraRef.current;
      if (prev) {
        const restore = () => {
          try { map.setProjection({ type: prev.projection }); } catch { /* ignore */ }
          if (prev.projection === "globe") {
            try { map.setSky({ "atmosphere-blend": 1 }); } catch { /* ignore */ }
          }
          map.easeTo({
            center: prev.center,
            zoom: prev.zoom,
            pitch: prev.pitch,
            bearing: prev.bearing,
            duration: 1000,
          });
        };
        if (map.isStyleLoaded()) restore();
        else map.once("idle", restore);
        preTrackCameraRef.current = null;
      }
      return;
    }

    const a = aircraftRef.current.find((x) => x.hex === trackedHex);
    if (!a || a.lat === undefined || a.lon === undefined) {
      setTrackedHex(null);
      return;
    }

    const c = map.getCenter();
    preTrackCameraRef.current = {
      center: [c.lng, c.lat],
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      projection: viewMode === "3d" ? "globe" : "mercator",
    };

    trackedHeadingRef.current = a.track ?? 0;
    trackedBearingRef.current = 0;
    trackedPitchRef.current = 70;

    map.flyTo({
      center: [a.lon!, a.lat!],
      zoom: 14,
      pitch: 70,
      bearing: 0,
      duration: 1800,
      essential: true,
    });
    const switchProj = () => {
      try {
        map.setProjection({ type: "mercator" });
        map.setSky({ "atmosphere-blend": 0 });
      } catch { /* ignore */ }
    };
    map.once("moveend", switchProj);

    map.dragPan.disable();
    map.dragRotate.disable();
    map.doubleClickZoom.disable();
    map.scrollZoom.disable();
    try { map.boxZoom.disable(); } catch { /* ignore */ }
    try { map.touchZoomRotate.disable(); } catch { /* ignore */ }
    try { map.keyboard.disable(); } catch { /* ignore */ }

    // Custom drag → orbit the map around the plane (and the overlay model rotates with it)
    const canvas = map.getCanvas();
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.style.cursor = "grabbing";
      e.preventDefault();
    };
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const newBearing = map.getBearing() - dx * 0.45;
      const newPitch = Math.max(0, Math.min(85, map.getPitch() - dy * 0.35));
      map.setBearing(newBearing);
      map.setPitch(newPitch);
      trackedBearingRef.current = newBearing;
      trackedPitchRef.current = newPitch;
    };
    const onUp = () => {
      dragging = false;
      canvas.style.cursor = "";
    };
    canvas.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);

    // Keep refs in sync if anything else moves the map (e.g. flyTo arrival)
    const syncCam = () => {
      trackedBearingRef.current = map.getBearing();
      trackedPitchRef.current = map.getPitch();
    };
    map.on("rotate", syncCam);
    map.on("pitch", syncCam);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedAircraft(null);
        setTrackedHex(null);
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      canvas.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      map.off("rotate", syncCam);
      map.off("pitch", syncCam);
      canvas.style.cursor = "";
      try { map.dragPan.enable(); } catch { /* ignore */ }
      try { map.dragRotate.enable(); } catch { /* ignore */ }
      try { map.doubleClickZoom.enable(); } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedHex, mapLoadedState]);

  // Clearing the selection (CLR button) also exits cinematic tracking
  useEffect(() => {
    if (!selectedAircraft && trackedHex) {
      setTrackedHex(null);
    }
  }, [selectedAircraft, trackedHex]);

  const handleSelectAircraft = useCallback((a: Aircraft) => {
    setSelectedAircraft(a);
    if (mapRef.current && a.lat !== undefined && a.lon !== undefined) {
      const currentZoom = mapRef.current.getZoom();
      const targetZoom = viewMode === "3d"
        ? Math.max(currentZoom, 3.5)
        : Math.max(currentZoom, 5);
      mapRef.current.flyTo({ center: [a.lon, a.lat], zoom: targetZoom, duration: 700 });
    }
  }, [viewMode]);

  const displayedAircraft = aircraft.slice(0, 100);
  const isMil = mode === "military";
  const accentColor = isMil ? MIL_COLOR : CIV_COLOR;

  return (
    <div style={{ position: "relative", width: "100vw", height: "100vh", overflow: "hidden", background: "#020408", fontFamily: "'Share Tech Mono','Courier New',monospace", userSelect: "none" }}>

      {/* STARFIELD — shown in 3D mode behind the MapLibre canvas */}
      <StarField visible={viewMode === "3d"} />

      {/* GLOBE ATMOSPHERIC GLOW — subtle colored halo in 3D mode */}
      {viewMode === "3d" && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            zIndex: 1,
            background: isMil
              ? "radial-gradient(ellipse 55% 55% at 50% 50%, transparent 38%, rgba(255,80,20,0.08) 60%, transparent 78%)"
              : "radial-gradient(ellipse 55% 55% at 50% 50%, transparent 38%, rgba(0,180,255,0.09) 60%, transparent 78%)",
            transition: "background 0.5s",
          }}
        />
      )}

      {/* MAP CANVAS — always mounted; projection switches between mercator and globe */}
      <div
        ref={mapContainer}
        style={{ position: "absolute", inset: 0, zIndex: 2 }}
      />

      {webglError && <WebGLFallback />}

      {/* SATELLITE INTEL — propagates TLEs and overlays satellites on the globe */}
      {viewMode === "3d" && satIntelOn && (
        <SatelliteLayer
          base={base}
          map={mapRef.current}
          mapLoaded={mapLoadedState}
          selectedNoradId={selectedSat?.noradId ?? null}
          onSelect={(s) => setSelectedSat(s)}
        />
      )}

      {/* CINEMATIC CESIUM FOLLOW-CAM — photorealistic 3D over MapLibre */}
      <FollowCamMount
        trackedHex={trackedHex}
        aircraft={aircraft}
        modelUrl={`${base}/${mode === "military" ? "jet.glb" : "aeroplane.glb"}`}
      />


      {/* EXIT CINEMATIC BUTTON */}
      {trackedHex && (
        <button
          onClick={() => { setSelectedAircraft(null); setTrackedHex(null); }}
          style={{
            position: "absolute",
            top: 16,
            right: 16,
            zIndex: 20,
            padding: "10px 18px",
            background: "rgba(2,4,8,0.85)",
            border: `1px solid ${accentColor}`,
            color: accentColor,
            fontFamily: "'Share Tech Mono','Courier New',monospace",
            fontSize: 12,
            letterSpacing: "0.3em",
            textTransform: "uppercase",
            cursor: "pointer",
            backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)",
            boxShadow: `0 0 20px ${accentColor}40, inset 0 0 12px ${accentColor}20`,
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = `${accentColor}20`;
            e.currentTarget.style.boxShadow = `0 0 28px ${accentColor}80, inset 0 0 16px ${accentColor}40`;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "rgba(2,4,8,0.85)";
            e.currentTarget.style.boxShadow = `0 0 20px ${accentColor}40, inset 0 0 12px ${accentColor}20`;
          }}
        >
          ✕ EXIT
        </button>
      )}

      {/* SCAN-LINE GRID — only in 2D mode */}
      {viewMode === "2d" && !webglError && (
        <div style={{ position: "absolute", inset: 0, pointerEvents: "none", backgroundImage: "linear-gradient(rgba(0,255,255,0.012) 1px,transparent 1px),linear-gradient(90deg,rgba(0,255,255,0.012) 1px,transparent 1px)", backgroundSize: "60px 60px", zIndex: 3 }} />
      )}

      {/* VIGNETTE — only in 3D mode */}
      {viewMode === "3d" && (
        <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: "radial-gradient(ellipse at center, transparent 50%, rgba(0,0,5,0.65) 100%)", zIndex: 3 }} />
      )}

      {/* LEFT PANEL */}
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 300, zIndex: 10, display: "flex", flexDirection: "column" }}>
        <div style={{
          height: "100%", display: "flex", flexDirection: "column", overflow: "hidden", position: "relative",
          background: "rgba(2,4,8,0.9)", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)",
          borderRight: "1px solid rgba(0,255,255,0.15)",
          boxShadow: "inset -1px 0 0 rgba(0,255,255,0.05), 4px 0 30px rgba(0,0,0,0.6)"
        }}>
          <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: "linear-gradient(90deg,transparent,rgba(0,255,255,0.6),transparent)", animation: "scan 4s linear infinite", zIndex: 2 }} />

          {/* HEADER */}
          <div style={{ padding: "14px 16px 10px", flexShrink: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
              <div style={{ width: 6, height: 6, borderRadius: "50%", background: "#00ffff", boxShadow: "0 0 6px rgba(0,255,255,0.8)", animation: "pulse-glow 2s ease-in-out infinite" }} />
              <span style={{ fontSize: 13, letterSpacing: "0.35em", color: "#00ffff", textShadow: "0 0 8px rgba(0,255,255,0.5)", textTransform: "uppercase", fontWeight: 700 }}>WORLDVIEW</span>
              <span style={{ marginLeft: "auto", color: "rgba(0,255,255,0.5)", fontSize: 10, animation: "blink-anim 1.2s step-end infinite" }}>_</span>
            </div>
            <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase" }}>TACTICAL GEOSPATIAL INTEL SYS</div>
          </div>

          <Divider />

          {/* COUNTERS */}
          <div style={{ padding: "0 16px 10px", flexShrink: 0 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div style={{ padding: 8, background: "rgba(0,255,255,0.03)", border: "1px solid rgba(0,255,255,0.1)", borderRadius: 2 }}>
                <div style={{ fontSize: 8, letterSpacing: "0.15em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 3 }}>CIVIL</div>
                <div style={{ color: CIV_COLOR, fontSize: 20, fontWeight: 700, lineHeight: 1 }}>
                  {civCount > 0 ? civCount.toLocaleString() : (mode === "civil" && loading ? "…" : "—")}
                </div>
              </div>
              <div style={{ padding: 8, background: "rgba(255,107,53,0.03)", border: "1px solid rgba(255,107,53,0.1)", borderRadius: 2 }}>
                <div style={{ fontSize: 8, letterSpacing: "0.15em", color: "rgba(255,107,53,0.35)", textTransform: "uppercase", marginBottom: 3 }}>MILITARY</div>
                <div style={{ color: MIL_COLOR, fontSize: 20, fontWeight: 700, lineHeight: 1 }}>
                  {milCount > 0 ? milCount.toLocaleString() : (mode === "military" && loading ? "…" : "—")}
                </div>
              </div>
            </div>
          </div>

          <Divider />

          {/* PROJECTION SYSTEM */}
          <div style={{ padding: "0 16px 10px", flexShrink: 0 }}>
            <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 6 }}>PROJECTION SYSTEM</div>
            <div style={{
              display: "flex", gap: 0, border: "1px solid rgba(0,255,255,0.2)", borderRadius: 3, overflow: "hidden",
              boxShadow: viewMode === "3d" ? "0 0 18px rgba(0,200,255,0.12)" : "none",
              transition: "box-shadow 0.4s",
            }}>
              {([
                { id: "2d" as ViewMode, label: "2D TACTICAL", icon: "⊞" },
                { id: "3d" as ViewMode, label: "3D ORBITAL", icon: "◉" },
              ] as { id: ViewMode; label: string; icon: string }[]).map((v, i) => (
                <button
                  key={v.id}
                  onClick={() => setViewMode(v.id)}
                  style={{
                    flex: 1, padding: "9px 4px", fontSize: 9, letterSpacing: "0.08em",
                    textTransform: "uppercase", border: "none", cursor: "pointer", transition: "all 0.25s",
                    borderLeft: i > 0 ? "1px solid rgba(0,255,255,0.2)" : "none",
                    background: viewMode === v.id
                      ? "linear-gradient(135deg, rgba(0,220,255,0.18), rgba(0,100,180,0.14))"
                      : "rgba(0,255,255,0.02)",
                    color: viewMode === v.id ? "#00e5ff" : "rgba(0,255,255,0.28)",
                    fontFamily: "'Share Tech Mono','Courier New',monospace",
                    textShadow: viewMode === v.id ? "0 0 8px rgba(0,220,255,0.7)" : "none",
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                  }}
                >
                  <span style={{ fontSize: 11 }}>{v.icon}</span>
                  {v.label}
                </button>
              ))}
            </div>
            {viewMode === "3d" && (
              <div style={{
                marginTop: 6, padding: "5px 8px", fontSize: 8, letterSpacing: "0.1em",
                color: "rgba(0,200,255,0.45)", background: "rgba(0,200,255,0.04)",
                border: "1px solid rgba(0,200,255,0.12)", borderRadius: 2,
                lineHeight: 1.6,
              }}>
                ORBITAL VIEW ACTIVE · LIVE DATA MAINTAINED
              </div>
            )}

            {/* SATELLITE INTEL — only meaningful in 3D orbital view */}
            {viewMode === "3d" && (
              <button
                onClick={() => { setSatIntelOn((v) => !v); if (satIntelOn) setSelectedSat(null); }}
                style={{
                  marginTop: 8, width: "100%", padding: "8px 6px", fontSize: 9,
                  letterSpacing: "0.12em", textTransform: "uppercase",
                  border: "1px solid",
                  borderColor: satIntelOn ? "rgba(125,249,255,0.55)" : "rgba(0,255,255,0.18)",
                  borderRadius: 2, cursor: "pointer", transition: "all 0.2s",
                  background: satIntelOn
                    ? "linear-gradient(135deg, rgba(125,249,255,0.16), rgba(120,180,255,0.08))"
                    : "rgba(0,255,255,0.02)",
                  color: satIntelOn ? "#7df9ff" : "rgba(0,255,255,0.4)",
                  fontFamily: "'Share Tech Mono','Courier New',monospace",
                  boxShadow: satIntelOn ? "0 0 14px rgba(125,249,255,0.18)" : "none",
                }}
              >
                ◈ SATELLITE INTEL {satIntelOn ? "· LIVE" : "· OFF"}
              </button>
            )}
            {viewMode === "3d" && satIntelOn && (
              <div style={{
                marginTop: 6, fontSize: 8, letterSpacing: "0.06em", lineHeight: 1.6,
                color: "rgba(0,255,255,0.45)",
              }}>
                <span style={{ color: "#ff5b2e" }}>■ MIL/INTEL</span>{" "}
                <span style={{ color: "#ff5b2e", opacity: 0.5, marginLeft: 6 }}>■ LEO SWARM</span>{" "}
                <span style={{ color: "#7fb6c4", marginLeft: 6 }}>■ UNCLASSIFIED</span>
              </div>
            )}

            {/* VISIBILITY — what to render on the globe */}
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 6 }}>VISIBILITY</div>
              <div style={{ display: "flex", border: "1px solid rgba(0,255,255,0.2)", borderRadius: 3, overflow: "hidden" }}>
                {([
                  { id: "flights" as const,    label: "FLIGHTS" },
                  { id: "satellites" as const, label: "SATS" },
                  { id: "both" as const,       label: "BOTH" },
                ]).map((v, i) => (
                  <button
                    key={v.id}
                    onClick={() => setVisibility(v.id)}
                    style={{
                      flex: 1, padding: "7px 4px", fontSize: 9, letterSpacing: "0.08em",
                      textTransform: "uppercase", border: "none", cursor: "pointer", transition: "all 0.2s",
                      borderLeft: i > 0 ? "1px solid rgba(0,255,255,0.2)" : "none",
                      background: visibility === v.id
                        ? "linear-gradient(135deg, rgba(0,220,255,0.18), rgba(0,100,180,0.14))"
                        : "rgba(0,255,255,0.02)",
                      color: visibility === v.id ? "#00e5ff" : "rgba(0,255,255,0.32)",
                      fontFamily: "'Share Tech Mono','Courier New',monospace",
                      textShadow: visibility === v.id ? "0 0 8px rgba(0,220,255,0.6)" : "none",
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Divider />

          {/* DATA FEED */}
          <div style={{ padding: "0 16px 10px", flexShrink: 0 }}>
            <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 6 }}>DATA FEED</div>
            <div style={{ display: "flex", gap: 6 }}>
              {(["civil", "military"] as FilterMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  style={{
                    flex: 1, padding: "7px 4px", fontSize: 9, letterSpacing: "0.06em", textTransform: "uppercase", border: "1px solid", borderRadius: 2, cursor: "pointer", transition: "all 0.2s",
                    background: mode === m ? (m === "military" ? "rgba(255,107,53,0.12)" : "rgba(0,255,255,0.1)") : "transparent",
                    borderColor: mode === m ? (m === "military" ? "rgba(255,107,53,0.6)" : "rgba(0,255,255,0.5)") : "rgba(0,255,255,0.15)",
                    color: mode === m ? (m === "military" ? MIL_COLOR : CIV_COLOR) : "rgba(0,255,255,0.3)",
                    boxShadow: mode === m ? `0 0 10px ${m === "military" ? "rgba(255,107,53,0.12)" : "rgba(0,255,255,0.12)"}` : "none",
                    fontFamily: "'Share Tech Mono','Courier New',monospace",
                  }}
                >
                  {m === "civil" ? "PUBLIC" : "MILITARY"}
                </button>
              ))}
            </div>
          </div>

          <Divider />

          {/* AREA FILTER */}
          <div style={{ padding: "0 16px 10px", flexShrink: 0 }}>
            <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 6 }}>AREA FILTER</div>
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              {(["global", "local"] as AreaMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setAreaMode(m)}
                  style={{
                    flex: 1, padding: "6px 4px", fontSize: 9, letterSpacing: "0.06em", textTransform: "uppercase", border: "1px solid", borderRadius: 2, cursor: "pointer", transition: "all 0.2s",
                    background: areaMode === m ? "rgba(0,255,255,0.08)" : "transparent",
                    borderColor: areaMode === m ? "rgba(0,255,255,0.45)" : "rgba(0,255,255,0.12)",
                    color: areaMode === m ? CIV_COLOR : "rgba(0,255,255,0.3)",
                    fontFamily: "'Share Tech Mono','Courier New',monospace",
                  }}
                >
                  {m === "global" ? "GLOBAL" : "LOCAL AREA"}
                </button>
              ))}
            </div>

            {areaMode === "local" && (
              <div>
                <div style={{ fontSize: 8, letterSpacing: "0.12em", color: "rgba(0,255,255,0.3)", marginBottom: 5 }}>
                  {viewMode === "2d" ? "RADIUS FROM MAP CENTER" : "RADIUS FROM GLOBE CENTER"}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {RADIUS_OPTIONS.map((r) => (
                    <button
                      key={r}
                      onClick={() => setRadius(r)}
                      style={{
                        padding: "4px 6px", fontSize: 9, letterSpacing: "0.05em", border: "1px solid", borderRadius: 2, cursor: "pointer",
                        background: radius === r ? "rgba(0,255,255,0.1)" : "transparent",
                        borderColor: radius === r ? "rgba(0,255,255,0.5)" : "rgba(0,255,255,0.1)",
                        color: radius === r ? CIV_COLOR : "rgba(0,255,255,0.3)",
                        fontFamily: "'Share Tech Mono','Courier New',monospace",
                      }}
                    >
                      {r >= 1000 ? `${r / 1000}K` : r} NM
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <Divider />

          {/* SELECTED SATELLITE — only when SAT INTEL is on and one is picked */}
          {selectedSat && satIntelOn && viewMode === "3d" && (
            <>
              <div style={{ padding: "0 16px 10px", flexShrink: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(125,249,255,0.55)", textTransform: "uppercase" }}>SATELLITE INTEL</div>
                  <button
                    onClick={() => setSelectedSat(null)}
                    style={{ fontSize: 8, letterSpacing: "0.1em", color: "rgba(125,249,255,0.45)", textTransform: "uppercase", background: "none", border: "none", cursor: "pointer", fontFamily: "'Share Tech Mono','Courier New',monospace" }}
                  >[CLR]</button>
                </div>
                {(() => {
                  const sc = selectedSat.color;
                  return (
                    <div style={{
                      padding: 10, borderRadius: 2,
                      background: "rgba(255,91,46,0.04)",
                      border: `1px solid ${sc}66`,
                    }}>
                      <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.12em", color: sc, textShadow: `0 0 10px ${sc}`, marginBottom: 8, textTransform: "uppercase", wordBreak: "break-word" }}>
                        {selectedSat.name}
                      </div>
                      <StatRow label="ORIGIN" value={selectedSat.origin} accent />
                      <StatRow label="CLASS"  value={selectedSat.intelClass} accent />
                      <StatRow label="NORAD ID" value={selectedSat.noradId} />
                      <StatRow label="ORBIT" value={selectedSat.isGeo ? "GEOSTATIONARY" : selectedSat.altKm > 5000 ? "MEO/HEO" : "LEO"} />
                      <StatRow label="ALTITUDE" value={`${selectedSat.altKm.toFixed(0)} km`} accent />
                      <StatRow label="VELOCITY" value={`${selectedSat.velocityKms.toFixed(2)} km/s`} />
                      <StatRow label="SUB-PT" value={`${selectedSat.lat.toFixed(2)}, ${selectedSat.lon.toFixed(2)}`} />
                      {selectedSat.isGeo && (
                        <div style={{ marginTop: 8, fontSize: 8, letterSpacing: "0.08em", color: "rgba(255,200,180,0.55)", lineHeight: 1.5 }}>
                          GEO TRAJECTORY OMITTED · STATIONARY RELATIVE TO EARTH
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
              <Divider />
            </>
          )}

          {/* SELECTED TARGET */}
          {selectedAircraft && (
            <>
              <div style={{ padding: "0 16px 10px", flexShrink: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase" }}>SELECTED TARGET</div>
                  <button onClick={() => setSelectedAircraft(null)} style={{ fontSize: 8, letterSpacing: "0.1em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", background: "none", border: "none", cursor: "pointer", fontFamily: "'Share Tech Mono','Courier New',monospace" }}>[CLR]</button>
                </div>
                <div style={{
                  padding: 10, borderRadius: 2,
                  background: isMil ? "rgba(255,107,53,0.05)" : "rgba(0,255,255,0.04)",
                  border: `1px solid ${isMil ? "rgba(255,107,53,0.25)" : "rgba(0,255,255,0.2)"}`,
                }}>
                  <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: "0.15em", color: accentColor, textShadow: `0 0 10px ${accentColor}`, marginBottom: 8, textTransform: "uppercase" }}>
                    {formatCallsign(selectedAircraft)}
                  </div>
                  <StatRow label="ICAO HEX" value={selectedAircraft.hex.toUpperCase()} accent />
                  <StatRow label="TYPE" value={selectedAircraft.t || selectedAircraft.desc || "UNKNOWN"} />
                  <StatRow label="ALTITUDE" value={formatAlt(selectedAircraft.alt_baro)} accent />
                  <StatRow label="GROUND SPD" value={formatSpeed(selectedAircraft.gs)} />
                  <StatRow label="HEADING" value={selectedAircraft.track !== undefined ? `${Math.round(selectedAircraft.track)}°` : "N/A"} />
                  <StatRow label="SQUAWK" value={selectedAircraft.squawk || "—"} />
                  {selectedAircraft.r && <StatRow label="REG" value={selectedAircraft.r} />}
                  <StatRow label="POSITION" value={selectedAircraft.lat !== undefined ? `${selectedAircraft.lat.toFixed(3)}, ${selectedAircraft.lon!.toFixed(3)}` : "N/A"} accent />
                </div>
              </div>
              <Divider />
            </>
          )}

          {/* CONTACTS LIST */}
          <div style={{ padding: "0 16px 6px", flexShrink: 0, display: "flex", justifyContent: "space-between" }}>
            <div style={{ fontSize: 8, letterSpacing: "0.18em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase" }}>CONTACTS</div>
            <div style={{ fontSize: 8, color: "rgba(0,255,255,0.25)" }}>{displayedAircraft.length} / {aircraft.length}</div>
          </div>

          {error && (
            <div style={{ margin: "0 16px 8px", padding: "5px 8px", background: "rgba(255,50,50,0.07)", border: "1px solid rgba(255,50,50,0.2)", borderRadius: 2, fontSize: 9, color: "rgba(255,100,100,0.7)", letterSpacing: "0.1em" }}>
              ⚠ {error}
            </div>
          )}

          <div style={{ flex: 1, overflowY: "auto", padding: "0 16px 8px", display: "flex", flexDirection: "column", gap: 3 }}>
            {displayedAircraft.map((a) => {
              const isSelected = selectedAircraft?.hex === a.hex;
              return (
                <div
                  key={a.hex}
                  onClick={() => handleSelectAircraft(a)}
                  style={{
                    padding: "7px 9px", borderRadius: 2, cursor: "pointer", transition: "all 0.15s",
                    background: isSelected ? (isMil ? "rgba(255,107,53,0.08)" : "rgba(0,255,255,0.07)") : "rgba(0,255,255,0.015)",
                    border: `1px solid ${isSelected ? (isMil ? "rgba(255,107,53,0.4)" : "rgba(0,255,255,0.4)") : "rgba(0,255,255,0.07)"}`,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <AircraftSVG isMil={isMil} size={9} />
                      <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.07em", color: accentColor, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {formatCallsign(a)}
                      </span>
                    </div>
                    {a.alt_baro !== undefined && (
                      <span style={{ fontSize: 8, color: "rgba(0,255,255,0.35)", flexShrink: 0 }}>{formatAlt(a.alt_baro)}</span>
                    )}
                  </div>
                  {a.t && <div style={{ fontSize: 8, color: "rgba(0,255,255,0.25)", marginTop: 2 }}>{a.t}</div>}
                </div>
              );
            })}
          </div>

          <div style={{ height: 1, background: "linear-gradient(90deg,transparent,rgba(0,255,255,0.2),transparent)", margin: "0 16px" }} />
          <div style={{ padding: "6px 16px", flexShrink: 0, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ fontSize: 8, color: "rgba(0,255,255,0.3)", letterSpacing: "0.08em" }}>
              {lastUpdate ? `UPD ${lastUpdate.toLocaleTimeString()}` : "INIT"}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {loading && <div style={{ width: 5, height: 5, borderRadius: "50%", background: "rgba(0,255,255,0.8)", boxShadow: "0 0 4px rgba(0,255,255,0.8)", animation: "pulse-glow 2s ease-in-out infinite" }} />}
              <div style={{ fontSize: 8, color: "rgba(0,255,255,0.3)", letterSpacing: "0.1em" }}>ADS-B LIVE</div>
            </div>
          </div>
        </div>
      </div>

      {/* TOP-RIGHT LEGEND / FEED INFO — only in 2D */}
      {viewMode === "2d" && (
        <div style={{ position: "absolute", top: 14, right: 14, zIndex: 10, display: "flex", flexDirection: "column", gap: 8, width: 165 }}>
          <div style={{ padding: 10, background: "rgba(2,4,8,0.88)", backdropFilter: "blur(20px)", border: "1px solid rgba(0,255,255,0.14)", borderRadius: 2 }}>
            <div style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 7 }}>MAP LEGEND</div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 5 }}>
              <AircraftSVG isMil={false} size={9} />
              <span style={{ fontSize: 8, letterSpacing: "0.1em", color: CIV_COLOR }}>PUBLIC AVIATION</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <AircraftSVG isMil={true} size={9} />
              <span style={{ fontSize: 8, letterSpacing: "0.1em", color: MIL_COLOR }}>MILITARY ASSET</span>
            </div>
          </div>

          <div style={{ padding: 10, background: "rgba(2,4,8,0.88)", backdropFilter: "blur(20px)", border: "1px solid rgba(0,255,255,0.14)", borderRadius: 2 }}>
            <div style={{ fontSize: 8, letterSpacing: "0.18em", color: "rgba(0,255,255,0.35)", textTransform: "uppercase", marginBottom: 3 }}>FEED SOURCE</div>
            <div style={{ fontSize: 9, color: "rgba(0,255,255,0.65)", letterSpacing: "0.08em" }}>ADSB.LOL</div>
            <div style={{ height: 2, background: "rgba(0,255,255,0.1)", borderRadius: 1, margin: "7px 0 4px", overflow: "hidden" }}>
              <div style={{ height: "100%", background: "linear-gradient(90deg,rgba(0,255,255,0.6),rgba(0,255,255,1))", borderRadius: 1, width: loading ? "30%" : "100%", transition: "width 0.8s ease" }} />
            </div>
            <div style={{ fontSize: 8, color: "rgba(0,255,255,0.25)", letterSpacing: "0.05em" }}>REFRESH 3s</div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes scan { 0% { top:0; opacity:1; } 100% { top:100%; opacity:0.15; } }
        @keyframes pulse-glow { 0%,100% { opacity:1; } 50% { opacity:0.35; } }
        @keyframes blink-anim { 0%,100% { opacity:1; } 50% { opacity:0; } }
        ::-webkit-scrollbar { width: 3px; }
        ::-webkit-scrollbar-track { background: rgba(0,255,255,0.03); }
        ::-webkit-scrollbar-thumb { background: rgba(0,255,255,0.2); border-radius: 2px; }
        .maplibregl-ctrl-attrib { background: rgba(0,0,0,0.7) !important; color: rgba(0,255,255,0.4) !important; font-size: 9px !important; }
        .maplibregl-ctrl-attrib a { color: rgba(0,255,255,0.4) !important; }
        .maplibregl-ctrl-group { background: rgba(2,4,8,0.9) !important; border: 1px solid rgba(0,255,255,0.18) !important; border-radius: 2px !important; }
        .maplibregl-ctrl-group button { color: rgba(0,255,255,0.6) !important; }
        .maplibregl-ctrl-group button:hover { background: rgba(0,255,255,0.08) !important; }
      `}</style>
    </div>
  );
}
