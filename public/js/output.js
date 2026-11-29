const supportedLanguages = ["en", "hi", "ta"];
let language = "en";
let stringsData;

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
