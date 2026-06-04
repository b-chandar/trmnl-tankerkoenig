/**
 * TRMNL Tankerkoenig Fuel Price Plugin v2
 * ----------------------------------------
 * Fetches E5, E10, and Diesel prices + station names from Tankerkoenig API.
 *
 * Env vars required:
 *   TANKERKOENIG_API_KEY   — your Tankerkoenig API key (UUID)
 *   STATION_IDS            — comma-separated list of station UUIDs (max 10)
 *   PORT                   — (optional) HTTP port, defaults to 3000
 */

import express from "express";
import fetch from "node-fetch";

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.TANKERKOENIG_API_KEY;
const STATION_IDS = process.env.STATION_IDS;

if (!API_KEY) { console.error("ERROR: TANKERKOENIG_API_KEY not set"); process.exit(1); }
if (!STATION_IDS) { console.error("ERROR: STATION_IDS not set"); process.exit(1); }

const TK_PRICES_URL = "https://creativecommons.tankerkoenig.de/json/prices.php";
const TK_DETAIL_URL = "https://creativecommons.tankerkoenig.de/json/detail.php";

// Cache station names so we don't fetch them on every request
const nameCache = {};

/** Fetch a single station's details (name, brand, address) */
async function fetchStationDetail(id) {
  if (nameCache[id]) return nameCache[id];
  try {
    const url = `${TK_DETAIL_URL}?id=${id}&apikey=${API_KEY}`;
    const res = await fetch(url);
    const json = await res.json();
    if (json.ok && json.station) {
      const s = json.station;
      // Use brand name if available, otherwise fall back to station name
      const name = s.brand && s.brand.trim() ? s.brand.trim() : s.name.trim();
      const detail = {
        name,
        street: s.street || "",
        city: s.place || "",
      };
      nameCache[id] = detail;
      return detail;
    }
  } catch (e) {
    console.error(`Failed to fetch detail for ${id}:`, e.message);
  }
  return { name: id.substring(0, 8) + "…", street: "", city: "" };
}

/** Fetch live prices for all configured station IDs */
async function fetchPrices() {
  const url = `${TK_PRICES_URL}?ids=${STATION_IDS}&apikey=${API_KEY}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.message || "Tankerkoenig error");
  return json.prices;
}

const fmt = (val) => (typeof val === "number" ? val.toFixed(3) : "–");

async function buildPayload(prices) {
  const stationIds = STATION_IDS.split(",").map((s) => s.trim());

  // Fetch all station names in parallel
  const details = await Promise.all(stationIds.map((id) => fetchStationDetail(id)));

  const stations = stationIds.map((id, i) => {
    const p = prices[id];
    const { name, city } = details[i];
    const status = p?.status ?? "unknown";
    const isOpen = status === "open";
    return {
      id,
      name,
      city,
      status,
      e5: isOpen ? fmt(p.e5) : "–",
      e10: isOpen ? fmt(p.e10) : "–",
    };
  });

  const openStations = stations.filter((s) => s.status === "open");
  const minPrice = (field) => {
    const vals = openStations.map((s) => parseFloat(s[field])).filter((v) => !isNaN(v));
    return vals.length ? Math.min(...vals).toFixed(3) : "–";
  };

  const now = new Date();
  const updatedAt = now.toLocaleString("de-DE", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
    timeZone: "Europe/Berlin",
  });

  return {
    updated_at: updatedAt,
    stations,
    best_e5: minPrice("e5"),
    best_e10: minPrice("e10"),
    station_count: stations.length,
    open_count: openStations.length,
  };
}

app.get("/fuel", async (req, res) => {
  try {
    const prices = await fetchPrices();
    const payload = await buildPayload(prices);
    res.json(payload);
  } catch (err) {
    console.error("Error:", err.message);
    res.status(502).json({ error: err.message });
  }
});

app.get("/", (_req, res) => res.json({ status: "ok", endpoint: "/fuel" }));

app.listen(PORT, () => {
  console.log(`Tankerkoenig TRMNL server running on port ${PORT}`);
});
