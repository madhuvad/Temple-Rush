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
const CALENDAR_PATH = path.join(DATA_DIR, "calendar.json");
const PUBLIC_DIR = path.join(__dirname, "public");

const TEMPLES = [
  {
    id: "tirumala",
    name: "Tirumala (Tirupati)",
    state: "Andhra Pradesh",
    officialBody: "Tirumala Tirupati Devasthanams (TTD)",
    officialFeeds: ["https://news.tirumala.org/feed/"],
    searchQueries: [
      { q: "Tirumala TTD darshan wait devotees lakh OR thousand", lang: "en" },
      { q: "Tirumala pilgrims darshan TTD ANI OR NDTV OR TOI", lang: "en" },
      { q: "తిరుమల భక్తులు దర్శనం టీటీడీ", lang: "te" },
    ],
    travelHotelQueries: [
      { q: "Tirupati special trains APSRTC buses rush", lang: "en" },
      { q: "Tirupati hotels occupancy traffic jam pilgrims", lang: "en" },
    ],
  },
  {
    id: "sabarimala",
    name: "Sabarimala",
    state: "Kerala",
    officialBody: "Travancore Devaswom Board & Kerala Police Virtual-Q",
    officialFeeds: [],
    searchQueries: [
      { q: "Sabarimala pilgrims lakh OR thousand NDTV OR Manorama OR Mathrubhumi", lang: "en" },
      { q: "Sabarimala Virtual Q darshan spot booking rush", lang: "en" },
      { q: "ശബരിമല തീർത്ഥാടകർ ദർശനം", lang: "ml" },
    ],
    travelHotelQueries: [
      { q: "Sabarimala special trains KSRTC buses", lang: "en" },
      { q: "Nilakkal Pamba Sabarimala traffic rush", lang: "en" },
    ],
  },
  {
    id: "vaishno-devi",
    name: "Vaishno Devi",
    state: "Jammu & Kashmir",
    officialBody: "Shri Mata Vaishno Devi Shrine Board (SMVDSB)",
    officialFeeds: [],
    searchQueries: [
      { q: "Vaishno Devi yatra pilgrims lakh OR thousand OR suspended ANI OR NDTV", lang: "en" },
      { q: "Mata Vaishno Devi yatra Katra today", lang: "en" },
      { q: "वैष्णो देवी यात्रा श्रद्धालु कटरा", lang: "hi" },
    ],
    travelHotelQueries: [
      { q: "Katra special trains Vaishno Devi rush OR evacuate", lang: "en" },
      { q: "Katra Jammu highway traffic hotels", lang: "en" },
    ],
  },
  {
    id: "kashi-vishwanath",
    name: "Kashi Vishwanath",
    state: "Uttar Pradesh",
    officialBody: "Shri Kashi Vishwanath Temple Trust (SKVT)",
    officialFeeds: [],
    searchQueries: [
      { q: "काशी विश्वनाथ श्रद्धालु OR भक्त OR दर्शन लाख OR हजार", lang: "hi" },
      { q: "काशी विश्वनाथ मंदिर सुगम दर्शन भीड़", lang: "hi" },
      { q: "Kashi Vishwanath devotees darshan crowd News18 OR ANI OR NDTV", lang: "en" },
    ],
    travelHotelQueries: [
      { q: "Varanasi special trains flights traffic hotels rush", lang: "en" },
      { q: "वाराणसी होटल भीड़ ट्रैफिक जाम श्रद्धालु", lang: "hi" },
    ],
  },
  {
    id: "shirdi-sai-baba",
    name: "Shirdi Sai Baba",
    state: "Maharashtra",
    officialBody: "Shri Saibaba Sansthan Trust, Shirdi (SSST)",
    officialFeeds: [],
    searchQueries: [
      { q: "शिर्डी साईबाबा भाविक OR दर्शन गर्दी", lang: "mr" },
      { q: "शिरडी साईं बाबा भक्त OR दर्शन भीड़ लाख OR हजार", lang: "hi" },
      { q: "Shirdi Sai Baba devotees darshan rush", lang: "en" },
    ],
    travelHotelQueries: [
      { q: "Shirdi special trains flights MSRTC buses hotels", lang: "en" },
      { q: "शिर्डी भाविक गर्दी हॉटेल वाहतूक", lang: "mr" },
    ],
  },
  {
    id: "ram-mandir",
    name: "Ram Mandir (Ayodhya)",
    state: "Uttar Pradesh",
    officialBody: "Shri Ram Janmabhoomi Teerth Kshetra Trust",
    officialFeeds: [],
    searchQueries: [
      { q: "अयोध्या राम मंदिर श्रद्धालु OR भक्त दर्शन लाख OR हजार", lang: "hi" },
      { q: "Ayodhya Ram Mandir devotees darshan crowd News18 OR ANI OR NDTV", lang: "en" },
      { q: "अयोध्या रामलला दर्शन भीड़ व्यवस्था", lang: "hi" },
    ],
    travelHotelQueries: [
      { q: "Ayodhya special trains flights UPSRTC buses hotels", lang: "en" },
      { q: "अयोध्या होटल फुल ट्रैफिक श्रद्धालु भीड़", lang: "hi" },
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

function parseDateToIstString(rawDate) {
  if (typeof rawDate !== "string") return null;
  const trimmed = rawDate.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(parsed);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function isWithinLast3Days(dateStr, todayStr) {
  if (!dateStr) return false;
  const age = daysBetweenDateStrings(dateStr, todayStr);
  return age !== null && age >= 0 && age <= 3;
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

async function loadCalendar() {
  const primary = await readJsonFile(CALENDAR_PATH);
  if (primary) return primary;
  return readJsonFile(path.join(__dirname, "calendar.json"));
}

function getTempleCalendarInfo(calendarDoc, templeId, todayStr, tomorrowStr) {
  const entry = calendarDoc?.temples?.[templeId] || {};
  const closures = Array.isArray(entry.closures) ? entry.closures : [];
  const specialDays = Array.isArray(entry.special_days) ? entry.special_days : [];

  const tomorrowClosure =
    closures.find(
      (c) =>
        typeof c?.closed_from === "string" &&
        typeof c?.closed_to === "string" &&
        tomorrowStr >= c.closed_from &&
        tomorrowStr <= c.closed_to
    ) || null;

  const upcomingSpecialDays = specialDays.filter((s) => {
    if (typeof s?.date !== "string") return false;
    const diff = daysBetweenDateStrings(todayStr, s.date);
    return diff !== null && diff >= 0 && diff <= 21;
  });

  const dailyCap =
    typeof entry.daily_cap === "number" && Number.isFinite(entry.daily_cap) && entry.daily_cap > 0
      ? Math.round(entry.daily_cap)
      : null;

  return {
    dailyCap,
    capLabel: typeof entry.cap_label === "string" ? entry.cap_label : null,
    tomorrowClosure,
    upcomingSpecialDays,
    closures,
  };
}

function computeBusiestSummary(temples, tomorrowInfo) {
  let busiest = null;
  let busiestScore = -1;
  const closedNotes = [];

  for (const temple of temples) {
    if (temple.tomorrow_prediction?.is_closed) {
      const notice = temple.tomorrow_prediction.closed_notice || "Closed";
      closedNotes.push(`${temple.name} is ${notice.charAt(0).toLowerCase()}${notice.slice(1)}`);
      continue;
    }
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

  let mainText = busiest
    ? `Tomorrow (${tomorrowInfo.weekday}), ${busiest.name} is expected to be the busiest temple at an estimated ${formatIndianNumber(
        busiest.tomorrow_prediction.low
      )}–${formatIndianNumber(busiest.tomorrow_prediction.high)} pilgrims (estimate, not official).`
    : `Crowd estimates for ${tomorrowInfo.weekday} (${tomorrowInfo.dateStr}) are currently being updated.`;

  if (closedNotes.length > 0) {
    mainText += ` ${closedNotes.join("; ")}.`;
  }

  return mainText;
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

function normalizeTravelHotelSignal(rawSig, todayStr) {
  if (!rawSig || typeof rawSig !== "object") return null;
  const text =
    typeof rawSig.text === "string" ? rawSig.text.trim().slice(0, 220) : "";
  if (
    !text ||
    /^no\s+(major\s+)?(travel|hotel|surge|data|update)/i.test(text) ||
    /^(none|n\/a|not\s+published|unavailable)\.?$/i.test(text)
  ) {
    return null;
  }

  const sourceTitle =
    typeof rawSig.source_title === "string"
      ? rawSig.source_title.trim().slice(0, 220)
      : "";
  const sourceUrl = sanitizeUrl(rawSig.source_url);
  const sourceDate = parseDateToIstString(rawSig.source_date);

  if (!sourceTitle || !sourceUrl || !isWithinLast3Days(sourceDate, todayStr)) {
    return null;
  }

  return {
    text,
    source_title: sourceTitle,
    source_url: sourceUrl,
    source_date: sourceDate,
  };
}

function normalizeTempleResult(
  temple,
  raw,
  todayStr,
  liveItems = [],
  history = null,
  calendarInfo = null
) {
  // 1. Resolve and strictly validate source_date, source_title, source_url
  let sourceUrl = sanitizeUrl(raw?.source_url);
  let sourceTitle =
    typeof raw?.source_title === "string" && raw.source_title.trim()
      ? raw.source_title.trim().slice(0, 220)
      : null;
  let sourceDate = parseDateToIstString(raw?.source_date);

  // If the URL matches a live RSS item we fetched, backfill missing title/date
  // from the actual RSS metadata (never overriding a stale date to look fresh).
  if (sourceUrl && Array.isArray(liveItems) && liveItems.length > 0) {
    const matched = liveItems.find((item) => item.link === sourceUrl);
    if (matched) {
      if (!sourceTitle) sourceTitle = matched.title;
      if (!sourceDate) sourceDate = matched.published_date;
    }
  }

  const sourceFresh = Boolean(sourceDate && isWithinLast3Days(sourceDate, todayStr));
  const sourceStale = Boolean(sourceDate && !sourceFresh);

  // 2. Enforce strict 3-day server rejection on count & status
  let lastCount = null;
  let lastDate = null;
  let lastDateExact = false;
  let todayStatus = "Not published";
  let tip = "Check official temple channels before planning your visit.";

  if (sourceFresh) {
    const candidateCount =
      typeof raw?.last_count === "number" &&
      Number.isFinite(raw.last_count) &&
      raw.last_count > 0
        ? Math.round(raw.last_count)
        : null;
    const candidateDate = parseDateToIstString(raw?.last_date);
    const modelMarkedExact = raw?.last_date_exact === true;

    if (candidateCount !== null) {
      if (candidateDate && isWithinLast3Days(candidateDate, todayStr)) {
        lastCount = candidateCount;
        lastDate = candidateDate;
        lastDateExact = modelMarkedExact;
      } else if (!candidateDate && sourceDate) {
        // Count day unclear -> fall back to article report date, labeled "reported on <date>"
        lastCount = candidateCount;
        lastDate = sourceDate;
        lastDateExact = false;
      }
    }

    if (typeof raw?.today_status === "string" && raw.today_status.trim()) {
      const cleaned = raw.today_status.trim().slice(0, 220);
      todayStatus = /^no\s+official\s+live\s+status/i.test(cleaned)
        ? "Not published"
        : cleaned;
    }

    const candidateTip = trimToMaxWords(raw?.tip, 20);
    if (candidateTip) {
      tip = candidateTip;
    }
  } else {
    // Reject stale/undated figures and status; keep source_date/source_title
    // on the record so the Admin page can highlight stale sources in red.
    if (!sourceStale) {
      sourceUrl = null;
      sourceTitle = null;
      sourceDate = null;
    }
  }

  // 3. Check calendar closure for tomorrow FIRST
  const tomorrowClosure = calendarInfo?.tomorrowClosure || null;
  const isClosedTomorrow = Boolean(tomorrowClosure);
  const closedNotice = isClosedTomorrow
    ? `Closed — reopens ${tomorrowClosure.reopens || "soon"}`
    : null;

  // Validate tomorrow prediction range (blocked if closed tomorrow OR no real count anchor)
  const hasHistoricalCount = Boolean(
    history?.sameWeekdayLastWeek?.last_count ||
      (Array.isArray(history?.recent) &&
        history.recent.some((r) => typeof r?.last_count === "number" && r.last_count > 0))
  );
  const hasNumericAnchor = lastCount !== null || hasHistoricalCount;

  let low =
    !isClosedTomorrow &&
    sourceFresh &&
    hasNumericAnchor &&
    typeof raw?.tomorrow_prediction?.low === "number" &&
    Number.isFinite(raw.tomorrow_prediction.low) &&
    raw.tomorrow_prediction.low >= 0
      ? Math.round(raw.tomorrow_prediction.low)
      : null;

  let high =
    !isClosedTomorrow &&
    sourceFresh &&
    hasNumericAnchor &&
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

  // 4. Deterministic confidence rules (server-enforced):
  // - Any temple with last_count === null MUST be "Low"
  // - "High" = official shrine-board daily count dated today (0) or yesterday (1)
  // - "Medium" = official count 2-3 days old OR TV/news reported count within 3 days
  // - "Low" = everything else
  const rawCountType = String(raw?.count_source_type ?? "").trim().toLowerCase();
  const countSourceType =
    lastCount !== null
      ? rawCountType === "tv_news"
        ? "tv_news"
        : "official"
      : null;

  let confidence = "Low";
  if (lastCount !== null && lastDate && sourceFresh) {
    const countAge = daysBetweenDateStrings(lastDate, todayStr);
    if (countSourceType === "official" && (countAge === 0 || countAge === 1)) {
      confidence = "High";
    } else if (countAge !== null && countAge >= 0 && countAge <= 3) {
      confidence = "Medium";
    }
  }

  // 5. Known daily cap check (flags on admin page if exceeded)
  const dailyCap = calendarInfo?.dailyCap ?? null;
  const capWarning =
    typeof lastCount === "number" && typeof dailyCap === "number" && lastCount > dailyCap
      ? {
          count: lastCount,
          daily_cap: dailyCap,
          cap_label: calendarInfo?.capLabel || null,
        }
      : null;

  const rawRush = String(raw?.tomorrow_prediction?.rush_level ?? "").trim();
  const rushLevel =
    !isClosedTomorrow &&
    sourceFresh &&
    ["Very High", "High", "Moderate", "Low", "Suspended"].includes(rawRush)
      ? rawRush
      : null;

  // 6. Only keep Travel & Hotel Signal if it has its own valid dated source within 3 days
  const travelHotelSignal = normalizeTravelHotelSignal(
    raw?.tomorrow_prediction?.travel_hotel_signal,
    todayStr
  );

  // If closed tomorrow per calendar.json, override basis and tip directly from the calendar
  if (isClosedTomorrow && tomorrowClosure.tip) {
    tip = trimToMaxWords(tomorrowClosure.tip, 20);
  }

  const basis = isClosedTomorrow
    ? tomorrowClosure.reason || "Scheduled temple closure per temple calendar."
    : sourceFresh &&
        typeof raw?.tomorrow_prediction?.basis === "string" &&
        raw.tomorrow_prediction.basis.trim()
      ? raw.tomorrow_prediction.basis.trim().slice(0, 220)
      : sourceStale
        ? `Source rejected on server because source_date (${sourceDate}) is older than 3 days.`
        : "No official source published within the last 3 days.";

  return {
    id: temple.id,
    name: temple.name,
    state: temple.state,
    last_count: lastCount,
    last_date: lastDate,
    last_date_exact: lastCount !== null ? lastDateExact : false,
    count_source_type: countSourceType,
    cap_warning: capWarning,
    today_status: todayStatus,
    source_url: sourceUrl,
    source_title: sourceTitle,
    source_date: sourceDate,
    source_stale: sourceStale,
    tomorrow_prediction: {
      is_closed: isClosedTomorrow,
      closed_notice: closedNotice,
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

async function fetchRssItems(url, todayStr, maxItems = 6) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "TempleRushDashboard/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const matches = [...xml.matchAll(/<item>[\s\S]*?<\/item>/gi)].slice(0, maxItems * 2);
    const items = [];
    for (const m of matches) {
      const block = m[0];
      const rawTitle = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i) || [])[1];
      const rawLink = (block.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i) || [])[1];
      const rawPub = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1];
      const rawDesc = (block.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i) || [])[1];
      const title = decodeXmlEntities(rawTitle).slice(0, 220);
      const link = sanitizeUrl(decodeXmlEntities(rawLink));
      const pubDateRaw = decodeXmlEntities(rawPub);
      const publishedDate = parseDateToIstString(pubDateRaw);
      const summary = decodeXmlEntities(rawDesc).slice(0, 280);

      // Strictly discard any article without a valid publication date within the last 3 days (IST)
      if (!title || !link || !isWithinLast3Days(publishedDate, todayStr)) {
        continue;
      }

      items.push({
        title,
        published_date: publishedDate,
        link,
        summary,
      });
      if (items.length >= maxItems) break;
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

function buildGoogleNewsRssUrl(entry) {
  const q = typeof entry === "string" ? entry : entry.q;
  const lang = typeof entry === "string" ? "en" : entry.lang || "en";
  const langMap = {
    en: { hl: "en-IN", ceid: "IN:en" },
    hi: { hl: "hi", ceid: "IN:hi" },
    mr: { hl: "mr", ceid: "IN:mr" },
    te: { hl: "te", ceid: "IN:te" },
    ml: { hl: "ml", ceid: "IN:ml" },
  };
  const cfg = langMap[lang] || langMap.en;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(
    `${q} when:3d`
  )}&hl=${cfg.hl}&gl=IN&ceid=${cfg.ceid}`;
}

async function fetchLiveGroundingContext(temple, todayStr) {
  const templeUrls = [...(temple.officialFeeds || [])];
  for (const query of temple.searchQueries || []) {
    templeUrls.push(buildGoogleNewsRssUrl(query));
  }

  const proxyUrls = [];
  for (const query of temple.travelHotelQueries || []) {
    proxyUrls.push(buildGoogleNewsRssUrl(query));
  }

  const [templeResults, proxyResults] = await Promise.all([
    Promise.all(templeUrls.map((u) => fetchRssItems(u, todayStr, 5))),
    Promise.all(proxyUrls.map((u) => fetchRssItems(u, todayStr, 4))),
  ]);

  return {
    templeUpdates: deduplicateItems(templeResults, 10),
    travelHotelSignals: deduplicateItems(proxyResults, 6),
  };
}

function buildTemplePrompt(
  temple,
  dates,
  history,
  liveContext = null,
  calendarInfo = null
) {
  const currentYear = dates.today.dateStr.slice(0, 4);
  const liveSection = liveContext
    ? `Live official bulletins & temple news published in the last 3 days (${dates.minValidDate} to ${dates.today.dateStr}):
${JSON.stringify(liveContext.templeUpdates, null, 2)}

Live travel & hotel news published in the last 3 days (${dates.minValidDate} to ${dates.today.dateStr}):
${JSON.stringify(liveContext.travelHotelSignals, null, 2)}

Use ONLY the live items above plus stored history and temple calendar below. Do NOT invent any count, quote, date, title, or URL that is not explicitly present in the items above.`
    : `Use Google Search to find ONLY sources published between ${dates.minValidDate} and ${dates.today.dateStr} (last 3 days).`;

  const calendarSection = `Temple calendar (data/calendar.json):
- Tomorrow (${dates.tomorrow.dateStr}) scheduled closure: ${JSON.stringify(calendarInfo?.tomorrowClosure || null)}
- Upcoming special days / festivals: ${JSON.stringify(calendarInfo?.upcomingSpecialDays || [])}
- Known daily cap: ${calendarInfo?.dailyCap ? `${calendarInfo.dailyCap} (${calendarInfo.capLabel || "official cap"})` : "none listed"}`;

  return `You are a strict, factual pilgrim-rush researcher for Indian temples.
Today's date (Asia/Kolkata): ${dates.today.dateStr} (${dates.today.weekday}).
Tomorrow's date (Asia/Kolkata): ${dates.tomorrow.dateStr} (${dates.tomorrow.weekday}).
Valid 3-day source window: ${dates.minValidDate} through ${dates.today.dateStr}.

Target temple:
- Temple: ${temple.name}, ${temple.state}
- Official authority: ${temple.officialBody}

${calendarSection}

${liveSection}

Recent stored local history for this temple (for tomorrow's prediction ONLY):
- Same weekday last week (${dates.sameWeekdayLastWeek}): ${JSON.stringify(history.sameWeekdayLastWeek)}
- Recent stored days: ${JSON.stringify(history.recent)}

STRICT ACCURACY RULES:
1. Return ONLY a single raw JSON object (no markdown fences, no commentary before or after).
2. FRESHNESS & YEAR CHECK: ONLY use sources published in the last 3 days (${dates.minValidDate} through ${dates.today.dateStr}). STRICTLY IGNORE any article from a previous year (before ${currentYear}), even if it matches the temple name and month.
3. SOURCE FIELDS: Always return "source_date" ("YYYY-MM-DD" of the source's publication date), "source_title" (exact headline of that source), and "source_url". If NO relevant source published within ${dates.minValidDate}..${dates.today.dateStr} exists, set "source_date": null, "source_title": null, "source_url": null, "last_count": null, "last_date": null, and "today_status": "Not published".
4. PILGRIM COUNT ("last_count", "last_date", "last_date_exact", "count_source_type"):
   - Prefer an official shrine-board daily darshan count dated ${dates.minValidDate} through ${dates.today.dateStr} ("count_source_type": "official").
   - If no shrine-board bulletin is available, you MAY use a specific daily pilgrim figure reported in the last 3 days by a major TV channel or national/regional newspaper (e.g., NDTV, News18, ANI, ETV Bharat, Jagran, Amar Ujala, Dainik Bhaskar, Onmanorama, Times of India — e.g., "3 lakh devotees" -> 300000, "1.5 lakh pilgrims" -> 150000) and set "count_source_type": "tv_news".
   - Do NOT use multi-day cumulative totals (like "5.05 lakh in 6 days") as a single-day count.
   - "last_date" MUST be the calendar date the pilgrim count REFERS TO (NOT the article publication date). Set "last_date_exact": true ONLY if the source explicitly states which day the count refers to (e.g., "darshan on 25.12.2026: 83,002"). If the source does NOT clearly state which exact day the count refers to, set "last_date" to the source's publication date and set "last_date_exact": false.
   - If NO single-day figure from ${dates.minValidDate}..${dates.today.dateStr} appears in the sources, set "last_count": null, "last_date": null, "last_date_exact": false, "count_source_type": null. NEVER invent numbers.
5. STRICT PRACTICAL TIPS & ATTRIBUTION (write in clear English even if the source is in Hindi/Marathi/Telugu/Malayalam):
   - Every single claim in "today_status" and "tip" MUST come directly from that dated source ("source_title" / "source_date") OR the Temple Calendar above.
   - NEVER attribute advice or statements to a temple board (e.g., "TTD advises...", "Shrine Board recommends...") UNLESS that exact dated source explicitly says the board stated it.
   - "tip" MUST be strictly practical travel/queue/booking/closure logistics (MAXIMUM 20 WORDS). STRICTLY NO general religious, devotional, or ritual advice (for example, NEVER say "Visit Hanumangarhi first" or "Offer prayers at...").
6. CONFIDENCE RULES (strictly enforced):
   - "High" = official shrine-board daily count ("count_source_type": "official") dated today (${dates.today.dateStr}) or yesterday.
   - "Medium" = official count 2-3 days old OR major TV/news reported daily count within the last 3 days ("count_source_type": "tv_news").
   - "Low" = everything else. ANY temple with "last_count": null MUST have "confidence": "Low".
7. TOMORROW PREDICTION & CALENDAR CHECK:
   - If the Temple Calendar above shows the temple is CLOSED tomorrow (${dates.tomorrow.dateStr}), set "low": null, "high": null, "rush_level": null, and state the closure and reopening time in "basis" and "tip".
   - Otherwise, predict integer "low" and "high" ONLY when anchored to "last_count" (official or TV/news daily figure from last 3 days) or stored history, respecting upcoming special days and known daily caps. Otherwise set "low": null, "high": null.
   - Return "travel_hotel_signal" ONLY if you have a separate, specific travel/transit/hotel article published between ${dates.minValidDate} and ${dates.today.dateStr} with its own "text", "source_title", "source_url", and "source_date". Otherwise set "travel_hotel_signal": null.

Required JSON format:
{
  "last_count": 83002,
  "last_date": "YYYY-MM-DD",
  "last_date_exact": true,
  "count_source_type": "official",
  "today_status": "Factual English status drawn strictly from the dated source, or 'Not published'.",
  "source_url": "https://...",
  "source_title": "Exact headline of the dated source",
  "source_date": "YYYY-MM-DD",
  "tomorrow_prediction": {
    "low": 75000,
    "high": 85000,
    "rush_level": "High",
    "travel_hotel_signal": {
      "text": "Short factual travel/hotel signal strictly from its own dated source.",
      "source_title": "Exact travel/hotel article headline",
      "source_url": "https://...",
      "source_date": "YYYY-MM-DD"
    },
    "basis": "Short factual basis referencing only verified recent counts, history, calendar, caps, or dated sources.",
    "confidence": "High"
  },
  "tip": "Practical logistics tip from the dated source or calendar only, max 20 words."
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

async function fetchTempleWithGemini(ai, temple, dates, history, calendarInfo) {
  const prompt = buildTemplePrompt(temple, dates, history, null, calendarInfo);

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
    if (!parsed.source_url) {
      const groundingUrl = extractGroundingUrl(response);
      if (groundingUrl) parsed.source_url = groundingUrl;
    }
    return normalizeTempleResult(
      temple,
      parsed,
      dates.today.dateStr,
      [],
      history,
      calendarInfo
    );
  } catch (err) {
    const msg = String(err?.message ?? "");
    const isSearchQuotaError =
      msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
    if (!isSearchQuotaError) {
      throw err;
    }

    // Free-tier Gemini keys often restrict the paid googleSearch tool with 429.
    // Fall back to live official RSS + recent Google News RSS (strictly filtered to last 3 days IST).
    const liveContext = await fetchLiveGroundingContext(temple, dates.today.dateStr);
    const fallbackPrompt = buildTemplePrompt(
      temple,
      dates,
      history,
      liveContext,
      calendarInfo
    );
    const response = await generateWithRetry(ai, {
      model: GEMINI_MODEL,
      contents: fallbackPrompt,
      config: {
        temperature: 0.2,
      },
    });

    const text = response?.text ?? "";
    const parsed = extractJsonObject(text);
    const allLiveItems = [
      ...liveContext.templeUpdates,
      ...liveContext.travelHotelSignals,
    ];
    return normalizeTempleResult(
      temple,
      parsed,
      dates.today.dateStr,
      allLiveItems,
      history,
      calendarInfo
    );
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
  const calendarDoc = await loadCalendar();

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
        const calendarInfo = getTempleCalendarInfo(
          calendarDoc,
          temple.id,
          today.dateStr,
          tomorrow.dateStr
        );
        try {
          return await fetchTempleWithGemini(ai, temple, dates, history, calendarInfo);
        } catch (err) {
          const safeMsg = redactSecrets(err.message);
          warnings.push(`${temple.name}: ${safeMsg}`);
          return normalizeTempleResult(
            temple,
            {
              last_count: null,
              last_date: null,
              today_status: "Not published",
              source_url: null,
              source_title: null,
              source_date: null,
              tomorrow_prediction: {
                low: null,
                high: null,
                travel_hotel_signal: null,
                basis: "Refresh error for this temple.",
                confidence: "Low",
              },
              tip: "Check official darshan updates before traveling.",
            },
            today.dateStr,
            [],
            history,
            calendarInfo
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

function renderAdminHtml(draft, latest, token, calendarDoc = null) {
  const hasDraft = Boolean(draft && Array.isArray(draft.temples));
  const todayStr = getIstDateInfo(0).dateStr;
  const tomorrowStr = getIstDateInfo(1).dateStr;
  const isAlreadyPublished =
    hasDraft &&
    latest &&
    draft.generated_at &&
    latest.generated_at === draft.generated_at;

  const cardsHtml = hasDraft
    ? draft.temples
        .map((t) => {
          const sourceDate = t.source_date || null;
          const sourceAge = sourceDate
            ? daysBetweenDateStrings(sourceDate, todayStr)
            : null;
          const sourceIsOlderThan3Days = Boolean(
            t.source_stale ||
              (sourceDate && (sourceAge === null || sourceAge > 3 || sourceAge < 0))
          );

          const lastDateOlderThan3Days = Boolean(
            t.last_date && !isWithinLast3Days(t.last_date, todayStr)
          );

          const calInfo = getTempleCalendarInfo(
            calendarDoc,
            t.id,
            todayStr,
            tomorrowStr
          );
          const capExceeded = Boolean(
            t.cap_warning ||
              (typeof t.last_count === "number" &&
                typeof calInfo.dailyCap === "number" &&
                t.last_count > calInfo.dailyCap)
          );
          const capLimit = t.cap_warning?.daily_cap || calInfo.dailyCap || null;
          const capLabel = t.cap_warning?.cap_label || calInfo.capLabel || null;

          const rawSignal = t.tomorrow_prediction?.travel_hotel_signal;
          const hasDatedSignal = Boolean(
            rawSignal &&
              typeof rawSignal === "object" &&
              rawSignal.text &&
              rawSignal.source_date &&
              rawSignal.source_url
          );
          const signalIsStale = Boolean(
            hasDatedSignal && !isWithinLast3Days(rawSignal.source_date, todayStr)
          );

          const cardAlert =
            sourceIsOlderThan3Days ||
            lastDateOlderThan3Days ||
            signalIsStale ||
            capExceeded;

          const datePrefix = t.last_date_exact === false ? "reported on" : "on";
          const lastReported =
            typeof t.last_count === "number"
              ? `${formatIndianNumber(t.last_count)}${
                  t.last_date
                    ? ` <span class="${lastDateOlderThan3Days ? "stale-inline" : "metric-date"}">(${datePrefix} ${escapeHtml(
                        t.last_date
                      )}${lastDateOlderThan3Days ? " — >3 days old" : ""})</span>`
                    : ""
                }`
              : `<span class="not-published">Not published</span>`;

          const isClosedTomorrow = Boolean(t.tomorrow_prediction?.is_closed);
          const hasRange =
            !isClosedTomorrow &&
            typeof t.tomorrow_prediction?.low === "number" &&
            typeof t.tomorrow_prediction?.high === "number";
          const rushLevel = t.tomorrow_prediction?.rush_level;
          const predRange = isClosedTomorrow
            ? `<span class="closed-notice">${escapeHtml(
                t.tomorrow_prediction?.closed_notice || "Closed"
              )}</span>`
            : hasRange
              ? `${formatIndianNumber(t.tomorrow_prediction.low)} – ${formatIndianNumber(
                  t.tomorrow_prediction.high
                )}${rushLevel ? ` (${escapeHtml(rushLevel)})` : ""}`
              : rushLevel
                ? `${escapeHtml(rushLevel === "Suspended" ? "Yatra Suspended" : `${rushLevel} Rush`)}`
                : `<span class="not-published">Unavailable</span>`;

          const travelSignalHtml = hasDatedSignal
            ? `<p class="signal-text ${signalIsStale ? "stale-box" : ""}">
                <strong>Travel &amp; Hotel Signal:</strong> ${escapeHtml(rawSignal.text)}
                <span class="signal-source">
                  (<a href="${escapeHtml(rawSignal.source_url)}" target="_blank" rel="noopener noreferrer" class="source-link">${escapeHtml(
                    rawSignal.source_title || "Source"
                  )}</a> — <span class="${signalIsStale ? "stale-inline" : ""}">${escapeHtml(
                    rawSignal.source_date
                  )}${signalIsStale ? " — OLDER THAN 3 DAYS" : ""}</span>)
                </span>
              </p>`
            : "";

          const confidence = escapeHtml(t.tomorrow_prediction?.confidence || "Low");
          const confClass = `badge-${confidence.toLowerCase()}`;

          let sourceDateBadgeHtml = `<span class="source-date-pill source-date-none">Source date: None (Not published)</span>`;
          if (sourceDate) {
            sourceDateBadgeHtml = sourceIsOlderThan3Days
              ? `<span class="source-date-pill source-date-stale">Source date: ${escapeHtml(
                  sourceDate
                )} — OLDER THAN 3 DAYS</span>`
              : `<span class="source-date-pill source-date-fresh">Source date: ${escapeHtml(
                  sourceDate
                )}</span>`;
          }

          const capBadgeHtml =
            capExceeded && capLimit
              ? `<span class="source-date-pill source-date-stale">EXCEEDS DAILY CAP: ${formatIndianNumber(
                  t.last_count
                )} &gt; ${formatIndianNumber(capLimit)}${
                  capLabel ? ` (${escapeHtml(capLabel)})` : ""
                } — Check before Approve</span>`
              : "";

          const sourceHtml = t.source_url
            ? `<a href="${escapeHtml(t.source_url)}" target="_blank" rel="noopener noreferrer" class="source-link">${escapeHtml(
                t.source_title || "Source"
              )} &#8599;</a>`
            : `<span class="muted">No source link</span>`;

          return `
            <article class="temple-card ${cardAlert ? "card-stale" : ""}">
              <div class="card-header">
                <div>
                  <h2>${escapeHtml(t.name)}</h2>
                  <p class="state-label">${escapeHtml(t.state)}</p>
                </div>
                <span class="badge ${confClass}">${confidence}</span>
              </div>
              <div class="admin-source-bar">
                ${sourceDateBadgeHtml}
                ${capBadgeHtml}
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
    const [draft, latest, calendarDoc] = await Promise.all([
      readJsonWithFallback(DRAFT_PATH, path.join(__dirname, "draft.json")),
      readJsonWithFallback(LATEST_PATH, path.join(__dirname, "latest.json")),
      loadCalendar(),
    ]);
    return res.send(renderAdminHtml(draft, latest, token, calendarDoc));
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
