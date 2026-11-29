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
import { CONFIG } from "./config.js";
import { closeCamera, captureFrames, frameFromFile, openCamera, torchSupported, setTorch } from "./camera.js";
import { evaluateFrames } from "./gates.js";
import { initOcr, readFrame, judgeStrip } from "./ocr.js";
import { generateSampleStrip } from "./selftest.js";

const status = document.getElementById("status");
const transcript = document.getElementById("transcript");
const typed = document.getElementById("typed");
const notice = document.getElementById("notice");
const langSelector = document.getElementById("lang");
const wisprKeyInput = document.getElementById("wispr-key");
const wisprNote = wisprKeyInput.nextElementSibling;
let lastIntent = "";
let cameraOpen = false;
let torchHoldTimer;
let ocrStatusLine;
let ocrReadyPromise;
let stripData;
let operationId = 0;
const gatesHeading = document.querySelector("#gates h2");
const modeSelector = document.getElementById("mode");
const imageFile = document.getElementById("image-file");
const sampleButtons = document.querySelectorAll("#testpanel button");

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
  ["#btn-stop", "ui_stop"],
  ["#gates h2", "ui_gates"],
  ["#testpanel h2", "ui_test_panel"],
  ["label[for='mode']", "ui_mode"],
  ["label[for='image-file']", "ui_image"],
  ["label[for='wispr-key']", "ui_wispr_key"]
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
  "speech_fail"
]);

function showState(state) {
  status.textContent = `${state}${lastIntent ? ` · Intent: ${lastIntent}` : ""}`;
}

function applyLanguage() {
  langSelector.value = getLang();
  for (const [selector, key] of localizedLabels) {
    const element = document.querySelector(selector);
    if (element) element.textContent = t(key);
  }
  document.getElementById("wake").setAttribute("aria-label", `${t("ui_wake")} NetraSatya`);
  sampleButtons[0].textContent = t("ui_sample_strip");
  sampleButtons[1].textContent = t("ui_sample_expired");
  sampleButtons[2].textContent = t("ui_self_test");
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
  notice.textContent = text;
  if (key === "strip_result" || key === "strip_result_tpl") {
    playEarcon("pass");
    pulse([60, 40, 60]);
  } else if (uncertainKeys.has(key)) {
    playEarcon("uncertain");
    pulse([120, 60, 120]);
  }
  speak(text, getLang(), onEnd);
}

function showStateOnChange(newState, oldState) {
  if (newState === "LISTENING" && oldState === "IDLE") {
    lastIntent = "";
    clearHighlight();
  }
  showState(newState);
}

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
    if (!Array.isArray(medicineData.medicines)
      || medicineData.medicines.length === 0
      || !strings.en) {
      console.error(medicineData, strings);
      return null;
    }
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
    setNotice("strip_result_tpl", {
      name,
      strength,
      value: result.value,
      unit: languageStrings.units[result.unit],
      month: languageStrings.months[month - 1],
      year
    });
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
  if (currentOperation(operation)) finishState();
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

function startWake() {
  if (getState() !== "IDLE" || cameraOpen) return;
  initAudio();
  stopSpeaking();
  playEarcon("wake");
  pulse([40]);
  speak(t("listening"), getLang(), () => wake());
}

function stopCurrentWork() {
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
        setLang(result.lang);
        applyLanguage();
        setNotice("lang_changed");
      } else if (result.intent === "HELP") {
        setNotice("help");
      } else if (result.intent === "DID_I_CHECK") {
        setNotice("did_none");
      } else if (result.intent === "CONFIRM") {
        setNotice("confirm_none");
      }
    },
    onNotice(text, onEnd) {
      notice.textContent = text;
      const spokenText = text === "Speech not supported in this browser. Use the typed box."
        ? t("error_mic")
        : text;
      speakNotice(spokenText, onEnd);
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
  setLang(langSelector.value);
  applyLanguage();
  setNotice("lang_changed");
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
