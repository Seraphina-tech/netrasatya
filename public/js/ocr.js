import { CONFIG } from "./config.js";

let worker;
let workerReady;

export function initOcr() {
  if (workerReady) return workerReady;

  workerReady = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
    script.onload = async () => {
      try {
        worker = await window.Tesseract.createWorker("eng");
        resolve(true);
      } catch (error) {
        console.error(error);
        resolve(false);
      }
    };
    script.onerror = (error) => {
      console.error(error);
      resolve(false);
    };
    document.head.append(script);
  });

  return workerReady;
}

export async function readFrame(canvas) {
  if (!worker) return null;

  try {
    const result = await worker.recognize(canvas);
    const lines = result.data.blocks.flatMap((block) => (
      block.paragraphs.flatMap((paragraph) => paragraph.lines)
    ));
    if (!Array.isArray(result.data.symbols)) return null;
    if (result.data.symbols.length === 0 || lines.length === 0) {
      return { text: "", conf: [] };
    }

    let text = "";
    const conf = [];
    lines.forEach((line, lineIndex) => {
      if (lineIndex > 0) {
        text += "\n";
        conf.push(100);
      }

      const words = line.words.filter((word) => (
        Array.isArray(word.symbols) && word.symbols.length > 0
      ));
      words.forEach((word, wordIndex) => {
        if (wordIndex > 0) {
          text += " ";
          conf.push(100);
        }

        word.symbols.forEach((symbol) => {
          for (const character of symbol.text) {
            text += character;
            conf.push(symbol.confidence);
          }
        });
      });
    });

    return { text, conf };
  } catch (error) {
    console.error(error);
    return null;
  }
}

function normalizedText(frame) {
  const source = frame.text.toLowerCase();
  let text = "";
  const confidence = [];

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (/\s/.test(character)) {
      if (text.endsWith(" ")) continue;
      text += " ";
    } else {
      text += character;
    }
    confidence.push(Number.isFinite(frame.conf[index]) ? frame.conf[index] : 0);
  }

  return { text, confidence };
}

function strengthTokens(text, confidence) {
  const tokens = [];
  const pattern = /(^|[^\d.-])(\d+(?:\.\d+)?)[ ]?(mg|mcg|g|ml)(?![a-z])/g;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    const numberStart = match.index + match[1].length;
    const numberEnd = numberStart + match[2].length;
    const digitConfidence = [];
    for (let index = numberStart; index < numberEnd; index += 1) {
      if (/\d/.test(text[index])) digitConfidence.push(confidence[index]);
    }
    tokens.push({
      value: Number(match[2]),
      unit: match[3],
      digitConfidence
    });
  }

  return tokens;
}

function withoutDateNumbers(text) {
  const blank = (match) => " ".repeat(match.length);
  return text
    .replace(
      /\b(?:mfg|exp(?:iry)?(?:\s+date)?)(?:\s*[:.]?\s*)(?:0[1-9]|1[0-2]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:[ ./:\\-]+)(?:20\d{2}|\d{2})\b/gi,
      blank
    )
    .replace(/\b(?:0[1-9]|1[0-2])[ ./:\\-]+(?:20\d{2}|\d{2})\b/gi, blank)
    .replace(/\b20[2-3]\d\b/g, blank);
}

function medicineNames(medicine) {
  return [
    ...(Array.isArray(medicine.names) ? medicine.names : []),
    medicine.generic || "",
    ...(Array.isArray(medicine.brands) ? medicine.brands : [])
  ];
}

function matchesMedicineName(text, name) {
  const letters = name.toLowerCase().replace(/[^a-z]/g, "");
  if (!letters) return false;
  if (letters.length >= 5) return text.replace(/[^a-z]/g, "").includes(letters);

  const tokenPattern = [...name.toLowerCase()]
    .filter((character) => /[a-z]/.test(character))
    .join("[^a-z]*");
  return new RegExp(`(^|[^a-z])${tokenPattern}(?=$|[^a-z])`).test(text);
}

function allowedStrengths(medicine) {
  return medicine.strengths.map((strength) => (
    typeof strength === "number"
      ? { value: strength, unit: medicine.unit }
      : strength
  ));
}

function expiryDate(text, confidence) {
  const label = /\bexp(?:iry)?(?:\s+date)?(?=$|[\s.:/-])/.exec(text);
  if (!label) return null;

  const dateStart = label.index + label[0].length;
  const tail = text.slice(dateStart);
  const date = /^([ ./:\\-]+)(0[1-9]|1[0-2]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?![a-z\d])([ ./:\\-]+)(20\d{2}|\d{2})(?!\d)/i.exec(tail);
  if (!date) return null;

  const monthNumbers = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
  };
  const month = /^\d{2}$/.test(date[2]) ? Number(date[2]) : monthNumbers[date[2].toLowerCase()];
  const year = date[4].length === 2 ? `20${date[4]}` : date[4];
  const monthStart = dateStart + date[1].length;
  const yearStart = monthStart + date[2].length + date[3].length;
  const digitConfidence = [];

  for (let index = 0; index < date[2].length; index += 1) {
    if (/\d/.test(date[2][index])) digitConfidence.push(confidence[monthStart + index]);
  }
  for (let index = 0; index < date[4].length; index += 1) {
    digitConfidence.push(confidence[yearStart + index]);
  }

  return {
    expiry: `${year}-${String(month).padStart(2, "0")}`,
    digitConfidence
  };
}

function extractFrame(frame, table) {
  const normalized = normalizedText(frame);
  const medicines = table.filter((medicine) => (
    medicineNames(medicine).some((name) => {
      return matchesMedicineName(normalized.text, name);
    })
  ));
  if (medicines.length !== 1) return null;

  const tokens = strengthTokens(withoutDateNumbers(normalized.text), normalized.confidence);
  if (tokens.length === 0) return null;
  const firstToken = tokens[0];
  if (tokens.some((token) => token.value !== firstToken.value || token.unit !== firstToken.unit)) {
    return null;
  }

  const medicine = medicines[0];
  const allowed = allowedStrengths(medicine).filter((strength) => (
    strength.value === firstToken.value && strength.unit === firstToken.unit
  ));
  if (allowed.length !== 1) return null;

  const expiry = expiryDate(normalized.text, normalized.confidence);
  return {
    medicine,
    value: firstToken.value,
    unit: firstToken.unit,
    expiry: expiry ? expiry.expiry : null,
    digitConfidence: [
      ...firstToken.digitConfidence,
      ...(expiry ? expiry.digitConfidence : [])
    ]
  };
}

function emptyResult(status) {
  return {
    status,
    medicine: null,
    value: null,
    unit: null,
    expiry: null,
    minDigitConf: null
  };
}

export function judgeStrip(frameResults, table, now) {
  if (frameResults.length === 0 || frameResults.some((frame) => frame === null)) {
    return emptyResult("ocr_unavailable");
  }

  const frames = frameResults.map((frame) => extractFrame(frame, table));
  if (frames.every((frame) => frame === null)) return emptyResult("strip_unknown");

  const first = frames[0];
  const identical = first !== null && frames.every((frame) => (
    frame !== null
      && (frame.medicine.generic || frame.medicine.id) === (first.medicine.generic || first.medicine.id)
      && frame.value === first.value
      && frame.unit === first.unit
      && frame.expiry === first.expiry
  ));
  if (!identical) return emptyResult("strip_disagree");

  const minDigitConf = Math.min(...frames.flatMap((frame) => frame.digitConfidence));
  const details = {
    medicine: first.medicine,
    value: first.value,
    unit: first.unit,
    expiry: first.expiry,
    minDigitConf
  };
  if (minDigitConf < CONFIG.ocrDigitMinConf) {
    return { status: "strip_lowconf", ...details };
  }
  if (first.expiry === null) {
    return { status: "strip_noexpiry", ...details };
  }

  const [expiryYear, expiryMonth] = first.expiry.split("-").map(Number);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  if (currentYear > expiryYear || (currentYear === expiryYear && currentMonth > expiryMonth)) {
    return { status: "strip_expired", ...details };
  }
  return { status: "strip_result", ...details };
}
