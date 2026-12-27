const indianFormatter = new Intl.NumberFormat("en-IN");

function formatIndianNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return indianFormatter.format(Math.round(value));
}

function formatDateLabel(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

function formatTimestamp(isoStr) {
  if (!isoStr) return "Not updated yet";
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(dt) + " IST";
}

function buildFallbackSummary(data) {
  const temples = Array.isArray(data?.temples) ? data.temples : [];
  let busiest = null;
  let bestMid = -1;

  for (const t of temples) {
    const low = t?.tomorrow_prediction?.low;
    const high = t?.tomorrow_prediction?.high;
    if (typeof low === "number" && typeof high === "number") {
      const mid = (low + high) / 2;
      if (mid > bestMid) {
        bestMid = mid;
        busiest = t;
      }
    }
  }

  if (!busiest) {
    return "Tomorrow's busiest temple estimate is currently unavailable.";
  }

  const lowStr = formatIndianNumber(busiest.tomorrow_prediction.low);
  const highStr = formatIndianNumber(busiest.tomorrow_prediction.high);
  return `Tomorrow, ${busiest.name} is expected to be the busiest temple at ${lowStr}–${highStr} pilgrims (estimate, not official).`;
}

function createElement(tag, className, textContent) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (textContent !== undefined) el.textContent = textContent;
  return el;
}

function renderTempleCard(temple) {
  const card = createElement("article", "temple-card");

  // Header: temple name, state, confidence badge
  const header = createElement("div", "card-header");
  const titleWrap = createElement("div");
  titleWrap.appendChild(createElement("h2", "", temple.name || "Temple"));
  titleWrap.appendChild(createElement("p", "state-label", temple.state || ""));

  const confidence = ["High", "Medium", "Low"].includes(
    temple?.tomorrow_prediction?.confidence
  )
    ? temple.tomorrow_prediction.confidence
    : "Low";
  const badge = createElement(
    "span",
    `badge badge-${confidence.toLowerCase()}`,
    `${confidence} confidence`
  );

  header.appendChild(titleWrap);
  header.appendChild(badge);
  card.appendChild(header);

  // Last reported (number + date) OR "Not published"
  const lastRow = createElement("div", "metric-row");
  lastRow.appendChild(createElement("span", "metric-label", "Last reported"));

  const lastValue = createElement("div", "metric-value");
  const formattedCount = formatIndianNumber(temple.last_count);
  if (formattedCount !== null) {
    lastValue.appendChild(document.createTextNode(formattedCount));
    const dateLabel = formatDateLabel(temple.last_date);
    if (dateLabel) {
      const prefix = temple.last_date_exact === false ? "reported on" : "on";
      lastValue.appendChild(
        createElement("span", "metric-date", `${prefix} ${dateLabel}`)
      );
    }
    if (temple.count_source_type === "tv_news") {
      lastValue.appendChild(
        createElement("span", "count-tag", "TV / News report")
      );
    } else if (temple.count_source_type === "official") {
      lastValue.appendChild(createElement("span", "count-tag", "Official"));
    }
  } else {
    lastValue.appendChild(createElement("span", "not-published", "Not published"));
  }
  lastRow.appendChild(lastValue);
  card.appendChild(lastRow);

  // Today status
  const todayBlock = createElement("div", "info-block");
  todayBlock.appendChild(createElement("span", "metric-label", "Today"));
  todayBlock.appendChild(
    createElement(
      "p",
      "",
      temple.today_status || "No official status update available."
    )
  );
  card.appendChild(todayBlock);

  // Tomorrow predicted range (always labeled "estimate, not official")
  const predBlock = createElement("div", "info-block prediction-box");
  const predHead = createElement("div", "prediction-head");
  predHead.appendChild(createElement("span", "metric-label", "Tomorrow predicted"));
  predHead.appendChild(createElement("span", "estimate-tag", "estimate, not official"));
  predBlock.appendChild(predHead);

  const isClosedTomorrow = Boolean(temple?.tomorrow_prediction?.is_closed);
  const lowStr = formatIndianNumber(temple?.tomorrow_prediction?.low);
  const highStr = formatIndianNumber(temple?.tomorrow_prediction?.high);
  const rushLevel = temple?.tomorrow_prediction?.rush_level;
  let rangeText = "Estimate unavailable";
  if (isClosedTomorrow) {
    rangeText = temple?.tomorrow_prediction?.closed_notice || "Closed";
  } else if (lowStr !== null && highStr !== null) {
    rangeText = rushLevel
      ? `${lowStr} – ${highStr} (${rushLevel})`
      : `${lowStr} – ${highStr}`;
  } else if (rushLevel) {
    rangeText =
      rushLevel === "Suspended" ? "Yatra Suspended" : `${rushLevel} Rush`;
  }
  predBlock.appendChild(
    createElement(
      "p",
      isClosedTomorrow ? "prediction-range closed-notice" : "prediction-range",
      rangeText
    )
  );

  const rawSig = temple?.tomorrow_prediction?.travel_hotel_signal;
  if (
    rawSig &&
    typeof rawSig === "object" &&
    rawSig.text &&
    rawSig.source_date &&
    typeof rawSig.source_url === "string" &&
    /^https?:\/\//i.test(rawSig.source_url)
  ) {
    const sigEl = createElement("p", "signal-text");
    sigEl.appendChild(createElement("strong", "", "Travel & Hotel Signal: "));
    sigEl.appendChild(document.createTextNode(`${rawSig.text} `));
    const sigMeta = createElement("span", "signal-source");
    sigMeta.appendChild(document.createTextNode("("));
    const sigLink = createElement(
      "a",
      "source-link",
      rawSig.source_title || "Source"
    );
    sigLink.href = rawSig.source_url;
    sigLink.target = "_blank";
    sigLink.rel = "noopener noreferrer";
    sigMeta.appendChild(sigLink);
    sigMeta.appendChild(
      document.createTextNode(` · ${formatDateLabel(rawSig.source_date)})`)
    );
    sigEl.appendChild(sigMeta);
    predBlock.appendChild(sigEl);
  }

  if (temple?.tomorrow_prediction?.basis) {
    predBlock.appendChild(
      createElement("p", "basis-text", `Basis: ${temple.tomorrow_prediction.basis}`)
    );
  }
  card.appendChild(predBlock);

  // Tip
  const tipEl = createElement("p", "tip-text");
  tipEl.appendChild(createElement("strong", "", "Tip: "));
  tipEl.appendChild(
    document.createTextNode(
      temple.tip || "Check official darshan updates before traveling."
    )
  );
  card.appendChild(tipEl);

  // Footer with Source link, title, and date (hide rejected stale sources on public view)
  const footer = createElement("div", "card-footer");
  if (
    !temple.source_stale &&
    typeof temple.source_url === "string" &&
    /^https?:\/\//i.test(temple.source_url)
  ) {
    const link = createElement("a", "source-link", "Source ↗");
    link.href = temple.source_url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    if (temple.source_title) {
      link.title = temple.source_title;
    }
    footer.appendChild(link);

    const dateText = formatDateLabel(temple.source_date);
    if (dateText) {
      footer.appendChild(createElement("span", "muted", dateText));
    }
  } else {
    footer.appendChild(createElement("span", "muted", "Not published"));
  }
  card.appendChild(footer);

  return card;
}

async function loadDashboard() {
  const grid = document.getElementById("cardsGrid");
  const summaryText = document.getElementById("summaryText");
  const updatedMeta = document.getElementById("updatedMeta");
  const sampleNotice = document.getElementById("sampleNotice");

  try {
    const res = await fetch("/api/latest", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Published data is not available yet.");
    }
    const data = await res.json();

    updatedMeta.textContent = `Updated: ${formatTimestamp(data.generated_at)}`;
    summaryText.textContent = data.summary || buildFallbackSummary(data);

    if (data.is_sample) {
      sampleNotice.style.display = "block";
    } else {
      sampleNotice.style.display = "none";
    }

    grid.innerHTML = "";
    const temples = Array.isArray(data.temples) ? data.temples : [];
    if (temples.length === 0) {
      grid.appendChild(
        createElement("p", "loading-text", "No temple records found in latest.json.")
      );
      return;
    }

    for (const temple of temples) {
      grid.appendChild(renderTempleCard(temple));
    }
  } catch (err) {
    updatedMeta.textContent = "Offline";
    summaryText.textContent = "Unable to load temple rush data right now.";
    grid.innerHTML = "";
    grid.appendChild(
      createElement(
        "p",
        "loading-text",
        err.message || "Could not fetch /api/latest."
      )
    );
  }
}

document.addEventListener("DOMContentLoaded", loadDashboard);
