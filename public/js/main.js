import { getState, onStateChange } from "./state.js";
import { loadStrings } from "./output.js";
import { initInput, submitTyped, wake, setWisprKey } from "./input.js";

const status = document.getElementById("status");
const transcript = document.getElementById("transcript");
const typed = document.getElementById("typed");
const notice = document.getElementById("notice");
const wisprKeyInput = document.getElementById("wispr-key");
const wisprNote = wisprKeyInput.nextElementSibling;
let lastIntent = "";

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

async function initialize() {
  await loadStrings();
  initInput({
    onTranscript(text) {
      transcript.textContent = text;
    },
    onIntent(result) {
      lastIntent = result.intent;
      showState(getState());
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
  wake();
});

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
