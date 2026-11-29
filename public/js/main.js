import { getState, onStateChange, STATES, transition } from "./state.js";
import { loadStrings, t } from "./output.js";
import { initInput, submitTyped, wake, setWisprKey } from "./input.js";
import { CONFIG } from "./config.js";
import { closeCamera, captureFrames, frameFromFile, openCamera, torchSupported, setTorch } from "./camera.js";
import { evaluateFrames } from "./gates.js";
import { initOcr, readFrame, judgeStrip } from "./ocr.js";
import { generateSampleStrip } from "./selftest.js";

const status = document.getElementById("status");
const transcript = document.getElementById("transcript");
const typed = document.getElementById("typed");
const notice = document.getElementById("notice");
const wisprKeyInput = document.getElementById("wispr-key");
const wisprNote = wisprKeyInput.nextElementSibling;
let lastIntent = "";
let cameraOpen = false;
let torchHoldTimer;
let ocrStatusLine;
let ocrReadyPromise;
let stripData;
const gatesHeading = document.querySelector("#gates h2");
const modeSelector = document.getElementById("mode");
const imageFile = document.getElementById("image-file");
const sampleButtons = document.querySelectorAll("#testpanel button");

function showState(state) {
  status.textContent = `${state}${lastIntent ? ` · Intent: ${lastIntent}` : ""}`;
}

showState(getState());
onStateChange((newState, oldState) => {
  if (newState === "LISTENING" && oldState === "IDLE") {
    lastIntent = "";
    clearHighlight();
  }
  showState(newState);
});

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

function setNotice(key) {
  notice.textContent = t(key);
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
    return { medicines: medicineData.medicines, strings: strings.en };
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

async function runStripRead(frames, gateResult) {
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
  if (!frameResults) frameResults = [null];

  const result = judgeStrip(frameResults, stripData ? stripData.medicines : [], new Date());
  showGateResult(gateResult, "strip", result, frameResults);
  if (result.status === "strip_result") {
    const [year, month] = result.expiry.split("-").map(Number);
    notice.textContent = t("strip_result", {
      name: result.medicine.display,
      value: result.value,
      unit: stripData.strings.units[result.unit],
      month: stripData.strings.months[month - 1],
      year
    });
  } else {
    setNotice(result.status);
  }
}

async function showOutcome(result, mode, fromCamera, frames) {
  if (result.pass && mode === "strip" && fromCamera) {
    await closeCamera();
    cameraOpen = false;
  }
  showGateResult(result, mode);
  if (!result.pass) {
    if (fromCamera && mode === "floor" && result.key === "gate_dark_floor") {
      if (torchSupported()) {
        await setTorch(true);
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
    await runStripRead(frames, result);
  }
  finishState();
}

async function runCameraCheck(mode) {
  window.clearTimeout(torchHoldTimer);
  try {
    if (mode === "strip") {
      await closeCamera();
      cameraOpen = false;
    }
    await openCamera();
    cameraOpen = true;
    const frames = await captureFrames(CONFIG.frames, CONFIG.frameGapMs);
    transition(STATES.GATING, "camera frames captured");
    await showOutcome(evaluateFrames(frames, mode), mode, true, frames);
  } catch (error) {
    await closeCamera();
    cameraOpen = false;
    setNotice(error.name === "NotAllowedError" || error.name === "SecurityError"
      ? "perm_denied"
      : "cam_error");
    finishState();
  }
}

async function runImageCheck(frame, mode) {
  try {
    transition(STATES.GATING, "image ready");
    const frames = new Array(CONFIG.frames).fill(frame);
    await showOutcome(evaluateFrames(frames, mode), mode, false, frames);
  } catch (error) {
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
  transition(STATES.PARSING, "image selected");
  transition(STATES.CAPTURING, "image capture");
  try {
    const frame = await frameFromFile(file);
    await runImageCheck(frame, mode);
  } catch (error) {
    setNotice("cam_error");
    finishState();
  } finally {
    imageFile.value = "";
  }
}

function handleSample(kind) {
  if (getState() !== "IDLE") return;
  clearIntent();
  transition(STATES.PARSING, "sample selected");
  transition(STATES.CAPTURING, "sample capture");
  try {
    const canvas = generateSampleStrip(kind);
    const panel = document.getElementById("testpanel");
    const previous = panel.querySelector(".sample-canvas");
    if (previous) previous.remove();
    canvas.className = "sample-canvas";
    panel.append(canvas);
    runImageCheck(canvas, "strip");
  } catch (error) {
    setNotice("cam_error");
    finishState();
  }
}

async function initialize() {
  await loadStrings();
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
        setNotice(mode === "floor" ? "announce_floor" : "announce_strip");
        transition(STATES.CAPTURING, "capture intent");
        runCameraCheck(mode);
      } else if (result.intent === "CANCEL") {
        window.clearTimeout(torchHoldTimer);
        closeCamera();
        cameraOpen = false;
      }
    },
    onNotice(text) {
      notice.textContent = text;
    },
    onFocusButtons() {
      const floorButton = document.getElementById("btn-floor");
      floorButton.classList.add("highlight");
      floorButton.focus();
    }
  });
}

initialize();

function sendTyped() {
  if (!typed.value.trim() || ![ "IDLE", "LISTENING" ].includes(getState())) return;
  clearIntent();
  clearHighlight();
  const text = typed.value;
  submitTyped(text);
  typed.value = "";
}

document.getElementById("send").addEventListener("click", sendTyped);

typed.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    sendTyped();
  }
});

document.getElementById("wake").addEventListener("click", () => {
  if (cameraOpen) return;
  wake();
});

document.addEventListener("keydown", (event) => {
  if (event.key === " " && !event.repeat && event.target instanceof HTMLButtonElement) {
    event.target.click();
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
