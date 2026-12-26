import "dotenv/config";
import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();

const DATA_DIR = path.join(__dirname, "data");
const HISTORY_DIR = path.join(DATA_DIR, "history");
const DRAFT_PATH = path.join(DATA_DIR, "draft.json");
const LATEST_PATH = path.join(DATA_DIR, "latest.json");
const PUBLIC_DIR = path.join(__dirname, "public");

const TEMPLES = [
  {
    id: "tirumala",
    name: "Tirumala (Tirupati)",
    state: "Andhra Pradesh",
    officialBody: "Tirumala Tirupati Devasthanams (TTD)",
    officialFeeds: ["https://news.tirumala.org/feed/"],
    searchQueries: [
      "Tirumala TTD darshan wait devotees",
      "Tirumala pilgrims darshan TTD",
    ],
    travelHotelQueries: [
      "Tirupati special trains APSRTC buses rush",
      "Tirupati hotels occupancy traffic jam",
    ],
  },
  {
    id: "sabarimala",
    name: "Sabarimala",
    state: "Kerala",
    officialBody: "Travancore Devaswom Board & Kerala Police Virtual-Q",
    officialFeeds: [],
    searchQueries: [
      "Sabarimala pilgrims Virtual Q darshan",
      "Sabarimala temple devotees rush",
    ],
    travelHotelQueries: [
      "Sabarimala special trains KSRTC buses",
      "Nilakkal Pamba Sabarimala traffic rush",
    ],
  },
  {
    id: "vaishno-devi",
    name: "Vaishno Devi",
    state: "Jammu & Kashmir",
    officialBody: "Shri Mata Vaishno Devi Shrine Board (SMVDSB)",
    officialFeeds: [],
    searchQueries: [
      "Vaishno Devi yatra pilgrims shrine board",
      "Mata Vaishno Devi yatra today",
    ],
    travelHotelQueries: [
      "Katra special trains Vaishno Devi rush",
      "Katra Jammu highway traffic hotels",
    ],
  },
  {
    id: "kashi-vishwanath",
    name: "Kashi Vishwanath",
    state: "Uttar Pradesh",
    officialBody: "Shri Kashi Vishwanath Temple Trust (SKVT)",
    officialFeeds: [],
    searchQueries: [
      "Kashi Vishwanath devotees darshan Varanasi",
      "Kashi Vishwanath temple rush",
    ],
    travelHotelQueries: [
      "Varanasi special trains flights airport rush",
      "Varanasi hotels occupancy traffic jam",
    ],
  },
  {
    id: "shirdi-sai-baba",
    name: "Shirdi Sai Baba",
    state: "Maharashtra",
    officialBody: "Shri Saibaba Sansthan Trust, Shirdi (SSST)",
    officialFeeds: [],
    searchQueries: [
      "Shirdi Sai Baba devotees darshan",
      "Shirdi Saibaba Sansthan temple rush",
    ],
    travelHotelQueries: [
      "Shirdi special trains flights MSRTC buses",
      "Shirdi hotels occupancy traffic highway",
    ],
  },
  {
    id: "ram-mandir",
    name: "Ram Mandir (Ayodhya)",
    state: "Uttar Pradesh",
    officialBody: "Shri Ram Janmabhoomi Teerth Kshetra Trust",
    officialFeeds: [],
    searchQueries: [
      "Ayodhya Ram Mandir devotees darshan",
      "Ayodhya Ram Temple pilgrims rush",
    ],
    travelHotelQueries: [
      "Ayodhya special trains flights UPSRTC buses",
      "Ayodhya hotels occupancy traffic rush",
    ],
  },
];

// ---------------------------------------------------------------------------
// Security & formatting helpers
// ---------------------------------------------------------------------------

function redactSecrets(message) {
  let text = String(message ?? "Unknown error");
  const secrets = [process.env.GEMINI_API_KEY, process.env.ADMIN_TOKEN].filter(
    (s) => typeof s === "string" && s.trim().length > 0
  );
  for (const secret of secrets) {
    text = text.split(secret).join("[REDACTED]");
  }
  return text;
}

function isValidAdminToken(candidate) {
  const expected = process.env.ADMIN_TOKEN;
  if (!expected || !candidate || typeof candidate !== "string") {
    return false;
  }
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function getHeaderToken(req) {
  const direct = req.get("x-admin-token");
  if (direct) return direct.trim();
  const auth = req.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return "";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatIndianNumber(num) {
  if (typeof num !== "number" || !Number.isFinite(num)) return "";
  return new Intl.NumberFormat("en-IN").format(Math.round(num));
}

function getIstDateInfo(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const dateStr = `${map.year}-${map.month}-${map.day}`;

  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
  }).format(now);

  return { dateStr, weekday };
}

function daysBetweenDateStrings(fromDateStr, toDateStr) {
  const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoPattern.test(fromDateStr) || !isoPattern.test(toDateStr)) {
    return null;
  }
  const [fy, fm, fd] = fromDateStr.split("-").map(Number);
  const [ty, tm, td] = toDateStr.split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  if (!Number.isFinite(fromUtc) || !Number.isFinite(toUtc)) return null;
  return Math.round((toUtc - fromUtc) / 86400000);
}

function trimToMaxWords(text, maxWords = 20) {
  const cleaned = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const words = cleaned.split(" ");
  if (words.length <= maxWords) return cleaned;
  return words.slice(0, maxWords).join(" ").replace(/[,;:\-]+$/, "") + ".";
}

function sanitizeUrl(url) {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// File storage helpers
// ---------------------------------------------------------------------------

async function ensureDataDirs() {
  await fs.mkdir(HISTORY_DIR, { recursive: true });
}

async function readJsonFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function writeJsonAtomic(filePath, data) {
  await ensureDataDirs();
  const tempPath = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  await fs.rename(tempPath, filePath);
}

async function loadRecentHistoryForTemple(templeId, todayStr, sameWeekdayLastWeekStr) {
  await ensureDataDirs();
  let files = [];
  try {
    files = (await fs.readdir(HISTORY_DIR))
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse()
      .slice(0, 14);
  } catch {
    return { recent: [], sameWeekdayLastWeek: null };
  }

  const recent = [];
  let sameWeekdayLastWeek = null;

  for (const file of files) {
    const snapshotDate = file.replace(".json", "");
    if (snapshotDate > todayStr) continue;
    const doc = await readJsonFile(path.join(HISTORY_DIR, file));
    if (doc?.is_sample) continue;
    const entry = doc?.temples?.find((t) => t.id === templeId);
    if (!entry) continue;
    if (String(entry.today_status || "").includes("Status refresh failed")) {
      continue;
    }

    const record = {
      snapshot_date: snapshotDate,
      last_count: entry.last_count ?? null,
      last_date: entry.last_date ?? null,
      today_status: entry.today_status ?? null,
    };

    if (snapshotDate === sameWeekdayLastWeekStr) {
      sameWeekdayLastWeek = record;
    }
    if (recent.length < 7) {
      recent.push(record);
    }
  }

  return { recent, sameWeekdayLastWeek };
}

function computeBusiestSummary(temples, tomorrowInfo) {
  let busiest = null;
  let busiestScore = -1;

  for (const temple of temples) {
    const low = temple.tomorrow_prediction?.low;
    const high = temple.tomorrow_prediction?.high;
    if (typeof low === "number" && typeof high === "number" && high > 0) {
      const midpoint = (low + high) / 2;
      if (midpoint > busiestScore) {
        busiestScore = midpoint;
        busiest = temple;
      }
    }
  }

  if (!busiest) {
    return `Crowd estimates for ${tomorrowInfo.weekday} (${tomorrowInfo.dateStr}) are currently being updated.`;
  }

  const lowStr = formatIndianNumber(busiest.tomorrow_prediction.low);
  const highStr = formatIndianNumber(busiest.tomorrow_prediction.high);
  return `Tomorrow (${tomorrowInfo.weekday}), ${busiest.name} is expected to be the busiest temple at an estimated ${lowStr}–${highStr} pilgrims (estimate, not official).`;
}

// ---------------------------------------------------------------------------
// Gemini AI fetching & strict JSON validation
// ---------------------------------------------------------------------------

function extractJsonObject(rawText) {
  if (typeof rawText !== "string") {
    throw new Error("Empty model response");
  }
  const stripped = rawText
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  try {
    return JSON.parse(stripped);
  } catch {
    const firstBrace = stripped.indexOf("{");
    const lastBrace = stripped.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(stripped.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Model did not return valid JSON");
  }
}

function extractGroundingUrl(response) {
  const chunks =
    response?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  for (const chunk of chunks) {
    const candidate = sanitizeUrl(chunk?.web?.uri);
    if (candidate) return candidate;
  }
  return null;
}

function normalizeTempleResult(temple, raw, todayStr, fallbackUrl) {
  // Enforce the 3-day rule strictly on the server side as well.
  let lastCount =
    typeof raw?.last_count === "number" &&
    Number.isFinite(raw.last_count) &&
    raw.last_count > 0
      ? Math.round(raw.last_count)
      : null;

  let lastDate =
    typeof raw?.last_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.last_date.trim())
      ? raw.last_date.trim()
      : null;

  if (lastCount !== null) {
    if (!lastDate) {
      lastCount = null;
    } else {
      const ageDays = daysBetweenDateStrings(lastDate, todayStr);
      if (ageDays === null || ageDays < 0 || ageDays > 3) {
        lastCount = null;
        lastDate = null;
      }
    }
  } else {
    lastDate = null;
  }

  const todayStatus =
    typeof raw?.today_status === "string" && raw.today_status.trim()
      ? raw.today_status.trim().slice(0, 220)
      : "No official live status update published today.";

  const sourceUrl = sanitizeUrl(raw?.source_url) || fallbackUrl || null;

  let low =
    typeof raw?.tomorrow_prediction?.low === "number" &&
    Number.isFinite(raw.tomorrow_prediction.low) &&
    raw.tomorrow_prediction.low >= 0
      ? Math.round(raw.tomorrow_prediction.low)
      : null;

  let high =
    typeof raw?.tomorrow_prediction?.high === "number" &&
    Number.isFinite(raw.tomorrow_prediction.high) &&
    raw.tomorrow_prediction.high >= 0
      ? Math.round(raw.tomorrow_prediction.high)
      : null;

  if (low !== null && high !== null && low > high) {
    [low, high] = [high, low];
  } else if (low === null || high === null) {
    low = null;
    high = null;
  }

  const rawConfidence = String(raw?.tomorrow_prediction?.confidence ?? "").trim();
  const confidence = ["High", "Medium", "Low"].includes(rawConfidence)
    ? rawConfidence
    : "Low";

  const rawRush = String(raw?.tomorrow_prediction?.rush_level ?? "").trim();
  const rushLevel = ["Very High", "High", "Moderate", "Low", "Suspended"].includes(
    rawRush
  )
    ? rawRush
    : null;

  const travelHotelSignal =
    typeof raw?.tomorrow_prediction?.travel_hotel_signal === "string" &&
    raw.tomorrow_prediction.travel_hotel_signal.trim()
      ? raw.tomorrow_prediction.travel_hotel_signal.trim().slice(0, 220)
      : null;

  const basis =
    typeof raw?.tomorrow_prediction?.basis === "string" &&
    raw.tomorrow_prediction.basis.trim()
      ? raw.tomorrow_prediction.basis.trim().slice(0, 220)
      : "Limited recent official data available.";

  const tip =
    trimToMaxWords(raw?.tip, 20) ||
    "Check official darshan slots online and start early to avoid peak queues.";

  return {
    id: temple.id,
    name: temple.name,
    state: temple.state,
    last_count: lastCount,
    last_date: lastDate,
    today_status: todayStatus,
    source_url: sourceUrl,
    tomorrow_prediction: {
      low,
      high,
      rush_level: rushLevel,
      travel_hotel_signal: travelHotelSignal,
      basis,
      confidence,
    },
    tip,
  };
}

function decodeXmlEntities(str) {
  return String(str ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#8211;/g, "–")
    .replace(/&#8217;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchRssItems(url, maxItems = 6) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "TempleRushDashboard/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const matches = [...xml.matchAll(/<item>[\s\S]*?<\/item>/gi)].slice(0, maxItems);
    const items = [];
    for (const m of matches) {
      const block = m[0];
      const rawTitle = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i) || [])[1];
      const rawLink = (block.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i) || [])[1];
      const rawPub = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1];
      const rawDesc = (block.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i) || [])[1];
      const title = decodeXmlEntities(rawTitle).slice(0, 220);
      const link = sanitizeUrl(decodeXmlEntities(rawLink));
      const pubDate = decodeXmlEntities(rawPub);
      const summary = decodeXmlEntities(rawDesc).slice(0, 280);
      if (title && link) {
        items.push({ title, pubDate, link, summary });
      }
    }
    return items;
  } catch {
    return [];
  }
}

function deduplicateItems(lists, limit = 8) {
  const seen = new Set();
  const combined = [];
  for (const list of lists) {
    for (const item of list) {
      const key = item.title.toLowerCase().slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push(item);
      if (combined.length >= limit) return combined;
    }
  }
  return combined;
}

async function fetchLiveGroundingContext(temple) {
  const templeUrls = [...(temple.officialFeeds || [])];
  for (const query of temple.searchQueries || []) {
    templeUrls.push(
      `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:3d`)}&hl=en-IN&gl=IN&ceid=IN:en`
    );
  }

  const proxyUrls = [];
  for (const query of temple.travelHotelQueries || []) {
    proxyUrls.push(
      `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:3d`)}&hl=en-IN&gl=IN&ceid=IN:en`
    );
  }

  const [templeResults, proxyResults] = await Promise.all([
    Promise.all(templeUrls.map((u) => fetchRssItems(u, 5))),
    Promise.all(proxyUrls.map((u) => fetchRssItems(u, 4))),
  ]);

  return {
    templeUpdates: deduplicateItems(templeResults, 8),
    travelHotelSignals: deduplicateItems(proxyResults, 6),
  };
}

function buildTemplePrompt(temple, dates, history, liveContext = null) {
  const liveSection = liveContext
    ? `Live official bulletins & temple news fetched right now (last 3 days):
${JSON.stringify(liveContext.templeUpdates, null, 2)}

Live travel & hotel occupancy proxy signals (trains, buses, flights, highway/toll jams, hotels in the last 3 days):
${JSON.stringify(liveContext.travelHotelSignals, null, 2)}

Use ONLY the live items above plus stored history below. Do NOT invent any count, hotel percentage, or URL that is not in the items above.`
    : `Use Google Search to find:
1) The latest OFFICIAL pilgrim/darshan count and today's official status.
2) Live travel & hotel proxy signals (special trains, extra buses, flights, highway/toll congestion, and local hotel occupancy) for ${temple.name}.`;

  return `You are a careful, factual pilgrim-rush researcher for Indian temples.
Today in India (IST) is ${dates.today.dateStr} (${dates.today.weekday}).
Tomorrow in India (IST) is ${dates.tomorrow.dateStr} (${dates.tomorrow.weekday}).
The oldest acceptable official count date (3 days ago) is ${dates.minValidDate}.

Target temple:
- Temple: ${temple.name}, ${temple.state}
- Official authority: ${temple.officialBody}

${liveSection}

Recent stored local history for this temple (for tomorrow's prediction ONLY):
- Same weekday last week (${dates.sameWeekdayLastWeek}): ${JSON.stringify(history.sameWeekdayLastWeek)}
- Recent stored days: ${JSON.stringify(history.recent)}

STRICT RULES:
1. Return ONLY a single raw JSON object (no markdown fences, no commentary before or after).
2. "last_count" MUST be an official reported pilgrim/darshan number from ${dates.minValidDate} through ${dates.today.dateStr}. If you do NOT find an official count from the last 3 days, set "last_count": null and "last_date": null. NEVER invent, guess, or reuse older counts.
3. "today_status" must briefly report today's real status: wait time, daily caps/Virtual-Q limits, closures, or suspensions. If no live status update was found, say "No official live status update published today."
4. "source_url" must be the actual URL of the most relevant official bulletin or credible news report from the results (or null if none found).
5. "tomorrow_prediction":
   - "low" and "high": integer crowd range ONLY when anchored to recent stored figures, a fresh official count, same weekday last week, or published daily caps. If no official numeric baseline or cap exists (or yatra is suspended), set "low": null and "high": null. Never invent numeric ranges out of thin air.
   - "rush_level": classify tomorrow's expected crowd pressure as one of "Very High", "High", "Moderate", "Low", or "Suspended" using official updates PLUS travel/hotel proxy signals (trains, buses, flights, highway/toll congestion, hotel occupancy, holiday weekend). Set to null only if there is zero evidence at all.
   - "travel_hotel_signal": one short factual sentence summarizing ONLY the real train/bus/flight/road-toll/hotel occupancy clues found in the last 3 days (or "No major travel or hotel surge reported." if none were found).
   - "basis": short factual explanation combining official updates, stored history/caps/festivals, and travel/hotel pressure.
   - "confidence": exactly "High", "Medium", or "Low".
6. "tip": one plain-language practical tip for pilgrims, MAXIMUM 20 WORDS.

Required JSON format:
{
  "last_count": 72500,
  "last_date": "YYYY-MM-DD",
  "today_status": "Concise wait time, daily cap, or closure status.",
  "source_url": "https://...",
  "tomorrow_prediction": {
    "low": 68000,
    "high": 80000,
    "rush_level": "High",
    "travel_hotel_signal": "Special trains announced and highway traffic heavy; local hotels reporting high weekend occupancy.",
    "basis": "Short factual reason referencing recent figures, weekday pattern, caps, festivals, and travel/hotel signals.",
    "confidence": "High"
  },
  "tip": "Plain-language pilgrim advice in 20 words or fewer."
}`;
}

async function generateWithRetry(ai, params, maxRetries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message ?? "");
      const isTransient = msg.includes("503") || msg.includes("UNAVAILABLE");
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function fetchTempleWithGemini(ai, temple, dates, history) {
  const prompt = buildTemplePrompt(temple, dates, history, null);

  try {
    const response = await generateWithRetry(ai, {
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2,
      },
    });

    const text = response?.text ?? "";
    const parsed = extractJsonObject(text);
    const groundingUrl = extractGroundingUrl(response);
    return normalizeTempleResult(temple, parsed, dates.today.dateStr, groundingUrl);
  } catch (err) {
    const msg = String(err?.message ?? "");
    const isSearchQuotaError =
      msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
    if (!isSearchQuotaError) {
      throw err;
    }

    // Free-tier Gemini keys often restrict the paid googleSearch tool with 429.
    // Fall back to live official RSS + recent Google News RSS (temple + travel/hotel signals) fed into Gemini.
    const liveContext = await fetchLiveGroundingContext(temple);
    const fallbackPrompt = buildTemplePrompt(temple, dates, history, liveContext);
    const response = await generateWithRetry(ai, {
      model: GEMINI_MODEL,
      contents: fallbackPrompt,
      config: {
        temperature: 0.2,
      },
    });

    const text = response?.text ?? "";
    const parsed = extractJsonObject(text);
    const fallbackUrl =
      liveContext.templeUpdates[0]?.link ||
      liveContext.travelHotelSignals[0]?.link ||
      null;
    return normalizeTempleResult(temple, parsed, dates.today.dateStr, fallbackUrl);
  }
}

async function runAiRefresh() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    const err = new Error(
      "GEMINI_API_KEY is not configured in .env. Please add your real Google Gemini API key."
    );
    err.statusCode = 400;
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey });
  const today = getIstDateInfo(0);
  const tomorrow = getIstDateInfo(1);
  const minValidDate = getIstDateInfo(-3).dateStr;
  const sameWeekdayLastWeek = getIstDateInfo(-7).dateStr;

  const dates = { today, tomorrow, minValidDate, sameWeekdayLastWeek };
  const results = [];
  const warnings = [];

  // Process 2 temples at a time for reliability and respectful API pacing.
  for (let i = 0; i < TEMPLES.length; i += 2) {
    const batch = TEMPLES.slice(i, i + 2);
    const batchResults = await Promise.all(
      batch.map(async (temple) => {
        const history = await loadRecentHistoryForTemple(
          temple.id,
          today.dateStr,
          sameWeekdayLastWeek
        );
        try {
          return await fetchTempleWithGemini(ai, temple, dates, history);
        } catch (err) {
          const safeMsg = redactSecrets(err.message);
          warnings.push(`${temple.name}: ${safeMsg}`);
          return normalizeTempleResult(
            temple,
            {
              last_count: null,
              last_date: null,
              today_status: "Status refresh failed — please review before approving.",
              source_url: null,
              tomorrow_prediction: {
                low: null,
                high: null,
                basis: "Refresh error for this temple.",
                confidence: "Low",
              },
              tip: "Check the official temple website for live darshan timings before travel.",
            },
            today.dateStr,
            null
          );
        }
      })
    );
    results.push(...batchResults);
  }

  const payload = {
    generated_at: new Date().toISOString(),
    report_date: today.dateStr,
    tomorrow_date: tomorrow.dateStr,
    tomorrow_weekday: tomorrow.weekday,
    model: GEMINI_MODEL,
    is_sample: false,
    summary: computeBusiestSummary(results, tomorrow),
    temples: results,
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  await writeJsonAtomic(DRAFT_PATH, payload);
  await writeJsonAtomic(path.join(HISTORY_DIR, `${today.dateStr}.json`), payload);

  return payload;
}

// ---------------------------------------------------------------------------
// Admin HTML renderer
// ---------------------------------------------------------------------------

function renderUnauthorizedHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Admin Access Required — Temple Rush</title>
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <main class="container admin-wrap">
    <section class="admin-panel">
      <h1>Admin Access Required</h1>
      <p class="muted">A valid <code>token</code> query parameter matching your <code>ADMIN_TOKEN</code> setting is required to view this page.</p>
      <p><a class="btn btn-outline" href="/">Back to Temple Rush Today</a></p>
    </section>
  </main>
</body>
</html>`;
}

function renderAdminHtml(draft, latest, token) {
  const hasDraft = Boolean(draft && Array.isArray(draft.temples));
  const isAlreadyPublished =
    hasDraft &&
    latest &&
    draft.generated_at &&
    latest.generated_at === draft.generated_at;

  const cardsHtml = hasDraft
    ? draft.temples
        .map((t) => {
          const lastReported =
            typeof t.last_count === "number"
              ? `${formatIndianNumber(t.last_count)}${t.last_date ? ` (${escapeHtml(t.last_date)})` : ""}`
              : `<span class="not-published">Not published</span>`;

          const hasRange =
            typeof t.tomorrow_prediction?.low === "number" &&
            typeof t.tomorrow_prediction?.high === "number";
          const rushLevel = t.tomorrow_prediction?.rush_level;
          const predRange = hasRange
            ? `${formatIndianNumber(t.tomorrow_prediction.low)} – ${formatIndianNumber(
                t.tomorrow_prediction.high
              )}${rushLevel ? ` (${escapeHtml(rushLevel)})` : ""}`
            : rushLevel
              ? `${escapeHtml(rushLevel === "Suspended" ? "Yatra Suspended" : `${rushLevel} Rush`)}`
              : `<span class="not-published">Unavailable</span>`;

          const travelSignalHtml = t.tomorrow_prediction?.travel_hotel_signal
            ? `<p class="signal-text"><strong>Travel &amp; Hotel Signal:</strong> ${escapeHtml(
                t.tomorrow_prediction.travel_hotel_signal
              )}</p>`
            : "";

          const confidence = escapeHtml(t.tomorrow_prediction?.confidence || "Low");
          const confClass = `badge-${confidence.toLowerCase()}`;
          const sourceHtml = t.source_url
            ? `<a href="${escapeHtml(t.source_url)}" target="_blank" rel="noopener noreferrer" class="source-link">Source &#8599;</a>`
            : `<span class="muted">No source link</span>`;

          return `
            <article class="temple-card">
              <div class="card-header">
                <div>
                  <h2>${escapeHtml(t.name)}</h2>
                  <p class="state-label">${escapeHtml(t.state)}</p>
                </div>
                <span class="badge ${confClass}">${confidence}</span>
              </div>
              <div class="metric-row">
                <span class="metric-label">Last reported</span>
                <span class="metric-value">${lastReported}</span>
              </div>
              <div class="info-block">
                <span class="metric-label">Today</span>
                <p>${escapeHtml(t.today_status)}</p>
              </div>
              <div class="info-block prediction-box">
                <div class="prediction-head">
                  <span class="metric-label">Tomorrow predicted</span>
                  <span class="estimate-tag">estimate, not official</span>
                </div>
                <p class="prediction-range">${predRange}</p>
                ${travelSignalHtml}
                <p class="basis-text">${escapeHtml(t.tomorrow_prediction?.basis || "")}</p>
              </div>
              <p class="tip-text"><strong>Tip:</strong> ${escapeHtml(t.tip)}</p>
              <div class="card-footer">${sourceHtml}</div>
            </article>
          `;
        })
        .join("")
    : `<p class="muted">No draft found yet in <code>data/draft.json</code>. Click <strong>Refresh with Gemini AI</strong> to generate one.</p>`;

  const warningsHtml =
    Array.isArray(draft?.warnings) && draft.warnings.length > 0
      ? `<div class="alert-banner alert-warn"><strong>Refresh warnings:</strong><ul>${draft.warnings
          .map((w) => `<li>${escapeHtml(w)}</li>`)
          .join("")}</ul></div>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Admin Review — Temple Rush</title>
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">&#9788;</span>
        <div>
          <h1>Temple Rush — Admin Review</h1>
          <p class="subtitle">Review <code>data/draft.json</code> before publishing it to the public dashboard.</p>
        </div>
      </div>
      <a class="btn btn-outline" href="/">View Public Page</a>
    </div>
  </header>

  <main class="container">
    <section class="admin-toolbar">
      <div class="admin-meta">
        <div><strong>Draft generated:</strong> ${escapeHtml(draft?.generated_at || "None")}</div>
        <div><strong>Currently live:</strong> ${escapeHtml(latest?.generated_at || "None")}</div>
        <div><strong>Status:</strong> ${
          isAlreadyPublished
            ? '<span class="status-pill status-live">Draft matches live site</span>'
            : '<span class="status-pill status-pending">Pending approval</span>'
        }</div>
      </div>
      <div class="admin-actions">
        <button id="refreshBtn" class="btn btn-outline" type="button">Refresh Draft with Gemini AI</button>
        <button id="approveBtn" class="btn btn-gold" type="button" ${hasDraft ? "" : "disabled"}>Approve &amp; Publish</button>
      </div>
    </section>

    <div id="statusMessage" class="alert-banner" style="display:none;" role="status"></div>
    ${warningsHtml}

    ${
      hasDraft && draft.summary
        ? `<section class="summary-banner"><p>${escapeHtml(draft.summary)}</p></section>`
        : ""
    }

    <section class="cards-grid" aria-label="Draft temple preview">
      ${cardsHtml}
    </section>
  </main>

  <script>
    const ADMIN_TOKEN = ${JSON.stringify(token)};
    const statusBox = document.getElementById("statusMessage");
    const approveBtn = document.getElementById("approveBtn");
    const refreshBtn = document.getElementById("refreshBtn");

    function showStatus(text, type) {
      statusBox.textContent = text;
      statusBox.className = "alert-banner " + (type === "error" ? "alert-error" : "alert-success");
      statusBox.style.display = "block";
    }

    if (approveBtn) {
      approveBtn.addEventListener("click", async () => {
        approveBtn.disabled = true;
        approveBtn.textContent = "Publishing...";
        try {
          const res = await fetch("/api/approve", {
            method: "POST",
            headers: { "x-admin-token": ADMIN_TOKEN }
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Approval failed");
          showStatus("Approved! data/draft.json is now live on the public page.", "success");
          setTimeout(() => window.location.reload(), 900);
        } catch (err) {
          showStatus(err.message, "error");
          approveBtn.disabled = false;
          approveBtn.textContent = "Approve & Publish";
        }
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.textContent = "Fetching with Gemini...";
        showStatus("Querying Google Gemini with Search grounding for all 6 temples. This usually takes 10–25 seconds...", "success");
        try {
          const res = await fetch("/api/refresh", {
            method: "POST",
            headers: { "x-admin-token": ADMIN_TOKEN }
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Refresh failed");
          showStatus("Fresh draft saved! Reloading preview...", "success");
          setTimeout(() => window.location.reload(), 700);
        } catch (err) {
          showStatus(err.message, "error");
          refreshBtn.disabled = false;
          refreshBtn.textContent = "Refresh Draft with Gemini AI";
        }
      });
    }
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Express application & routes
// ---------------------------------------------------------------------------

async function readJsonWithFallback(primaryPath, fallbackPath) {
  const primary = await readJsonFile(primaryPath);
  if (primary !== null) return primary;
  return readJsonFile(fallbackPath);
}

async function resolvePublicAsset(filename) {
  const primary = path.join(PUBLIC_DIR, filename);
  try {
    await fs.access(primary);
    return primary;
  } catch {
    return path.join(__dirname, filename);
  }
}

const app = express();
app.disable("x-powered-by");
app.use(express.json());

// Static public assets (supports both public/ folder and flat root uploads safely)
app.use(express.static(PUBLIC_DIR));
for (const asset of ["index.html", "styles.css", "app.js"]) {
  app.get(`/${asset}`, async (_req, res) => {
    res.sendFile(await resolvePublicAsset(asset));
  });
}

// Health check for Azure App Service / Render
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// Public API: reads ONLY data/latest.json (or root latest.json fallback)
app.get("/api/latest", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const latest = await readJsonWithFallback(
      LATEST_PATH,
      path.join(__dirname, "latest.json")
    );
    if (!latest) {
      return res.status(404).json({
        error: "No published temple data available yet.",
      });
    }
    return res.json(latest);
  } catch (err) {
    console.error("Error reading latest.json:", redactSecrets(err.message));
    return res.status(500).json({ error: "Unable to load temple data." });
  }
});

// Protected AI refresh: writes data/draft.json + data/history/YYYY-MM-DD.json
app.post("/api/refresh", async (req, res) => {
  const token = getHeaderToken(req);
  if (!isValidAdminToken(token)) {
    return res.status(401).json({ error: "Unauthorized: invalid or missing admin token." });
  }

  try {
    const draft = await runAiRefresh();
    return res.json({
      ok: true,
      message: "Draft updated and archived to history.",
      generated_at: draft.generated_at,
      report_date: draft.report_date,
      temples_count: draft.temples.length,
      warnings: draft.warnings || [],
    });
  } catch (err) {
    const safeMsg = redactSecrets(err.message);
    console.error("Refresh failed:", safeMsg);
    return res.status(err.statusCode || 500).json({ error: safeMsg });
  }
});

// Admin preview page: GET /admin?token=...
app.get("/admin", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
  if (!isValidAdminToken(token)) {
    return res.status(401).send(renderUnauthorizedHtml());
  }

  try {
    const [draft, latest] = await Promise.all([
      readJsonWithFallback(DRAFT_PATH, path.join(__dirname, "draft.json")),
      readJsonWithFallback(LATEST_PATH, path.join(__dirname, "latest.json")),
    ]);
    return res.send(renderAdminHtml(draft, latest, token));
  } catch (err) {
    console.error("Admin render failed:", redactSecrets(err.message));
    return res.status(500).send("Unable to load draft data.");
  }
});

// Approve draft: copies data/draft.json -> data/latest.json
app.post("/api/approve", async (req, res) => {
  const token =
    getHeaderToken(req) ||
    (typeof req.query.token === "string" ? req.query.token.trim() : "");
  if (!isValidAdminToken(token)) {
    return res.status(401).json({ error: "Unauthorized: invalid or missing admin token." });
  }

  try {
    const draft = await readJsonWithFallback(
      DRAFT_PATH,
      path.join(__dirname, "draft.json")
    );
    if (!draft || !Array.isArray(draft.temples)) {
      return res.status(404).json({ error: "No valid draft.json found to approve." });
    }
    await writeJsonAtomic(LATEST_PATH, draft);
    return res.json({
      ok: true,
      message: "Draft approved and published to data/latest.json.",
      published_at: draft.generated_at,
    });
  } catch (err) {
    console.error("Approve failed:", redactSecrets(err.message));
    return res.status(500).json({ error: "Failed to publish draft." });
  }
});

// Fallback for GET /
app.get("/", async (_req, res) => {
  res.sendFile(await resolvePublicAsset("index.html"));
});

app.listen(PORT, () => {
  console.log(`Temple Rush is running on http://localhost:${PORT}`);
});
