import { getState, onStateChange, STATES, transition } from "./state.js";
import { loadStrings, t } from "./output.js";
import { initInput, submitTyped, wake, setWisprKey } from "./input.js";
import { CONFIG } from "./config.js";
import { closeCamera, captureFrames, frameFromFile, openCamera, torchSupported, setTorch } from "./camera.js";
import { evaluateFrames } from "./gates.js";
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

function showGateResult(result, mode) {
  const readingsLine = document.createElement("p");
  readingsLine.textContent = [
    `meanLuma: ${result.readings.meanLuma.toFixed(1)}`,
    `stdDev: ${result.readings.stdDev.toFixed(1)}`,
    `lapVar: ${result.readings.lapVar.toFixed(1)}`,
    `glarePct: ${(result.readings.glarePct * 100).toFixed(1)}%`,
    `edgePct: ${(result.readings.edgePct * 100).toFixed(1)}%`
  ].join(", ");

  const verdictLine = document.createElement("p");
  if (!result.pass) {
    verdictLine.textContent = `Verdict: FAIL ${result.key}`;
  } else if (mode === "strip") {
    verdictLine.textContent = "Verdict: PASS (strip: gates only)";
  } else {
    verdictLine.textContent = `Verdict: PASS (floor: ${result.floor})`;
  }
  document.getElementById("gates").replaceChildren(gatesHeading, readingsLine, verdictLine);
}

function setNotice(key) {
  notice.textContent = t(key);
}

function finishState() {
  transition(STATES.IDLE, "check complete");
}

async function showOutcome(result, mode, fromCamera) {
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
  } else if (fromCamera) {
    await closeCamera();
    cameraOpen = false;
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
    await showOutcome(evaluateFrames(frames, mode), mode, true);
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
    await showOutcome(evaluateFrames(new Array(CONFIG.frames).fill(frame), mode), mode, false);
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
