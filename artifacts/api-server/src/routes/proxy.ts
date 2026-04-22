import { Router } from "express";

const router = Router();

const ADSB_BASE = "https://api.adsb.lol/v2";

async function fetchAdsb(path: string): Promise<unknown> {
  const res = await fetch(`${ADSB_BASE}${path}`, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "WORLDVIEW/1.0",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`adsb.lol returned ${res.status}`);
  }
  return res.json();
}

router.get("/proxy/adsb/mil", async (req, res) => {
  try {
    const data = await fetchAdsb("/mil");
    res.json(data);
  } catch (err: unknown) {
    req.log.error({ err }, "adsb mil proxy error");
    res.status(502).json({ error: "upstream error" });
  }
});

router.get("/proxy/adsb/global", async (req, res) => {
  try {
    const data = await fetchAdsb("/point/0/0/20000");
    res.json(data);
  } catch (err: unknown) {
    req.log.error({ err }, "adsb global proxy error");
    res.status(502).json({ error: "upstream error" });
  }
});

router.get("/proxy/adsb/area", async (req, res) => {
  const lat = parseFloat(req.query["lat"] as string);
  const lon = parseFloat(req.query["lon"] as string);
  const radius = parseInt(req.query["radius"] as string, 10);

  if (isNaN(lat) || isNaN(lon) || isNaN(radius) || radius < 10 || radius > 20000) {
    res.status(400).json({ error: "invalid params: lat, lon, radius (10-20000) required" });
    return;
  }

  const clampedLat = Math.max(-90, Math.min(90, lat));
  const clampedLon = Math.max(-180, Math.min(180, lon));

  try {
    const data = await fetchAdsb(`/point/${clampedLat}/${clampedLon}/${radius}`);
    res.json(data);
  } catch (err: unknown) {
    req.log.error({ err }, "adsb area proxy error");
    res.status(502).json({ error: "upstream error" });
  }
});

// ---------- Satellite TLE proxy (CelesTrak) ----------
//
// We expose a small whitelist of CelesTrak GROUP names so the frontend can
// fetch raw TLE text without running into CORS. Responses are cached in
// memory for an hour because TLE updates are slow-moving.

const CELESTRAK_TLE = "https://celestrak.org/NORAD/elements/gp.php";
const TLE_GROUPS = new Set([
  "active",        // catch-all civilian
  "military",      // military / spy
  "stations",      // ISS + crewed
  "starlink",      // comms
  "geo",           // geostationary comms
  "weather",       // earth-observation weather
  "resource",      // earth-observation imaging (often disguises mil/dual-use)
  "spire",         // earth-observation
  "planet",        // earth-observation
  "radar",         // SAR / radar imaging (RISAT, SAR-LUPE, COSMO-SKYMED…)
  "gnss",          // navigation: GPS, GLONASS, BEIDOU, GALILEO (CelesTrak's combined name)
]);

interface TleCacheEntry { text: string; fetchedAt: number; }
const tleCache: Map<string, TleCacheEntry> = new Map();
const TLE_TTL_MS = 60 * 60 * 1000;

router.get("/proxy/satellites/:group", async (req, res) => {
  const group = String(req.params["group"] || "").toLowerCase();
  if (!TLE_GROUPS.has(group)) {
    res.status(400).json({ error: "unknown group" });
    return;
  }
  const cached = tleCache.get(group);
  if (cached && Date.now() - cached.fetchedAt < TLE_TTL_MS) {
    res.type("text/plain").send(cached.text);
    return;
  }
  try {
    const url = `${CELESTRAK_TLE}?GROUP=${encodeURIComponent(group)}&FORMAT=tle`;
    const upstream = await fetch(url, {
      headers: { "User-Agent": "WORLDVIEW/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!upstream.ok) throw new Error(`celestrak ${upstream.status}`);
    const text = await upstream.text();
    tleCache.set(group, { text, fetchedAt: Date.now() });
    res.type("text/plain").send(text);
  } catch (err: unknown) {
    req.log.error({ err, group }, "satellite tle proxy error");
    if (cached) {
      // serve stale on error
      res.type("text/plain").send(cached.text);
      return;
    }
    res.status(502).json({ error: "upstream error" });
  }
});

export default router;
