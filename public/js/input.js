import { CONFIG } from "./config.js";
import { getState, STATES, transition } from "./state.js";
import { KEYWORDS, parseIntent } from "./intents.js";
import { getLang, t } from "./output.js";

let handlers = {};
let activeAdapter;
let sessionId = 0;
let adapterRunning = false;
let adapterEnded = false;
let adapterErrorSeen = false;
let finalTranscripts = [];
let latestInterim = "";
let lastFinalConfidence = 0;
let failureCount = 0;
let silenceTimer;
let noSpeechTimer;
let wisprKey = "";
let previousSpaceAt = 0;

const chromeAdapter = {
  name: "chrome",
  start(lang, adapterHandlers) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      throw new Error("Speech recognition is not supported.");
    }

    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;
    recognition.onresult = adapterHandlers.onresult;
    recognition.onerror = adapterHandlers.onerror;
    recognition.onend = adapterHandlers.onend;
    recognition.start();
    return recognition;
  },
  stop(recognition) {
    if (recognition) {
      recognition.stop();
    }
  }
};

const wisprAdapter = {
  name: "wispr",
  start(lang, adapterHandlers) {
    adapterHandlers.onerror("not-configured");
  },
  stop() {}
};

function recognitionLanguage() {
  const localeByLanguage = {
    en: "en-IN",
    hi: "hi-IN",
    ta: "ta-IN"
  };
  return localeByLanguage[getLang()];
}

function clearTimers() {
  window.clearTimeout(silenceTimer);
  window.clearTimeout(noSpeechTimer);
  silenceTimer = undefined;
  noSpeechTimer = undefined;
}

function transcriptText() {
  return [...finalTranscripts, latestInterim].filter(Boolean).join(" ").trim();
}

function isLastWordCue(text) {
  const normalised = text.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
  for (const cue of KEYWORDS.CUES) {
    if (/[^\u0000-\u007f]/.test(cue)) {
      if (normalised.endsWith(cue)) return true;
    } else if (new RegExp(`(?:^|[^a-z0-9])${cue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`).test(normalised)) {
      return true;
    }
  }
  return false;
}

function resetTranscript() {
  finalTranscripts = [];
  latestInterim = "";
  lastFinalConfidence = 0;
}

function resetNoSpeechTimer(currentSession) {
  window.clearTimeout(noSpeechTimer);
  noSpeechTimer = window.setTimeout(() => {
    if (currentSession === sessionId && getState() === STATES.LISTENING) {
      handleFailure();
    }
  }, CONFIG.noSpeechTimeoutMs);
}

function startAdapter() {
  const currentSession = sessionId;
  adapterEnded = false;
  adapterErrorSeen = false;

  try {
    activeAdapter = chromeAdapter;
    const recognition = activeAdapter.start(recognitionLanguage(), {
      onresult(event) {
        if (currentSession !== sessionId || getState() !== STATES.LISTENING) return;

        finalTranscripts = [];
        latestInterim = "";
        let latestFinalConfidenceForEvent;
        for (let index = 0; index < event.results.length; index += 1) {
          const result = event.results[index];
          const transcript = result[0].transcript.trim();
          if (result.isFinal) {
            if (transcript) finalTranscripts.push(transcript);
            latestFinalConfidenceForEvent = result[0].confidence || 0;
          } else if (transcript) {
            latestInterim = transcript;
          }
        }
        if (latestFinalConfidenceForEvent !== undefined) {
          lastFinalConfidence = latestFinalConfidenceForEvent;
        }

        const text = transcriptText();
        handlers.onTranscript?.(text, Boolean(event.results[event.results.length - 1]?.isFinal));
        window.clearTimeout(noSpeechTimer);
        window.clearTimeout(silenceTimer);
        silenceTimer = window.setTimeout(() => {
          if (currentSession === sessionId && getState() === STATES.LISTENING) {
            commitSpeech(text, lastFinalConfidence);
          }
        }, isLastWordCue(text) ? CONFIG.silenceCommitCueMs : CONFIG.silenceCommitMs);
      },
      onerror(error) {
        if (currentSession !== sessionId || getState() !== STATES.LISTENING) return;
        const errorName = typeof error === "string" ? error : error.error;
        if (errorName === "aborted") {
          adapterErrorSeen = true;
          return;
        }
        if (errorName === "not-allowed" || errorName === "service-not-allowed") {
          finishListening();
          handlers.onNotice?.(t("perm_denied"));
          transition(STATES.IDLE, "microphone permission denied");
          return;
        }
        adapterErrorSeen = true;
        handleFailure();
      },
      onend() {
        if (currentSession !== sessionId || adapterEnded) return;
        adapterEnded = true;
        adapterRunning = false;
        if (getState() !== STATES.LISTENING) return;
        if (transcriptText()) {
          commitSpeech(transcriptText(), lastFinalConfidence);
        } else if (!adapterErrorSeen) {
          handleFailure();
        } else {
          startAdapter();
        }
      }
    });
    activeAdapter.recognition = recognition;
    adapterRunning = true;
    resetNoSpeechTimer(currentSession);
  } catch (error) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      finishListening();
      handlers.onNotice?.(t("perm_denied"));
      transition(STATES.IDLE, "microphone permission denied");
    } else if (error.message === "Speech recognition is not supported.") {
      finishListening();
      handlers.onNotice?.("Speech not supported in this browser. Use the typed box.");
      transition(STATES.IDLE, "speech recognition unavailable");
    } else {
      finishListening();
      transition(STATES.IDLE, "speech recognition could not start");
      throw error;
    }
  }
}

function finishListening() {
  clearTimers();
  adapterEnded = true;
  if (adapterRunning) {
    adapterRunning = false;
    try {
      activeAdapter?.stop(activeAdapter.recognition);
    } catch (error) {
      if (error.name !== "InvalidStateError") throw error;
    }
  }
}

function handleFailure() {
  if (getState() !== STATES.LISTENING) return;
  window.clearTimeout(silenceTimer);
  failureCount += 1;
  handlers.onNotice?.(t("speech_fail"));
  resetTranscript();

  if (failureCount >= CONFIG.failuresBeforeButtons) {
    finishListening();
    transition(STATES.IDLE, "speech failure limit reached");
    handlers.onFocusButtons?.();
    return;
  }

  if (adapterEnded) {
    startAdapter();
  } else {
    resetNoSpeechTimer(sessionId);
  }
}

function noticeForIntent(result) {
  const noticeKeys = {
    CHECK_FLOOR: "announce_floor",
    READ_STRIP: "announce_strip",
    CANCEL: "stopped",
    DID_I_CHECK: "did_none",
    CONFIRM: "confirm_none",
    REPEAT: "repeat_none",
    HELP: "help"
  };
  if (noticeKeys[result.intent]) {
    handlers.onNotice?.(t(noticeKeys[result.intent]));
  } else if (result.intent.startsWith("LANG_")) {
    handlers.onNotice?.(t("lang_set", { language: result.lang }));
  }
}

function processText(text, confidence, typed) {
  if (getState() !== STATES.PARSING) return;
  const parsed = parseIntent(text, confidence, getLang());

  if (confidence !== 0 && confidence < CONFIG.minConfidence) {
    transition(STATES.LISTENING, "low-confidence speech");
    handleFailure();
    return;
  }
  if (parsed.intent === "CONFIRM" && confidence === 0) {
    transition(STATES.LISTENING, "unconfirmed speech");
    handleFailure();
    return;
  }

  failureCount = 0;
  const result = {
    ...parsed,
    text,
    confidence,
    typed
  };

  if (result.intent === "ASK_WHICH") {
    handlers.onNotice?.(t("ask_which"));
    transition(STATES.LISTENING, "ambiguous floor or strip request");
    resetTranscript();
    startAdapter();
    return;
  }

  noticeForIntent(result);
  handlers.onIntent?.(result);
  if (getState() === STATES.PARSING) {
    transition(STATES.IDLE, "intent handled");
  }
}

function commitSpeech(text, confidence) {
  if (getState() !== STATES.LISTENING) return;
  clearTimers();
  finishListening();
  if (!text.trim()) {
    handleFailure();
    return;
  }
  transition(STATES.PARSING, "speech committed");
  handlers.onTranscript?.(text, true);
  processText(text, confidence, false);
}

function beginParsing(text, confidence, typed) {
  clearTimers();
  finishListening();
  resetTranscript();
  handlers.onTranscript?.(text, true);
  transition(STATES.PARSING, typed ? "typed text submitted" : "intent button pressed");
  processText(text, confidence, typed);
}

export function initInput(inputHandlers) {
  handlers = inputHandlers;
  activeAdapter = chromeAdapter;

  document.addEventListener("keydown", (event) => {
    if (event.key !== " ") return;
    if (event.repeat) return;
    const target = event.target;
    if (target?.id === "typed" || target?.id === "wispr-key") {
      previousSpaceAt = 0;
      return;
    }
    event.preventDefault();

    const now = Date.now();
    if (previousSpaceAt && now - previousSpaceAt <= CONFIG.wakeDoubleSpaceMs) {
      previousSpaceAt = 0;
      wake();
    } else {
      previousSpaceAt = now;
    }
  });
}

export function wake() {
  if (getState() !== STATES.IDLE) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    handlers.onNotice?.("Speech not supported in this browser. Use the typed box.");
    return;
  }

  sessionId += 1;
  failureCount = 0;
  resetTranscript();
  transition(STATES.LISTENING, "wake");
  startAdapter();
}

export function stopListening() {
  sessionId += 1;
  finishListening();
  if (getState() === STATES.LISTENING) {
    transition(STATES.IDLE, "listening stopped");
  }
}

export function submitTyped(text) {
  if (getState() !== STATES.IDLE && getState() !== STATES.LISTENING) return;
  if (!String(text).trim()) return;

  sessionId += 1;
  beginParsing(String(text), 1, true);
}

export function setWisprKey(key) {
  wisprKey = String(key);
  return wisprKey;
}