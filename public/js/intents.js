export const KEYWORDS = Object.freeze({
  CHECK_FLOOR: ["floor", "फर्श", "தரை"],
  READ_STRIP: ["strip", "tablet", "दवा", "மாத்திரை"],
  CONFIRM: ["confirm", "haan", "हाँ", "ஆம்"],
  CANCEL: ["stop", "band karo", "बंद करो", "நிறுத்து"],
  REPEAT: ["repeat", "dobara"],
  HELP: ["help", "madad"],
  DID_I_CHECK: [
    "did i check",
    "what did i check",
    "check log",
    "क्या मैंने जाँच की",
    "मैंने क्या जाँचा",
    "நான் சரிபார்த்தேனா"
  ],
  LANG_HI: ["hindi", "हिंदी", "हिन्दी"],
  LANG_TA: ["tamil", "தமிழ்"],
  LANG_EN: ["english", "अंग्रेज़ी", "अंग्रेजी", "ஆங்கிலம்"],
  CUES: ["nahi", "नहीं", "wait", "ruko", "illai", "இல்லை"]
});

const INTENT_PRECEDENCE = [
  "CANCEL",
  "DID_I_CHECK",
  "CONFIRM",
  "REPEAT",
  "HELP"
];

const LANGUAGE_PRECEDENCE = ["LANG_HI", "LANG_TA", "LANG_EN"];
const TEXT_INTENTS = [
  ...INTENT_PRECEDENCE,
  "CHECK_FLOOR",
  "READ_STRIP",
  ...LANGUAGE_PRECEDENCE
];
const ROMAN_KEYWORD = /^[a-z0-9 ]+$/;

function normalise(text) {
  return String(text).normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function includesKeyword(text, keyword) {
  if (!ROMAN_KEYWORD.test(keyword)) {
    return text.includes(keyword);
  }

  const boundary = "[^a-z0-9]";
  return new RegExp(`(?:^|${boundary})${escapeRegExp(keyword)}(?=$|${boundary})`).test(text);
}

function containsIntentKeyword(text) {
  return TEXT_INTENTS.some((intent) => (
    KEYWORDS[intent].some((keyword) => includesKeyword(text, keyword))
  ));
}

function lastCuePosition(text) {
  let lastPosition = -1;

  for (const cue of KEYWORDS.CUES) {
    if (ROMAN_KEYWORD.test(cue)) {
      const boundary = "[^a-z0-9]";
      const expression = new RegExp(`(?:^|${boundary})${escapeRegExp(cue)}(?=$|${boundary})`, "g");
      for (const match of text.matchAll(expression)) {
        lastPosition = Math.max(lastPosition, match.index + match[0].length);
      }
    } else {
      let position = text.indexOf(cue);
      while (position !== -1) {
        lastPosition = Math.max(lastPosition, position + cue.length);
        position = text.indexOf(cue, position + cue.length);
      }
    }
  }

  return lastPosition;
}

function languageFor(intent, lang) {
  if (intent === "LANG_HI") return "hi";
  if (intent === "LANG_TA") return "ta";
  if (intent === "LANG_EN") return "en";
  return lang;
}

function resolveIntent(text, lang) {
  for (const intent of INTENT_PRECEDENCE) {
    if (KEYWORDS[intent].some((keyword) => includesKeyword(text, keyword))) {
      return { intent, ambiguous: false, lang };
    }
  }

  const checkFloor = KEYWORDS.CHECK_FLOOR.some((keyword) => includesKeyword(text, keyword));
  const readStrip = KEYWORDS.READ_STRIP.some((keyword) => includesKeyword(text, keyword));
  if (checkFloor && readStrip) {
    return { intent: "ASK_WHICH", ambiguous: true, lang };
  }
  if (checkFloor) {
    return { intent: "CHECK_FLOOR", ambiguous: false, lang };
  }
  if (readStrip) {
    return { intent: "READ_STRIP", ambiguous: false, lang };
  }

  for (const intent of LANGUAGE_PRECEDENCE) {
    if (KEYWORDS[intent].some((keyword) => includesKeyword(text, keyword))) {
      return {
        intent,
        ambiguous: false,
        lang: languageFor(intent, lang)
      };
    }
  }

  return { intent: "HELP", ambiguous: false, lang };
}

export function parseIntent(text, confidence, lang) {
  const normalised = normalise(text);
  const cuePosition = lastCuePosition(normalised);
  if (cuePosition === -1) {
    return resolveIntent(normalised, lang);
  }

  const afterCue = normalised.slice(cuePosition).trim();
  return resolveIntent(
    containsIntentKeyword(afterCue) ? afterCue : normalised,
    lang
  );
}