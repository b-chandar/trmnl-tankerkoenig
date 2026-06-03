/**
 * TRMNL Tankerkoenig Fuel Price Plugin
 * ------------------------------------
 * Fetches E5, E10, and Diesel prices from the Tankerkoenig API
 * and returns a flat JSON payload compatible with TRMNL polling.
 *
 * Env vars required:
 *   TANKERKOENIG_API_KEY   — your Tankerkoenig API key (UUID)
 *   STATION_IDS            — comma-separated list of station UUIDs
 *   PORT                   — (optional) HTTP port, defaults to 3000
 */

import express from "express";
import fetch from "node-fetch";

const app = express();
const PORT = process.env.PORT || 3000;

const API_KEY = process.env.TANKERKOENIG_API_KEY;
const STATION_IDS = process.env.STATION_IDS; // e.g. "uuid1,uuid2,uuid3"

if (!API_KEY) {
  console.error("ERROR: TANKERKOENIG_API_KEY environment variable is not set.");
  process.exit(1);
}
if (!STATION_IDS) {
  console.error("ERROR: STATION_IDS environment variable is not set.");
  process.exit(1);
}

const TK_BASE_URL = "https://creativecommons.tankerkoenig.de/json/prices.php";

/** Fetch raw prices from Tankerkoenig for configured station IDs */
async function fetchPrices() {
  const url = `${TK_BASE_URL}?ids=${STATION_IDS}&apikey=${API_KEY}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Tankerkoenig HTTP ${res.status}: ${res.statusText}`);
  }
  const json = await res.json();
  if (!json.ok) {
    throw new Error(`Tankerkoenig API error: ${json.message || "unknown"}`);
  }
  return json.prices;
}

/**
 * Transform the raw prices object into a flat, TRMNL-friendly payload.
 *
 * TRMNL polling expects a flat JSON root so variables are accessible
 * directly as  ##{{ field_name }}  in the Markup Editor.
 *
 * Output shape:
 * {
 *   updated_at: "02.06.2026 21:45",   // human-readable timestamp
 *   stations: [                        // array iterable in Liquid
 *     {
 *       id:      "4429a7d9-...",
 *       status:  "open",
 *       e5:      "1.409",             // formatted string, "–" if unavailable
 *       e10:     "1.389",
 *       diesel:  "1.129"
 *     },
 *     ...
 *   ],
 *   // Convenience: cheapest open E5 and E10 across all stations
 *   best_e5:     "1.389",
 *   best_e10:    "1.369",
 *   best_diesel: "1.129"
 * }
 */
function buildPayload(prices) {
  const stationIds = STATION_IDS.split(",").map((s) => s.trim());

  const fmt = (val) =>
    typeof val === "number" ? val.toFixed(3) : "–";

  const stations = stationIds.map((id) => {
    const p = prices[id];
    if (!p || p.status === "closed" || p.status === "no prices") {
      return { id, status: p?.status ?? "unknown", e5: "–", e10: "–", diesel: "–" };
    }
    return {
      id,
      status: p.status,
      e5: fmt(p.e5),
      e10: fmt(p.e10),
      diesel: fmt(p.diesel),
    };
  });

  // Find cheapest open prices across all stations
  const openStations = stations.filter((s) => s.status === "open");
  const minPrice = (field) => {
    const vals = openStations
      .map((s) => parseFloat(s[field]))
      .filter((v) => !isNaN(v));
    return vals.length ? Math.min(...vals).toFixed(3) : "–";
  };

  const now = new Date();
  const updatedAt = now.toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  });

  return {
    updated_at: updatedAt,
    stations,
    best_e5: minPrice("e5"),
    best_e10: minPrice("e10"),
    best_diesel: minPrice("diesel"),
    station_count: stations.length,
    open_count: openStations.length,
  };
}

// ── Routes ────────────────────────────────────────────────────────────────────

/**
 * GET /fuel
 * TRMNL polls this endpoint. Returns the fuel price payload as JSON.
 */
app.get("/fuel", async (req, res) => {
  try {
    const prices = await fetchPrices();
    const payload = buildPayload(prices);
    res.json(payload);
  } catch (err) {
    console.error("Error fetching prices:", err.message);
    res.status(502).json({ error: err.message });
  }
});

/** GET / — health check */
app.get("/", (_req, res) => res.json({ status: "ok", endpoint: "/fuel" }));

app.listen(PORT, () => {
  console.log(`Tankerkoenig TRMNL server running on port ${PORT}`);
  console.log(`Poll URL: http://localhost:${PORT}/fuel`);
});
