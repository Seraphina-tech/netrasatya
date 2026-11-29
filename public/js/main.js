import { getState, onStateChange, STATES, transition } from "./state.js";
import {
  getLang,
  initAudio,
  loadStrings,
  playEarcon,
  pulse,
  repeatLast,
  setLang,
  speak,
  stopSpeaking,
  t
} from "./output.js";
import { initInput, stopListening, submitTyped, wake, setWisprKey } from "./input.js";
import { parseIntent } from "./intents.js";
import { CONFIG } from "./config.js";
import { closeCamera, captureFrames, frameFromFile, openCamera, torchSupported, setTorch } from "./camera.js";
import { evaluateFrames } from "./gates.js";
import { initOcr, readFrame, judgeStrip } from "./ocr.js";
import { generateSampleStrip, runSelfTests, setSampleMedicines } from "./selftest.js";
import {
  appendCheck,
  clearChecksForDate,
  formatChecksSummary,
  getChecksForDate,
  todayKey
} from "./log.js";

const status = document.getElementById("status");
const transcript = document.getElementById("transcript");
const typed = document.getElementById("typed");
const notice = document.getElementById("notice");
const langSelector = document.getElementById("lang");
const speechRateSelect = document.getElementById("speech-rate");
const doseLog = document.getElementById("dose-log");
const doseLogHeading = document.getElementById("dose-log-heading");
const clearLogButton = document.getElementById("btn-clear-log");
const wisprKeyInput = document.getElementById("wispr-key");
const wisprNote = wisprKeyInput.nextElementSibling;
const confirmButton = document.getElementById("btn-confirm");
const didICheckButton = document.getElementById("btn-did-i-check");
const selftestButton = document.getElementById("btn-selftest");
const selftestResults = document.getElementById("selftest-results");
let lastIntent = "";
let selftestRunning = false;
let cameraOpen = false;
let torchHoldTimer;
let ocrStatusLine;
let ocrReadyPromise;
let stripData;
let stringsData;
let operationId = 0;
let pendingCheck = null;
let confirmTimeout;
let confirmRecognition;
let confirmWindowOpen = false;
let confirmRecognitionPaused = false;
let confirmRecognitionDisabled = false;
let sampleCatalogReady = false;
const gatesHeading = document.querySelector("#gates h2");
const modeSelector = document.getElementById("mode");
const imageFile = document.getElementById("image-file");
const sampleButtons = document.querySelectorAll("#testpanel button");
sampleButtons[0].disabled = true;
sampleButtons[1].disabled = true;

const localizedLabels = [
  ["label[for='lang']", "ui_language"],
  ["#wake", "ui_wake"],
  ["main section h1", "ui_status"],
  ["main section h2", "ui_transcript"],
  ["label[for='typed']", "ui_type_message"],
  ["#send", "ui_send"],
  ["#btn-floor", "ui_floor"],
  ["#btn-strip", "ui_strip"],
  ["#btn-repeat", "ui_repeat"],
  ["#btn-confirm", "ui_confirm"],
  ["#btn-did-i-check", "ui_did_i_check"],
  ["#btn-stop", "ui_stop"],
  ["#gates h2", "ui_gates"],
  ["#testpanel h2", "ui_test_panel"],
  ["label[for='mode']", "ui_mode"],
  ["label[for='image-file']", "ui_image"],
  ["label[for='wispr-key']", "ui_wispr_key"],
  ["footer", "ui_prototype_note"]
];

const uncertainKeys = new Set([
  "floor_edge",
  "floor_unsure",
  "strip_unknown",
  "strip_disagree",
  "strip_lowconf",
  "strip_noexpiry",
  "strip_expired",
  "gate_covered",
  "gate_dark_floor",
  "gate_dark_strip",
  "gate_blur",
  "gate_glare",
  "gate_far",
  "no_torch",
  "perm_denied",
  "error_camera",
  "error_mic",
  "cam_error",
  "ocr_unavailable",
  "speech_fail",
  "mic_blocked",
  "speech_unsupported"
]);

const dangerNoticeKeys = new Set(["floor_edge", "floor_blocked", "strip_expired"]);
const confirmedNoticeKeys = new Set([
  "strip_result",
  "strip_result_tpl",
  "floor_clear",
  "confirmed_logged",
  "confirm_logged"
]);
const gateNoticeKeys = new Set([
  "gate_covered",
  "gate_dark_floor",
  "gate_dark_strip",
  "gate_dark",
  "gate_blur",
  "gate_glare",
  "gate_framing",
  "gate_far"
]);

function matchesTranslatedNotice(text, keys) {
  return [...keys].some((key) => t(key) === text);
}

function noticeVerdict(text, key = "") {
  if (dangerNoticeKeys.has(key)
    || matchesTranslatedNotice(text, dangerNoticeKeys)
    || /\b(expired|obstacle|hazard)\b|path\b[^.]*\bblocked\b|\bblocked\b[^.]*\bpath\b|possible edge|edge or step|समाप्त हो चुकी|किनारा या सीढ़ी|रास्ता रुका|காலாவதியாகிவிட்ட|ஓரம் அல்லது படி|பாதை தடை/i.test(text)) {
    return "danger";
  }
  if (uncertainKeys.has(key)
    || gateNoticeKeys.has(key)
    || matchesTranslatedNotice(text, uncertainKeys)
    || matchesTranslatedNotice(text, gateNoticeKeys)
    || /cannot confirm|move closer|add light|hold steady in good light|microphone blocked|microphone is not available|पुष्टि नहीं|पास लाएँ|रोशनी कम|உறுதிப்படுத்த முடியவில்லை|அருகில் கொண்டு வரவும்|வெளிச்சம் குறைவாக/i.test(text)) {
    return "warn";
  }
  if (confirmedNoticeKeys.has(key)
    || matchesTranslatedNotice(text, confirmedNoticeKeys)
    || /\b(valid|verified|confirmed|logged for today|no edge detected|clear path|checked today)\b|आज के लिए दर्ज|आगे कोई किनारा नहीं मिला|இன்றுக்காக பதிவு|முன்னால் ஓரம் எதுவும் கண்டறியப்படவில்லை/i.test(text)) {
    return "confirmed";
  }
  return "";
}

function setNoticeText(text, key = "") {
  notice.textContent = text;
  notice.dataset.verdict = noticeVerdict(String(text), key);
}

function showState(state) {
  status.textContent = `${state}${lastIntent ? ` · Intent: ${lastIntent}` : ""}`;
  confirmButton.disabled = selftestRunning || state !== STATES.CONFIRM;
  selftestButton.disabled = selftestRunning || state !== STATES.IDLE;
}

function applyLanguage() {
  document.documentElement.lang = getLang();
  langSelector.value = getLang();
  for (const [selector, key] of localizedLabels) {
    const element = document.querySelector(selector);
    if (element) element.textContent = t(key);
  }
  document.getElementById("wake").setAttribute("aria-label", `${t("ui_wake")} NetraSatya`);
  modeSelector.querySelector('option[value="floor"]').textContent = t("ui_mode_floor");
  modeSelector.querySelector('option[value="strip"]').textContent = t("ui_mode_strip");
  document.getElementById("speech-rate-label").textContent = t("ui_speech_rate").toUpperCase();
  speechRateSelect.setAttribute("aria-label", t("ui_speech_rate"));
  speechRateSelect.querySelector('option[value="0.85"]').textContent = t("speech_rate_slow");
  speechRateSelect.querySelector('option[value="1.0"]').textContent = t("speech_rate_normal");
  speechRateSelect.querySelector('option[value="1.25"]').textContent = t("speech_rate_fast");
  doseLogHeading.textContent = t("dose_log_title");
  clearLogButton.textContent = t("dose_log_clear");
  clearLogButton.setAttribute("aria-label", t("dose_log_clear"));
  wisprNote.textContent = t("ui_wispr_note");
  sampleButtons[0].textContent = t("ui_sample_strip");
  sampleButtons[1].textContent = t("ui_sample_expired");
  sampleButtons[2].textContent = t("ui_self_test");
  renderDoseLog();
}

function renderDoseLog() {
  const entries = getChecksForDate(todayKey());
  doseLog.replaceChildren();
  if (!entries.length) {
    const emptyMessage = document.createElement("p");
    emptyMessage.textContent = t("dose_log_empty");
    doseLog.append(emptyMessage);
    return;
  }

  const language = getLang();
  const languageData = stringsData?.[language] || stringsData?.en;
  const units = languageData?.units || {};
  const medicines = stripData?.medicines || [];
  const list = document.createElement("ul");
  list.className = "dose-log-list";
  const sortedEntries = [...entries].sort((first, second) => {
    const firstTime = Date.parse(first.timestamp);
    const secondTime = Date.parse(second.timestamp);
    return (Number.isFinite(secondTime) ? secondTime : 0)
      - (Number.isFinite(firstTime) ? firstTime : 0);
  });

  for (const entry of sortedEntries) {
    const medicine = medicines.find((item) => item.id === entry.generic);
    const name = entry[`spoken_${language}`]
      || medicine?.[`spoken_${language}`]
      || entry.spoken
      || medicine?.spoken
      || entry.generic;
    const unit = units[entry.unit] || entry.unit || "";
    const strength = [entry.strength, unit]
      .filter((part) => part !== undefined && part !== "")
      .join(" ");
    const item = document.createElement("li");
    item.textContent = t("dose_log_item", {
      time: entry.timeLabel || "",
      name,
      strength,
      expiry: entry.expiry || ""
    });
    list.append(item);
  }

  doseLog.append(list);
}

function speakNotice(text, onEnd) {
  const isWarning = [...uncertainKeys].some((key) => t(key) === text);
  if (isWarning) {
    playEarcon("uncertain");
    pulse([120, 60, 120]);
  }
  speak(text, getLang(), onEnd);
}

function setNotice(key, vars = {}, onEnd = null) {
  const text = t(key, vars);
  setNoticeText(text, key);
  if (key === "strip_result" || key === "strip_result_tpl") {
    playEarcon("pass");
    pulse([60, 40, 60]);
  } else if (uncertainKeys.has(key)) {
    playEarcon("uncertain");
    pulse([120, 60, 120]);
  }
  speak(text, getLang(), onEnd);
}

function changeLanguage(language) {
  const previousState = getState();
  const restartListening = previousState === STATES.LISTENING;
  const restartConfirm = previousState === STATES.CONFIRM && confirmWindowOpen;
  if (restartListening) stopListening();
  setLang(language);
  applyLanguage();

  if (restartConfirm) {
    confirmRecognitionPaused = true;
    stopConfirmRecognition();
    setNotice("lang_changed", {}, () => {
      confirmRecognitionPaused = false;
      startConfirmRecognition();
    });
  } else {
    setNotice("lang_changed", {}, restartListening ? () => wake() : null);
  }
}

function setSpokenNotice(text, onEnd = null, cue = null, noticeKey = "") {
  setNoticeText(text, noticeKey);
  if (cue) {
    playEarcon(cue);
    pulse(cue === "pass" ? [60, 40, 60] : [120, 60, 120]);
  }
  speak(text, getLang(), onEnd);
}

function stopConfirmRecognition() {
  const recognition = confirmRecognition;
  confirmRecognition = undefined;
  if (!recognition) return;
  try {
    recognition.stop();
  } catch (error) {
    if (error.name !== "InvalidStateError") console.error(error);
  }
}

function closeConfirmWindow() {
  window.clearTimeout(confirmTimeout);
  confirmTimeout = undefined;
  confirmWindowOpen = false;
  confirmRecognitionPaused = false;
  stopConfirmRecognition();
}

function matchesConfirmWindowPhrase(text, phrases) {
  const normalised = text.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
  return phrases.some((phrase) => {
    if (!/^[a-z0-9 ]+$/.test(phrase)) return normalised.includes(phrase);
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`).test(normalised);
  });
}

function finishPendingCheck(messageKey) {
  if (!pendingCheck) return;
  pendingCheck = null;
  closeConfirmWindow();
  stopSpeaking();
  transition(STATES.IDLE, "confirmation discarded");
  setNotice(messageKey);
}

function confirmPendingCheck() {
  if (!pendingCheck || getState() !== STATES.CONFIRM) return;
  const entry = pendingCheck;
  pendingCheck = null;
  closeConfirmWindow();
  appendCheck(entry, new Date());
  renderDoseLog();
  transition(STATES.IDLE, "check logged");
  playEarcon("pass");
  pulse([60, 40, 60]);
  setNotice("confirmed_logged");
}

function startConfirmRecognition() {
  if (!confirmWindowOpen || !pendingCheck || confirmRecognitionDisabled || getState() !== STATES.CONFIRM) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    setNoticeText(t("error_mic"), "error_mic");
    return;
  }

  let recognition;
  try {
    recognition = new Recognition();
    confirmRecognition = recognition;
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = { en: "en-IN", hi: "hi-IN", ta: "ta-IN" }[getLang()];
    recognition.onresult = (event) => {
      if (!confirmWindowOpen || !pendingCheck || getState() !== STATES.CONFIRM) return;
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const alternative = event.results[index][0];
        const transcript = alternative.transcript;
        const intent = parseIntent(transcript, alternative.confidence || 0, getLang()).intent;
        const confirmed = intent === "CONFIRM"
          || matchesConfirmWindowPhrase(transcript, ["yes", "log it", "हां", "पुष्टि", "உறுதி"]);
        const cancelled = intent === "CANCEL"
          || matchesConfirmWindowPhrase(transcript, ["cancel", "no"]);
        if (confirmed && alternative.confidence >= CONFIG.minConfidence) {
          confirmPendingCheck();
          return;
        }
        if (cancelled && alternative.confidence >= CONFIG.minConfidence) {
          finishPendingCheck("not_logged");
          return;
        }
      }
    };
    recognition.onerror = (event) => {
      if (["not-allowed", "service-not-allowed", "network"].includes(event.error)) {
        finishPendingCheck("mic_blocked");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        confirmRecognitionDisabled = true;
        console.error(new Error(`Confirm speech recognition failed: ${event.error}`));
      }
    };
    recognition.onend = () => {
      if (confirmRecognition === recognition) confirmRecognition = undefined;
      if (confirmWindowOpen && pendingCheck && !confirmRecognitionPaused) startConfirmRecognition();
    };
    recognition.start();
  } catch (error) {
    if (confirmRecognition === recognition) confirmRecognition = undefined;
    confirmRecognitionDisabled = true;
    setNoticeText(t("error_mic"), "error_mic");
    console.error(error);
  }
}

function openConfirmWindow() {
  if (!pendingCheck || getState() !== STATES.CONFIRM) return;
  confirmWindowOpen = true;
  confirmRecognitionDisabled = false;
  confirmTimeout = window.setTimeout(() => {
    finishPendingCheck("not_logged");
  }, CONFIG.confirmWindowMs);
  startConfirmRecognition();
}

async function speakDailySummary() {
  let strings = stringsData;
  if (!strings) {
    const response = await fetch("./data/strings.json");
    if (!response.ok) throw new Error(`Could not load strings: ${response.status}`);
    strings = await response.json();
    stringsData = strings;
  }
  const entries = getChecksForDate(todayKey());
  renderDoseLog();
  const summary = formatChecksSummary(
    entries,
    getLang(),
    strings,
    stripData ? stripData.medicines : []
  );
  setNoticeText(summary, entries.length ? "confirmed_logged" : "");
  if (entries.length) {
    playEarcon("pass");
    pulse([60, 40, 60]);
  } else {
    playEarcon("uncertain");
    pulse([120, 60, 120]);
  }
  speak(summary, getLang());
}

function showStateOnChange(newState, oldState) {
  if (newState === "LISTENING" && oldState === "IDLE") {
    lastIntent = "";
    clearHighlight();
  }
  showState(newState);
}

window.addEventListener("netrasatya-storage-unavailable", () => {
  window.setTimeout(() => {
    setNoticeText(t("storage_memory"), "storage_memory");
  }, 0);
});

showState(getState());
onStateChange(showStateOnChange);

function clearIntent() {
  lastIntent = "";
  showState(getState());
}

function clearHighlight() {
  document.getElementById("btn-floor").classList.remove("highlight");
}

function showGateResult(result, mode, stripResult, frameResults) {
  const readingsLine = document.createElement("p");
  readingsLine.textContent = [
    `meanLuma: ${result.readings.meanLuma.toFixed(1)}`,
    `stdDev: ${result.readings.stdDev.toFixed(1)}`,
    `lapVar: ${result.readings.lapVar.toFixed(1)}`,
    `glarePct: ${(result.readings.glarePct * 100).toFixed(1)}%`,
    `edgePct: ${(result.readings.edgePct * 100).toFixed(1)}%`
  ].join(", ");

  const verdictLine = document.createElement("p");
  const lines = [gatesHeading, readingsLine];
  if (!result.pass) {
    verdictLine.textContent = `Verdict: FAIL ${result.key}`;
    lines.push(verdictLine);
  } else if (mode === "floor") {
    verdictLine.textContent = `Verdict: PASS (floor: ${result.floor})`;
    lines.push(verdictLine);
  } else if (stripResult) {
    verdictLine.textContent = `Verdict: ${stripResult.status}`;
    lines.push(verdictLine);
    if (stripResult.status === "strip_result" || stripResult.status === "strip_expired") {
      const readLine = document.createElement("p");
      readLine.textContent = `Read: ${stripResult.medicine.display} ${stripResult.value} ${stripResult.unit}, expiry ${stripResult.expiry}`;
      lines.push(readLine);
    }

    const confidenceLine = document.createElement("p");
    confidenceLine.textContent = `Lowest digit confidence: ${stripResult.minDigitConf === null ? "none" : stripResult.minDigitConf}`;
    lines.push(confidenceLine);

    const firstFrameText = frameResults[0] ? frameResults[0].text.slice(0, 200) : "";
    const ocrTextLine = document.createElement("p");
    ocrTextLine.textContent = `OCR text: ${firstFrameText.replace(/\r?\n/g, " | ")}`;
    lines.push(ocrTextLine);
  }

  if (ocrStatusLine) lines.push(ocrStatusLine);
  document.getElementById("gates").replaceChildren(...lines);
}

async function loadStripData() {
  try {
    const [medicinesResponse, stringsResponse] = await Promise.all([
      fetch("./data/medicines.json"),
      fetch("./data/strings.json")
    ]);
    if (!medicinesResponse.ok || !stringsResponse.ok) {
      console.error(medicinesResponse, stringsResponse);
      return null;
    }
    const [medicineData, strings] = await Promise.all([
      medicinesResponse.json(),
      stringsResponse.json()
    ]);
    stringsData = strings;
    if (!Array.isArray(medicineData.medicines)
      || medicineData.medicines.length === 0
      || !strings.en) {
      console.error(medicineData, strings);
      return null;
    }
    setSampleMedicines(medicineData.medicines);
    sampleCatalogReady = true;
    sampleButtons[0].disabled = selftestRunning;
    sampleButtons[1].disabled = selftestRunning;
    return { medicines: medicineData.medicines, strings };
  } catch (error) {
    console.error(error);
    return null;
  }
}

function startOcr() {
  ocrStatusLine = document.createElement("p");
  ocrStatusLine.textContent = "OCR: loading";
  document.getElementById("gates").append(ocrStatusLine);

  ocrReadyPromise = Promise.all([initOcr(), loadStripData()])
    .then(([ready, data]) => {
      stripData = data;
      renderDoseLog();
      const available = ready && data !== null;
      ocrStatusLine.textContent = `OCR: ${available ? "ready" : "unavailable"}`;
      return available;
    });
}

function finishState() {
  transition(STATES.IDLE, "check complete");
}

function currentOperation(id) {
  return id === operationId;
}

function localizedMedicineName(medicine) {
  return medicine[`spoken_${getLang()}`] || medicine.spoken || medicine.display;
}

function localizedStrength(value, unit) {
  const languageStrings = stripData.strings[getLang()] || stripData.strings.en;
  return `${value} ${languageStrings.units[unit]}`;
}

async function runStripRead(frames, gateResult, operation) {
  let timeoutId;
  const timeout = new Promise((resolve) => {
    timeoutId = window.setTimeout(() => resolve(null), CONFIG.ocrReadTimeoutMs);
  });
  const read = (async () => {
    if (!await ocrReadyPromise) return null;

    const uniqueFrames = [...new Set(frames)];
    const resultsByFrame = new Map();
    for (const frame of uniqueFrames) {
      resultsByFrame.set(frame, await readFrame(frame));
    }
    return frames.map((frame) => resultsByFrame.get(frame));
  })();

  let frameResults;
  try {
    frameResults = await Promise.race([read, timeout]);
  } finally {
    window.clearTimeout(timeoutId);
  }
  if (!currentOperation(operation)) return;
  if (!frameResults) frameResults = [null];

  const result = judgeStrip(frameResults, stripData ? stripData.medicines : [], new Date());
  showGateResult(gateResult, "strip", result, frameResults);
  if (result.status === "strip_result") {
    const [year, month] = result.expiry.split("-").map(Number);
    const name = localizedMedicineName(result.medicine);
    const strength = localizedStrength(result.value, result.unit);
    const languageStrings = stripData.strings[getLang()] || stripData.strings.en;
    const resultText = t("strip_result_tpl", {
      name,
      strength,
      value: result.value,
      unit: languageStrings.units[result.unit],
      month: languageStrings.months[month - 1],
      year
    });
    const now = new Date();
    pendingCheck = {
      generic: result.medicine.generic || result.medicine.id,
      spoken: result.medicine.spoken,
      spoken_hi: result.medicine.spoken_hi || "",
      spoken_ta: result.medicine.spoken_ta || "",
      strength: result.value,
      unit: result.unit,
      expiry: result.expiry,
      dateKey: todayKey(now),
      timestamp: now.toISOString()
    };
    transition(STATES.CONFIRM, "valid strip result");
    setSpokenNotice(`${resultText} ${t("confirm_prompt")}`, openConfirmWindow, "pass", "strip_result_tpl");
  } else if (result.status === "strip_noexpiry" && result.medicine) {
    setNotice(result.status, {
      name: localizedMedicineName(result.medicine),
      strength: localizedStrength(result.value, result.unit)
    });
  } else {
    setNotice(result.status);
  }
}

async function showOutcome(result, mode, fromCamera, frames, operation) {
  if (!currentOperation(operation)) return;
  if (result.pass && mode === "strip" && fromCamera) {
    await closeCamera();
    cameraOpen = false;
  }
  if (!currentOperation(operation)) return;
  showGateResult(result, mode);
  if (!result.pass) {
    if (fromCamera && mode === "floor" && result.key === "gate_dark_floor") {
      if (torchSupported()) {
        await setTorch(true);
        if (!currentOperation(operation)) return;
        cameraOpen = true;
        setNotice(result.key);
        window.clearTimeout(torchHoldTimer);
        torchHoldTimer = window.setTimeout(() => {
          closeCamera();
          cameraOpen = false;
        }, CONFIG.torchHoldMs);
      } else {
        setNotice("no_torch");
        await closeCamera();
        cameraOpen = false;
      }
    } else {
      setNotice(result.key);
      if (fromCamera) {
        await closeCamera();
        cameraOpen = false;
      }
    }
  } else if (mode === "floor") {
    setNotice(result.floor === "edge" ? "floor_edge" : "floor_unsure");
    if (fromCamera) {
      await closeCamera();
      cameraOpen = false;
    }
  } else {
    await runStripRead(frames, result, operation);
  }
  if (currentOperation(operation) && getState() !== STATES.CONFIRM) finishState();
}

async function runCameraCheck(mode, operation) {
  window.clearTimeout(torchHoldTimer);
  try {
    if (mode === "strip") {
      await closeCamera();
      cameraOpen = false;
    }
    if (!currentOperation(operation)) return;
    await openCamera();
    cameraOpen = true;
    if (!currentOperation(operation)) {
      await closeCamera();
      cameraOpen = false;
      return;
    }
    const frames = await captureFrames(CONFIG.frames, CONFIG.frameGapMs);
    if (!currentOperation(operation)) {
      await closeCamera();
      cameraOpen = false;
      return;
    }
    transition(STATES.GATING, "camera frames captured");
    await showOutcome(evaluateFrames(frames, mode), mode, true, frames, operation);
  } catch (error) {
    if (!currentOperation(operation)) return;
    console.error(error);
    await closeCamera();
    cameraOpen = false;
    setNotice(error.name === "NotAllowedError" || error.name === "SecurityError"
      ? "perm_denied"
      : "cam_error");
    finishState();
  }
}

async function runImageCheck(frame, mode, operation) {
  if (!currentOperation(operation)) return;
  try {
    transition(STATES.GATING, "image ready");
    const frames = new Array(CONFIG.frames).fill(frame);
    await showOutcome(evaluateFrames(frames, mode), mode, false, frames, operation);
  } catch (error) {
    if (!currentOperation(operation)) return;
    console.error(error);
    setNotice("cam_error");
    finishState();
  }
}

async function handleImage(file, mode) {
  if (getState() !== "IDLE") {
    imageFile.value = "";
    return;
  }
  clearIntent();
  const operation = ++operationId;
  transition(STATES.PARSING, "image selected");
  transition(STATES.CAPTURING, "image capture");
  try {
    const frame = await frameFromFile(file);
    if (currentOperation(operation)) await runImageCheck(frame, mode, operation);
  } catch (error) {
    if (!currentOperation(operation)) return;
    console.error(error);
    setNotice("cam_error");
    finishState();
  } finally {
    imageFile.value = "";
  }
}

function handleSample(kind) {
  if (getState() !== "IDLE") return;
  initAudio();
  clearIntent();
  const operation = ++operationId;
  transition(STATES.PARSING, "sample selected");
  transition(STATES.CAPTURING, "sample capture");
  try {
    const canvas = generateSampleStrip(kind);
    const panel = document.getElementById("testpanel");
    const previous = panel.querySelector(".sample-canvas");
    if (previous) previous.remove();
    canvas.className = "sample-canvas";
    panel.append(canvas);
    runImageCheck(canvas, "strip", operation);
  } catch (error) {
    if (!currentOperation(operation)) return;
    console.error(error);
    setNotice("cam_error");
    finishState();
  }
}

function renderSelfTestResults(results) {
  const passed = results.filter((result) => result.passed).length;
  const summary = document.createElement("p");
  summary.className = results.every((result) => result.passed)
    ? "selftest-summary pass"
    : "selftest-summary";
  summary.textContent = `${passed}/11 PASS`;

  const list = document.createElement("ol");
  list.className = "selftest-results-list";
  for (const result of results) {
    const item = document.createElement("li");
    item.className = result.passed ? "selftest-pass" : "selftest-fail";
    item.textContent = `${result.id}: ${result.name} - ${result.passed ? "PASS" : "FAIL"}${result.detail ? `: ${result.detail}` : ""}`;
    list.append(item);
  }
  selftestResults.replaceChildren(summary, list);
  return passed;
}

async function startSelfTest() {
  if (selftestRunning || getState() !== STATES.IDLE) return;
  const controls = [...document.querySelectorAll("main button, main input, main select")]
    .filter((element) => element !== selftestButton);
  const priorDisabledStates = controls.map((element) => element.disabled);
  selftestRunning = true;
  for (const element of controls) element.disabled = true;
  showState(getState());
  initAudio();

  try {
    const results = await runSelfTests();
    const passed = renderSelfTestResults(results);
    const summary = `Self-test complete: ${passed} of 11 passed.`;
    setNoticeText(summary);
    playEarcon(passed === 11 ? "pass" : "uncertain");
    speak(summary, "en");
  } catch (error) {
    console.error(error);
    setNoticeText(`Self-test failed: ${error.message}`);
  } finally {
    selftestRunning = false;
    controls.forEach((element, index) => {
      const sampleButton = element === sampleButtons[0] || element === sampleButtons[1];
      element.disabled = sampleButton
        ? !sampleCatalogReady
        : priorDisabledStates[index];
    });
    showState(getState());
  }
}

function startWake() {
  if (getState() !== "IDLE" || cameraOpen || selftestRunning) return;
  initAudio();
  stopSpeaking();
  playEarcon("wake");
  pulse([40]);
  speak(t("listening"), getLang(), () => wake());
}

function stopCurrentWork() {
  const wasConfirming = getState() === STATES.CONFIRM;
  if (wasConfirming) {
    pendingCheck = null;
    closeConfirmWindow();
  }
  operationId += 1;
  window.clearTimeout(torchHoldTimer);
  stopSpeaking();
  stopListening();
  lastIntent = "";
  closeCamera().then(() => {
    cameraOpen = false;
  }).catch((error) => {
    console.error(error);
  });
  transition(STATES.IDLE, "user stopped");
  showState(STATES.IDLE);
  setNotice("cancelled");
}

function sendTyped() {
  if (!typed.value.trim() || ![ "IDLE", "LISTENING" ].includes(getState())) return;
  clearIntent();
  clearHighlight();
  const text = typed.value;
  submitTyped(text);
  typed.value = "";
}

async function initialize() {
  await loadStrings();
  applyLanguage();
  startOcr();
  initInput({
    onTranscript(text) {
      transcript.textContent = text;
    },
    onIntent(result) {
      lastIntent = result.intent;
      showState(getState());
      if (result.intent === "CHECK_FLOOR" || result.intent === "READ_STRIP") {
        const mode = result.intent === "CHECK_FLOOR" ? "floor" : "strip";
        const operation = ++operationId;
        transition(STATES.CAPTURING, "capture intent");
        setNotice(mode === "floor" ? "announce_floor" : "announce_strip", {}, () => {
          if (currentOperation(operation)) runCameraCheck(mode, operation);
        });
      } else if (result.intent === "CANCEL") {
        stopCurrentWork();
      } else if (result.intent === "REPEAT") {
        initAudio();
        repeatLast();
      } else if (result.intent === "LANG_HI" || result.intent === "LANG_TA" || result.intent === "LANG_EN") {
        changeLanguage(result.lang);
      } else if (result.intent === "HELP") {
        setNotice("help");
      } else if (result.intent === "DID_I_CHECK") {
        renderDoseLog();
        speakDailySummary().catch((error) => {
          console.error(error);
        });
      } else if (result.intent === "CONFIRM") {
        setNotice("confirm_none");
      }
    },
    onNotice(text, onEnd) {
      setNoticeText(text);
      speakNotice(text, onEnd);
    },
    onFocusButtons() {
      const floorButton = document.getElementById("btn-floor");
      floorButton.classList.add("highlight");
      floorButton.focus();
    }
  });
}

initialize();

document.getElementById("send").addEventListener("click", sendTyped);

typed.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    sendTyped();
  }
});

document.getElementById("wake").addEventListener("click", startWake);
document.getElementById("btn-stop").addEventListener("click", stopCurrentWork);
clearLogButton.addEventListener("click", () => {
  clearChecksForDate(todayKey());
  renderDoseLog();
  setNotice("dose_log_cleared");
});
confirmButton.addEventListener("click", () => {
  if (getState() !== STATES.CONFIRM) return;
  initAudio();
  confirmPendingCheck();
});

didICheckButton.addEventListener("click", () => {
  if (getState() !== STATES.IDLE) return;
  initAudio();
  clearIntent();
  renderDoseLog();
  submitTyped("did i check");
});

let previousSpaceAt = 0;
document.addEventListener("keydown", (event) => {
  if (event.key !== " " || event.repeat) return;
  const target = event.target;
  if (target instanceof HTMLButtonElement) {
    event.preventDefault();
    event.stopImmediatePropagation();
    target.click();
    return;
  }
  if (target === typed || target === wisprKeyInput) return;
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
    previousSpaceAt = 0;
    event.stopImmediatePropagation();
    return;
  }

  event.preventDefault();
  event.stopImmediatePropagation();
  const now = Date.now();
  if (previousSpaceAt && now - previousSpaceAt <= CONFIG.wakeDoubleSpaceMs) {
    previousSpaceAt = 0;
    startWake();
  } else {
    previousSpaceAt = now;
  }
}, true);

document.getElementById("btn-floor").addEventListener("click", () => {
  if (getState() !== "IDLE") return;
  clearIntent();
  clearHighlight();
  submitTyped("floor");
});

document.getElementById("btn-strip").addEventListener("click", () => {
  if (getState() !== "IDLE") return;
  clearIntent();
  clearHighlight();
  submitTyped("strip");
});

document.getElementById("btn-repeat").addEventListener("click", () => {
  if (getState() !== "IDLE") return;
  clearIntent();
  clearHighlight();
  submitTyped("repeat");
});

langSelector.addEventListener("change", () => {
  initAudio();
  changeLanguage(langSelector.value);
});

wisprKeyInput.addEventListener("input", () => {
  const key = setWisprKey(wisprKeyInput.value);
  wisprNote.hidden = Boolean(key);
});

imageFile.addEventListener("change", () => {
  const file = imageFile.files[0];
  if (file) handleImage(file, modeSelector.value);
});

sampleButtons[0].addEventListener("click", () => handleSample("valid"));
sampleButtons[1].addEventListener("click", () => handleSample("expired"));
selftestButton.addEventListener("click", startSelfTest);
