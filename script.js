const SHEET_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vQnmXEQGCyDF8BD__tUguRNrREUfv3O59-Q58oJnmDJru1nO0LfSnftLp-RA9aoAIY397EA3WFCOISE/pub?gid=0&single=true&output=csv";

// Leaderboard configuration (fresh start from Dec 22, 2026; auto-resets monthly in IST)
const START_DATE = new Date("2026-12-22T00:00:00+05:30");
const REFRESH_INTERVAL_MS = 15000;

const leaderboard = document.getElementById("leaderboard");
const lastUpdatedEl = document.getElementById("lastUpdated");
const monthDisplay = document.getElementById("monthDisplay");

function getActiveWindow(now = new Date()) {
  const { year, month } = getISTDateParts(now);
  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - 5.5 * 3600 * 1000);
  const monthEnd = new Date(Date.UTC(year, month, 1, 0, 0, 0) - 5.5 * 3600 * 1000 - 1);
  const start = monthStart < START_DATE ? START_DATE : monthStart;
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    month: "long",
    year: "numeric",
  }).format(now);
  return { start, end: monthEnd, label };
}

let isFetching = false;

function escapeHTML(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getISTDateParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  return {
    year: Number(parts.find(p => p.type === "year").value),
    month: Number(parts.find(p => p.type === "month").value),
    day: Number(parts.find(p => p.type === "day").value),
  };
}

// Parse Google Forms/Sheets timestamp:
// - Standard date+time (MM/DD/YYYY default; DD/MM/YYYY fallback if day > 12)
// - Time-only (H:MM[:SS] [AM/PM]) inherits the previous row's date in IST (or START_DATE)
function parseTimestamp(raw, fallbackDate = START_DATE) {
  const value = (raw || "").trim();
  if (!value) return new Date(NaN);

  const timeOnlyMatch = value.match(
    /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(am|pm))?$/i
  );
  if (timeOnlyMatch) {
    let hour = Number(timeOnlyMatch[1]);
    const minute = Number(timeOnlyMatch[2]);
    const second = Number(timeOnlyMatch[3] || "0");
    const meridiem = timeOnlyMatch[4]?.toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;

    const { year, month, day } = getISTDateParts(fallbackDate);
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - 5.5 * 3600 * 1000);
  }

  const direct = new Date(value);
  if (!isNaN(direct)) return direct;

  const dmyMatch = value.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (dmyMatch) {
    const [, day, month, year, hour = "0", minute = "0", second = "0"] = dmyMatch;
    return new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second)
    );
  }

  return new Date(NaN);
}

// ✅ Minimal CSV parser that handles quoted fields, commas, and CRLF/LF newlines
function parseCSV(text) {
  const rows = [];
  let currentRow = [];
  let currentCell = "";
  let insideQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"' && insideQuotes && nextChar === '"') {
      currentCell += '"';
      i++;
    } else if (char === '"') {
      insideQuotes = !insideQuotes;
    } else if (char === "," && !insideQuotes) {
      currentRow.push(currentCell);
      currentCell = "";
    } else if ((char === "\r" || char === "\n") && !insideQuotes) {
      if (char === "\r" && nextChar === "\n") i++;
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += char;
    }
  }
  if (currentCell || currentRow.length) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }
  return rows.filter(row => row.some(cell => cell.trim() !== ""));
}

async function fetchLeaderboard() {
  if (isFetching) return;
  isFetching = true;

  const { start, end, label } = getActiveWindow();
  if (monthDisplay) {
    monthDisplay.textContent = label;
  }

  try {
    const separator = SHEET_URL.includes("?") ? "&" : "?";
    const res = await fetch(`${SHEET_URL}${separator}t=${Date.now()}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} while fetching leaderboard CSV`);
    }
    const text = await res.text();

    const rows = parseCSV(text);
    if (rows.length === 0) {
      throw new Error("CSV file is empty (missing header row)");
    }

    const headers = rows.shift().map(h => h.trim());

    const tsIndex = headers.findIndex(h => h.toLowerCase().includes("timestamp"));
    const nameIndex = headers.findIndex(h => h.toLowerCase().includes("name"));
    const scoreIndex = headers.findIndex(h => h.toLowerCase().includes("score"));

    if (tsIndex === -1 || nameIndex === -1 || scoreIndex === -1) {
      throw new Error("Missing required columns (Timestamp, Name, Score)");
    }

    let lastValidDate = start;
    const rawData = rows
      .map(r => {
        const cleanName = (r[nameIndex] || "").replace(/\s+/g, " ").trim();
        const timestamp = parseTimestamp(r[tsIndex], lastValidDate);
        if (!isNaN(timestamp)) lastValidDate = timestamp;
        return {
          name: cleanName,
          key: cleanName.toLowerCase(),
          score: parseFloat(r[scoreIndex]) || 0,
          timestamp,
        };
      })
      .filter(
        e =>
          e.name &&
          !isNaN(e.timestamp) &&
          e.timestamp >= start &&
          e.timestamp <= end
      );

    // Aggregate scores by normalized name
    const playerMap = new Map();
    for (const entry of rawData) {
      if (!playerMap.has(entry.key)) {
        playerMap.set(entry.key, {
          name: entry.name,
          totalScore: entry.score,
          lastTime: entry.timestamp,
        });
      } else {
        const existing = playerMap.get(entry.key);
        existing.totalScore += entry.score;
        if (entry.timestamp > existing.lastTime) existing.lastTime = entry.timestamp;
      }
    }

    const data = Array.from(playerMap.values());

    // Sort by total score desc, then by earliest submission
    data.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return a.lastTime - b.lastTime;
    });

    // Render leaderboard
    if (data.length === 0) {
      leaderboard.innerHTML = `<p style="color:#aaa;margin:10px 0;">No submissions yet for ${escapeHTML(label)}. Waiting for today's POTD...</p>`;
    } else {
      leaderboard.innerHTML = data.map((entry, index) => {
        const formattedTime = entry.lastTime.toLocaleString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          day: "2-digit",
          month: "short",
          timeZone: "Asia/Kolkata",
        });
        return `
          <div class="entry ${index === 0 ? "top1" : index === 1 ? "top2" : index === 2 ? "top3" : ""}">
            <span class="rank">${index + 1}.</span>
            <span class="name">${escapeHTML(entry.name)}</span>
            <span class="score">${entry.totalScore}</span>
            <span class="time">${formattedTime}</span>
          </div>
        `;
      }).join("");
    }

    // Last updated
    const now = new Date();
    if (lastUpdatedEl) {
      lastUpdatedEl.textContent =
        "Last updated: " +
        now.toLocaleString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          day: "2-digit",
          month: "short",
          timeZone: "Asia/Kolkata",
        });
    }
  } catch (err) {
    console.error("⚠️ Error:", err);
    leaderboard.innerHTML = "<p style='color:red'>⚠️ Failed to load leaderboard.</p>";
    if (lastUpdatedEl) {
      lastUpdatedEl.textContent =
        "⚠️ Failed to update at " + new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
    }
  } finally {
    isFetching = false;
  }
}

if (monthDisplay) {
  monthDisplay.textContent = getActiveWindow().label;
}

fetchLeaderboard();
setInterval(fetchLeaderboard, REFRESH_INTERVAL_MS);

// Refresh immediately when returning to the tab or reconnecting
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") fetchLeaderboard();
  });
}
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("online", fetchLeaderboard);
}
