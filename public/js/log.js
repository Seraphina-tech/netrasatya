const STORAGE_KEY = "netrasatya.checks.v1";
let memoryChecks = [];
let fallbackId = 0;

function notifyStorageUnavailable() {
  if (typeof globalThis.dispatchEvent !== "function"
    || typeof globalThis.CustomEvent !== "function") return;
  try {
    globalThis.dispatchEvent(new globalThis.CustomEvent("netrasatya-storage-unavailable"));
  } catch (error) {
    console.warn("Could not display the daily check log storage notice.", error);
  }
}

function localDate(now) {
  return now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
}

function readStoredChecks() {
  let raw;
  try {
    raw = globalThis.localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.warn("Could not read the daily check log; using the in-memory log.", error);
    notifyStorageUnavailable();
    return { available: false, entries: [] };
  }
  if (raw === null) return { available: true, entries: [] };

  try {
    const entries = JSON.parse(raw);
    return {
      available: true,
      entries: Array.isArray(entries) ? entries.filter((entry) => entry && typeof entry === "object") : []
    };
  } catch (error) {
    console.warn("The daily check log is corrupt; ignoring it.", error);
    return { available: true, entries: [] };
  }
}

function mergeChecks(entries, additions) {
  const merged = new Map();
  for (const entry of [...entries, ...additions]) {
    if (entry && typeof entry === "object") {
      merged.set(entry.id, entry);
    }
  }
  return [...merged.values()];
}

export function todayKey(now = new Date()) {
  const date = localDate(now);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function appendCheck(entry, now = new Date()) {
  const date = localDate(now);
  const timestamp = typeof entry?.timestamp === "string" ? entry.timestamp : date.toISOString();
  const loggedDate = new Date(timestamp);
  const timeDate = Number.isFinite(loggedDate.getTime()) ? loggedDate : date;
  const saved = {
    id: typeof entry?.id === "string" ? entry.id : `${date.getTime()}-${++fallbackId}`,
    generic: String(entry?.generic || ""),
    spoken: String(entry?.spoken || ""),
    spoken_hi: String(entry?.spoken_hi || ""),
    spoken_ta: String(entry?.spoken_ta || ""),
    strength: entry?.strength,
    unit: String(entry?.unit || ""),
    expiry: String(entry?.expiry || ""),
    dateKey: typeof entry?.dateKey === "string" ? entry.dateKey : todayKey(date),
    timeLabel: `${String(timeDate.getHours()).padStart(2, "0")}:${String(timeDate.getMinutes()).padStart(2, "0")}`,
    timestamp
  };
  const stored = readStoredChecks();

  if (stored.available) {
    const entries = mergeChecks(stored.entries, memoryChecks);
    const updated = mergeChecks(entries, [saved]);
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      memoryChecks = [];
      return saved;
    } catch (error) {
      console.warn("Could not save the daily check log; keeping it in memory.", error);
      notifyStorageUnavailable();
    }
  }

  memoryChecks = mergeChecks(memoryChecks, [saved]);
  return saved;
}

export function getChecksForDate(dateKey = todayKey()) {
  const stored = readStoredChecks();
  const entries = stored.available
    ? mergeChecks(stored.entries, memoryChecks)
    : memoryChecks;
  return entries.filter((entry) => entry.dateKey === dateKey);
}

export function formatChecksSummary(entries, lang, stringsData, medicines) {
  const languageData = stringsData?.[lang] || stringsData?.en;
  if (!Array.isArray(entries) || entries.length === 0) {
    return languageData?.strings?.none_logged_today || "";
  }

  const strings = languageData?.strings || {};
  const units = languageData?.units || stringsData?.en?.units || {};
  const medicineList = Array.isArray(medicines) ? medicines : [];
  const summaries = [...entries]
    .sort((first, second) => {
      const firstTime = Date.parse(first.timestamp);
      const secondTime = Date.parse(second.timestamp);
      return (Number.isFinite(secondTime) ? secondTime : 0)
        - (Number.isFinite(firstTime) ? firstTime : 0);
    })
    .map((entry) => {
      const medicine = medicineList.find((item) => item.id === entry.generic);
      const name = entry[`spoken_${lang}`]
        || medicine?.[`spoken_${lang}`]
        || entry.spoken
        || medicine?.spoken
        || entry.generic;
      const unit = units[entry.unit] || entry.unit;
      const strength = [entry.strength, unit].filter((part) => part !== undefined && part !== "").join(" ");
      const time = entry.timeLabel || "";

      if (lang === "hi") return `${name}, ${strength} ${time} पर`;
      if (lang === "ta") return `${name}, ${strength} ${time} மணிக்கு`;
      return `${name}, ${strength} at ${time}`;
    });

  return `${strings.checked_today_prefix || ""}${summaries.join("; ")}.`;
}

export function clearChecks() {
  memoryChecks = [];
  try {
    globalThis.localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn("Could not clear the daily check log.", error);
    notifyStorageUnavailable();
  }
}

export function clearChecksForDate(dateKey = todayKey()) {
  memoryChecks = memoryChecks.filter((entry) => entry.dateKey !== dateKey);
  const stored = readStoredChecks();
  if (!stored.available) return;

  const remaining = stored.entries.filter((entry) => entry.dateKey !== dateKey);
  try {
    if (remaining.length) {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
    } else {
      globalThis.localStorage.removeItem(STORAGE_KEY);
    }
  } catch (error) {
    console.warn("Could not clear the daily check log.", error);
    notifyStorageUnavailable();
  }
}
