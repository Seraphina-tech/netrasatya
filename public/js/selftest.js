import { getState, STATES, transition } from "./state.js";
import { parseIntent } from "./intents.js";
import { evaluateFrames, floorHeuristic } from "./gates.js";
import { judgeStrip } from "./ocr.js";
import {
  getLang,
  initAudio,
  playEarcon,
  pulse,
  repeatLast,
  setLang,
  speak,
  stopSpeaking
} from "./output.js";

const CHECKS_KEY = "netrasatya.checks.v1";
const SAMPLE_MEDICINE_ORDER = [
  "paracetamol",
  "azithromycin",
  "amoxicillin",
  "cetirizine",
  "pantoprazole",
  "ibuprofen",
  "metformin",
  "atorvastatin",
  "amlodipine",
  "aspirin"
];
let sampleMedicines = [];
let sampleRotation = 0;

export function setSampleMedicines(medicines) {
  if (!Array.isArray(medicines) || medicines.length === 0) {
    throw new Error("Medicine catalog is unavailable for sample strips.");
  }
  sampleMedicines = SAMPLE_MEDICINE_ORDER.map((generic) => (
    medicines.find((medicine) => (medicine.generic || medicine.id) === generic)
  ));
  if (sampleMedicines.some((medicine) => !medicine)) {
    throw new Error("Required sample medicines are missing from the catalog.");
  }
  sampleRotation = 0;
}

export function generateSampleStrip(kind = "valid", index = null) {
  if (sampleMedicines.length === 0) {
    throw new Error("Medicine catalog is not loaded.");
  }
  const medicineIndex = index === null
    ? sampleRotation++ % sampleMedicines.length
    : ((index % sampleMedicines.length) + sampleMedicines.length) % sampleMedicines.length;
  const medicine = sampleMedicines[medicineIndex];
  const firstStrength = medicine.strengths[0];
  const strength = typeof firstStrength === "number" ? firstStrength : firstStrength.value;
  const unit = typeof firstStrength === "number" ? medicine.unit : firstStrength.unit;
  const expiry = kind === "expired" ? "EXP.FEB.2024" : "EXP.MAR.2029";
  const manufacturing = kind === "expired" ? "MFG.JAN.2023" : "MFG.APR.2026";
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  context.fillStyle = "#F0F0F0";
  context.fillRect(0, 0, canvas.width, canvas.height);

  const lines = [
    `${medicine.generic.toUpperCase()} TABLETS IP`,
    `${strength} ${unit}`,
    manufacturing,
    expiry
  ];
  const sizes = lines.map((line) => {
    context.font = "bold 200px Arial, sans-serif";
    return Math.min(200, 200 * (canvas.width - 100) / context.measureText(line).width);
  });
  let stackHeight = sizes.reduce((total, size) => total + size * 1.15, 0);
  if (stackHeight > canvas.height - 40) {
    const scale = (canvas.height - 40) / stackHeight;
    for (let index = 0; index < sizes.length; index += 1) {
      sizes[index] *= scale;
    }
    stackHeight = sizes.reduce((total, size) => total + size * 1.15, 0);
  }

  context.fillStyle = "#000000";
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  let top = (canvas.height - stackHeight) / 2;
  for (let index = 0; index < lines.length; index += 1) {
    context.font = `bold ${sizes[index]}px Arial, sans-serif`;
    context.fillText(lines[index], canvas.width / 2, top + sizes[index]);
    top += sizes[index] * 1.15;
  }

  return canvas;
}

async function loadTestData() {
  const [medicinesResponse, stringsResponse] = await Promise.all([
    fetch("./data/medicines.json"),
    fetch("./data/strings.json")
  ]);
  if (!medicinesResponse.ok || !stringsResponse.ok) {
    throw new Error("Could not load self-test data.");
  }
  const [medicineData, strings] = await Promise.all([
    medicinesResponse.json(),
    stringsResponse.json()
  ]);
  if (!Array.isArray(medicineData.medicines) || medicineData.medicines.length === 0) {
    throw new Error("Medicine test data is unavailable.");
  }
  return { medicines: medicineData.medicines, strings };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createCheckerCanvas(dark, light, blockSize = 8) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const context = canvas.getContext("2d");
  for (let y = 0; y < canvas.height; y += blockSize) {
    for (let x = 0; x < canvas.width; x += blockSize) {
      context.fillStyle = ((x / blockSize + y / blockSize) % 2) ? dark : light;
      context.fillRect(x, y, blockSize, blockSize);
    }
  }
  return canvas;
}

function createSolidCanvas(color, width = 320, height = 240) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  return canvas;
}

function ocrFrame(text, confidence = 99) {
  return {
    text,
    conf: Array.from(text, () => confidence)
  };
}

function intentIs(text, expected, lang) {
  return parseIntent(text, 1, lang).intent === expected;
}

function testStateMachine() {
  let warningLogged = false;
  const originalWarn = console.warn;
  try {
    assert(getState() === STATES.IDLE, "Self-test must begin in IDLE.");
    const sequence = [
      STATES.LISTENING,
      STATES.PARSING,
      STATES.CAPTURING,
      STATES.GATING,
      STATES.CONFIRM,
      STATES.IDLE
    ];
    for (const state of sequence) {
      transition(state, "self-test state sequence");
      assert(getState() === state, `Transition to ${state} was rejected.`);
    }

    console.warn = () => {
      warningLogged = true;
    };
    transition(STATES.CONFIRM, "self-test invalid transition");
  } finally {
    console.warn = originalWarn;
    if (getState() !== STATES.IDLE) transition(STATES.IDLE, "self-test cleanup");
  }
  assert(getState() === STATES.IDLE && warningLogged, "Invalid transition was not rejected.");
}

function testIntentParser() {
  const cases = [
    ["read strip", "READ_STRIP", "en"],
    ["check floor", "CHECK_FLOOR", "en"],
    ["confirm", "CONFIRM", "en"],
    ["did i check", "DID_I_CHECK", "en"],
    ["repeat", "REPEAT", "en"],
    ["stop", "CANCEL", "en"],
    ["hindi", "LANG_HI", "en"],
    ["दवा", "READ_STRIP", "hi"],
    ["फर्श", "CHECK_FLOOR", "hi"],
    ["हाँ", "CONFIRM", "hi"],
    ["क्या मैंने जाँच की", "DID_I_CHECK", "hi"],
    ["dobara", "REPEAT", "hi"],
    ["बंद करो", "CANCEL", "hi"],
    ["हिन्दी", "LANG_HI", "hi"],
    ["மாத்திரை", "READ_STRIP", "ta"],
    ["தரை", "CHECK_FLOOR", "ta"],
    ["ஆம்", "CONFIRM", "ta"],
    ["நான் சரிபார்த்தேனா", "DID_I_CHECK", "ta"],
    ["repeat", "REPEAT", "ta"],
    ["நிறுத்து", "CANCEL", "ta"],
    ["தமிழ்", "LANG_TA", "ta"]
  ];
  assert(cases.every(([text, expected, lang]) => intentIs(text, expected, lang)),
    "An English, Hindi, or Tamil intent did not match its existing intent value.");
}

function testImageGates() {
  const dark = createCheckerCanvas("#141414", "#282828");
  const glare = createCheckerCanvas("#FFFFFF", "#DDDDDD");
  const blurred = createSolidCanvas("#808080");
  const clean = createCheckerCanvas("#202020", "#D0D0D0", 16);
  const evaluate = (canvas) => evaluateFrames([canvas, canvas, canvas], "strip");

  assert(evaluate(dark).key === "gate_dark_strip", "Dark strip image passed the gates.");
  assert(evaluate(glare).key === "gate_glare", "Glare image passed the gates.");
  assert(evaluate(blurred).key === "gate_blur", "Blurred image passed the gates.");
  assert(evaluate(clean).pass, "Clean high-contrast image failed the gates.");
}

function testFloorHeuristic() {
  const uniformFloor = createSolidCanvas("#808080", 160, 120);
  const obstacle = createSolidCanvas("#808080", 160, 120);
  const context = obstacle.getContext("2d");
  for (let y = 70; y < 112; y += 3) {
    context.fillStyle = ((y - 70) / 3) % 2 ? "#FFFFFF" : "#000000";
    context.fillRect(24, y, 112, 3);
  }
  assert(floorHeuristic(uniformFloor) === "unsure", "Uniform floor image was classified as an edge.");
  assert(floorHeuristic(obstacle) === "edge", "Lower-center obstacle was not detected.");
}

async function testValidStrip(data) {
  for (const medicine of data.medicines) {
    const firstStrength = medicine.strengths[0];
    const value = typeof firstStrength === "number" ? firstStrength : firstStrength.value;
    const unit = typeof firstStrength === "number" ? medicine.unit : firstStrength.unit;
    const text = `${medicine.generic.toUpperCase()} ${value} ${unit} MFG.APR.2026 EXP.MAR.2029`;
    const result = judgeStrip(
      [ocrFrame(text), ocrFrame(text), ocrFrame(text)],
      data.medicines,
      new Date()
    );
    assert(result.status === "strip_result" && result.expiry === "2029-03",
      `Valid ${medicine.generic} strip with manufacturing/expiry years was rejected.`);
  }
}

async function testExpiredStrip(data) {
  const text = "PARACETAMOL 500 mg EXP.09/2025";
  const result = judgeStrip([ocrFrame(text), ocrFrame(text), ocrFrame(text)], data.medicines, new Date());
  assert(result.status === "strip_expired", "Expired strip was not rejected.");
}

async function testStripRejections(data) {
  const valid = "PARACETAMOL 500 mg EXP.MAR.2029";
  const matchText = (text) => judgeStrip(
    [ocrFrame(text), ocrFrame(text), ocrFrame(text)],
    data.medicines,
    new Date()
  );
  const noExpiry = judgeStrip(
    [ocrFrame("PARACETAMOL 500 mg MFG.APR.2026")],
    data.medicines,
    new Date()
  );
  const unknown = judgeStrip(
    [ocrFrame("UNKNOWNMEDICINE 500 mg EXP.MAR.2029")],
    data.medicines,
    new Date()
  );
  const disagreement = judgeStrip(
    [ocrFrame(valid), ocrFrame("PARACETAMOL 500 mg EXP.APR.2029")],
    data.medicines,
    new Date()
  );
  const lowConfidence = ocrFrame(valid);
  lowConfidence.conf = Array.from(valid, (character) => /\d/.test(character) ? 50 : 99);
  const low = judgeStrip([lowConfidence], data.medicines, new Date());
  const falseAliasMatches = [
    ["COMPANY 40 mg EXP.MAR.2029", "company"],
    ["EXPAND 40 mg EXP.MAR.2029", "expand"],
    ["MOXIE 500 mg EXP.MAR.2029", "moxie"],
    ["DOLOMITE 500 mg EXP.MAR.2029", "dolomite"]
  ];
  const pan = matchText("PAN 40 mg EXP.MAR.2029");
  const panD = matchText("PAN-D 40 mg EXP.MAR.2029");
  const aze = matchText("AZEE 250 mg EXP.MAR.2029");

  assert(noExpiry.status === "strip_noexpiry", "Missing expiry was not rejected.");
  assert(unknown.status === "strip_unknown", "Unknown medicine was not rejected.");
  assert(disagreement.status === "strip_disagree", "Disagreeing frames were not rejected.");
  assert(low.status === "strip_lowconf", "Low-confidence digits were not rejected.");
  for (const [text, word] of falseAliasMatches) {
    assert(matchText(text).status === "strip_unknown",
      `Short medicine alias matched inside the common word "${word}".`);
  }
  assert(pan.status === "strip_result" && pan.medicine.id === "pantoprazole"
    && panD.status === "strip_result" && panD.medicine.id === "pantoprazole",
  "Pantoprazole short aliases failed to match as whole tokens.");
  assert(aze.status === "strip_result" && aze.medicine.id === "azithromycin",
    "The Azee short alias failed to match as a whole token.");
}

async function testOcrUnavailable(data) {
  assert(judgeStrip([null], data.medicines, new Date()).status === "ocr_unavailable",
    "Null OCR result did not return ocr_unavailable.");
}

function testLocalizedStrings(strings) {
  const english = strings.en.strings;
  const bannedWords = /\b(?:see|look|screen|green|red|clear|safe)\b/i;
  for (const lang of ["hi", "ta"]) {
    for (const key of Object.keys(english)) {
      assert(Object.prototype.hasOwnProperty.call(strings[lang].strings, key),
        `Missing ${lang} string: ${key}`);
    }
  }
  for (const lang of ["en", "hi", "ta"]) {
    for (const value of Object.values(strings[lang].strings)) {
      assert(typeof value !== "string" || !bannedWords.test(value),
        `Banned visual wording found in ${lang} strings.`);
    }
    const floorLines = strings[lang].strings;
    assert(floorLines.floor_edge === "Possible edge or step ahead. Probe with cane."
      && floorLines.floor_unsure === "Cannot confirm. Probe with cane.",
    `A floor result used wording outside the approved lines in ${lang}.`);
    assert(!Object.prototype.hasOwnProperty.call(floorLines, "floor_clear")
      && !Object.prototype.hasOwnProperty.call(floorLines, "floor_blocked"),
    `A retired floor result remains in ${lang}.`);
  }
}

async function testDailyLog(data) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  const mockStorage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    }
  };
  const originalLanguage = getLang();
  let restoreStorage;

  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      enumerable: descriptor ? descriptor.enumerable : true,
      writable: true,
      value: mockStorage
    });
    restoreStorage = () => {
      if (descriptor) {
        Object.defineProperty(globalThis, "localStorage", descriptor);
      } else {
        delete globalThis.localStorage;
      }
    };

    const testLog = await import(`./log.js?selftest=${Date.now()}`);
    const medicine = data.medicines.find((entry) => entry.id === "paracetamol");
    assert(medicine, "Paracetamol test data is missing.");
    const now = new Date();
    const saved = testLog.appendCheck({
      generic: medicine.id,
      spoken: medicine.spoken,
      spoken_hi: medicine.spoken_hi,
      spoken_ta: medicine.spoken_ta,
      strength: 500,
      unit: "mg",
      expiry: "2029-03",
      dateKey: testLog.todayKey(now),
      timestamp: now.toISOString()
    }, now);
    const entries = testLog.getChecksForDate(testLog.todayKey(now));
    assert(entries.length === 1 && entries[0].id === saved.id,
      "Daily log append/read round-trip failed.");

    const summaries = ["en", "hi", "ta"].map((lang) => (
      testLog.formatChecksSummary(entries, lang, data.strings, data.medicines)
    ));
    assert(summaries[0].includes("Checked today: Paracetamol, 500 milligrams")
      && summaries[1].includes("आज जाँचा गया:")
      && summaries[2].includes("இன்று சரிபார்த்தது:"),
    "A localized daily summary was incorrect.");

    const originalWarn = console.warn;
    let corruptCount;
    try {
      console.warn = () => {};
      mockStorage.setItem(CHECKS_KEY, "{corrupt");
      corruptCount = testLog.getChecksForDate(testLog.todayKey(now)).length;
    } finally {
      console.warn = originalWarn;
    }
    testLog.clearChecks();
    assert(corruptCount === 0 && mockStorage.getItem(CHECKS_KEY) === null,
      "Corrupt log handling or cleanup failed.");

    const previousDate = new Date(now);
    previousDate.setDate(previousDate.getDate() - 1);
    mockStorage.setItem(CHECKS_KEY, JSON.stringify([
      { ...saved, id: "previous-date", dateKey: testLog.todayKey(previousDate) },
      { ...saved, id: "current-date", dateKey: testLog.todayKey(now) }
    ]));
    testLog.clearChecksForDate(testLog.todayKey(now));
    const remaining = JSON.parse(mockStorage.getItem(CHECKS_KEY));
    assert(remaining.length === 1 && remaining[0].dateKey === testLog.todayKey(previousDate),
      "Clearing today's log removed a previous day's check.");
    testLog.clearChecks();

    setLang(originalLanguage === "hi" ? "ta" : "hi");
    setLang(originalLanguage);
    assert(getLang() === originalLanguage, "Active language was not restored.");
  } finally {
    if (restoreStorage) restoreStorage();
    setLang(originalLanguage);
  }
}

function replaceProperty(target, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(target, name);
  Object.defineProperty(target, name, {
    configurable: true,
    enumerable: descriptor ? descriptor.enumerable : false,
    writable: true,
    value
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(target, name, descriptor);
    } else {
      delete target[name];
    }
  };
}

function testOutputPrimitives() {
  const restore = [];
  let mockedCallback = false;
  let absentCallback = false;
  try {
    const mockSynthesis = {
      cancel() {},
      speak(utterance) {
        if (typeof utterance.onend === "function") utterance.onend();
      }
    };
    restore.push(replaceProperty(window, "speechSynthesis", mockSynthesis));

    initAudio();
    playEarcon("pass");
    pulse([60, 40, 60]);
    speak("Self-test output check.", getLang(), () => {
      mockedCallback = true;
    });
    stopSpeaking();
    repeatLast();

    restore.push(replaceProperty(window, "speechSynthesis", undefined));
    restore.push(replaceProperty(window, "SpeechSynthesisUtterance", undefined));
    speak("Self-test output fallback.", getLang(), () => {
      absentCallback = true;
    });
    stopSpeaking();
  } finally {
    for (const restoreProperty of restore.reverse()) restoreProperty();
  }
  assert(mockedCallback && absentCallback, "Speech onEnd did not run with mocked/absent speech.");
}

export async function runSelfTests() {
  const originalLanguage = getLang();
  const data = loadTestData();
  data.catch(() => {});
  const tests = [
    ["T1", "State transitions", testStateMachine],
    ["T2", "Intent parser (en/hi/ta)", testIntentParser],
    ["T3", "Image quality gates", testImageGates],
    ["T4", "Floor obstacle heuristic", testFloorHeuristic],
    ["T5", "Valid strip verdict", () => data.then(testValidStrip)],
    ["T6", "Expired strip verdict", () => data.then(testExpiredStrip)],
    ["T7", "Strip safety rejections", () => data.then(testStripRejections)],
    ["T8", "OCR-unavailable fallback", () => data.then(testOcrUnavailable)],
    ["T9", "Localized strings and wording", () => data.then(({ strings }) => testLocalizedStrings(strings))],
    ["T10", "Confirm/log round-trip and cleanup", () => data.then(testDailyLog)],
    ["T11", "Output primitive safety", testOutputPrimitives]
  ];
  const results = [];

  try {
    for (const [id, name, run] of tests) {
      try {
        await run();
        results.push({ id, name, passed: true });
      } catch (error) {
        results.push({ id, name, passed: false, detail: error.message });
      }
    }
  } finally {
    setLang(originalLanguage);
  }

  return results;
}
