const supportedLanguages = ["en", "hi", "ta"];
const speechLocales = {
  en: "en-IN",
  hi: "hi-IN",
  ta: "ta-IN"
};
let language = "en";
let stringsData;
let audioContext;
let speechRun = 0;
let lastSpoken;

export async function loadStrings() {
  const response = await fetch("./data/strings.json");
  if (!response.ok) {
    throw new Error(`Could not load strings: ${response.status}`);
  }
  stringsData = await response.json();
}

export function t(key, vars = {}) {
  if (!stringsData) {
    throw new Error("Strings have not been loaded.");
  }

  const localized = stringsData[language].strings[key];
  const text = localized === undefined
    ? stringsData.en.strings[key]
    : localized;

  if (text === undefined) {
    console.error(`Unknown string key: ${key}`);
    return "";
  }

  return text.replace(/\{([^{}]+)\}/g, (placeholder, name) => (
    Object.prototype.hasOwnProperty.call(vars, name)
      ? String(vars[name])
      : placeholder
  ));
}

export function setLang(code) {
  if (supportedLanguages.includes(code)) {
    language = code;
  }
}

export function getLang() {
  return language;
}

function getAudioContext() {
  if (audioContext) return audioContext;
  if (typeof window === "undefined") return null;

  try {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) return null;
    audioContext = new AudioContextConstructor();
    return audioContext;
  } catch {
    return null;
  }
}

function scheduleTone(context, frequency, start, duration) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.16, start + 0.015);
  gain.gain.setValueAtTime(0.16, start + Math.max(0.02, duration - 0.025));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

export function initAudio() {
  const context = getAudioContext();
  if (!context) return;
  try {
    if (context.state !== "suspended") return;
    const resumed = context.resume();
    if (resumed && typeof resumed.catch === "function") resumed.catch(() => {});
  } catch {
    // Audio may be unavailable until a later user gesture.
  }
}

export function playEarcon(type) {
  const cues = {
    wake: [[520, 0, 0.08], [780, 0.08, 0.08]],
    pass: [[587, 0, 0.1], [740, 0.1, 0.1]],
    uncertain: [[330, 0, 0.1], [277, 0.14, 0.1]]
  };
  if (!cues[type]) return;

  const play = () => {
    if (!audioContext || audioContext.state !== "running") return;
    const start = audioContext.currentTime + 0.01;
    for (const [frequency, offset, duration] of cues[type]) {
      scheduleTone(
        audioContext,
        frequency,
        start + offset,
        duration
      );
    }
  };

  try {
    const context = getAudioContext();
    if (!context) return;
    if (context.state === "running") {
      play();
    } else if (context.state === "suspended") {
      const resumed = context.resume();
      if (resumed && typeof resumed.then === "function") {
        resumed.then(play).catch(() => {});
      }
    }
  } catch {
    return;
  }
}

export function pulse(pattern) {
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    navigator.vibrate(pattern);
  } catch {
    return;
  }
}

function safeCancelSpeech() {
  try {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
  } catch {
    return;
  }
}

export function speak(text, lang = "en", onEnd = null) {
  const run = ++speechRun;
  safeCancelSpeech();
  const spokenLang = speechLocales[lang] ? lang : "en";
  const spokenText = String(text);
  lastSpoken = { text: spokenText, lang: spokenLang };

  let completed = false;
  const finish = () => {
    if (completed) return;
    completed = true;
    if (run !== speechRun) return;
    if (typeof onEnd === "function") onEnd();
  };

  let synthesis;
  let Utterance;
  try {
    synthesis = typeof window === "undefined" ? null : window.speechSynthesis;
    Utterance = typeof window === "undefined" ? null : window.SpeechSynthesisUtterance;
  } catch {
    finish();
    return;
  }
  if (!synthesis || !Utterance) {
    finish();
    return;
  }

  try {
    const utterance = new Utterance(spokenText);
    utterance.lang = speechLocales[spokenLang];
    const speechRate = typeof document === "undefined"
      ? 1.0
      : parseFloat(document.getElementById("speech-rate")?.value) || 1.0;
    utterance.rate = speechRate;
    utterance.onend = finish;
    utterance.onerror = finish;
    let voices = [];
    if (typeof synthesis.getVoices === "function") {
      try {
        voices = synthesis.getVoices();
      } catch {
        voices = [];
      }
    }
    const matchingVoice = voices.find((voice) => (
      typeof voice.lang === "string"
      && voice.lang.toLowerCase().startsWith(speechLocales[spokenLang].toLowerCase())
    ));
    const englishVoice = voices.find((voice) => (
      typeof voice.lang === "string" && voice.lang.toLowerCase().startsWith("en")
    ));
    if (matchingVoice) {
      utterance.voice = matchingVoice;
    } else if (spokenLang !== "en" && englishVoice) {
      utterance.voice = englishVoice;
    }
    synthesis.speak(utterance);
  } catch {
    finish();
  }
}

export function stopSpeaking() {
  speechRun += 1;
  safeCancelSpeech();
}

export function repeatLast() {
  if (lastSpoken) {
    speak(lastSpoken.text, lastSpoken.lang);
    return;
  }
  speak(t("ready"), language);
}
