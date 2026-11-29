# NetraSatya Build Contract (docs/SPEC.md, v1)

**How to use this file.** It is the single source of truth. The agent must not invent behaviour, names, numbers, strings, files, libraries or settings that are not written here. If this file is silent, ambiguous or contradicts itself, the agent STOPS and asks.
`[A#]` = proposed by the assistant, awaiting owner approval. Build it as written unless the owner changes it.
`[NEW]` = an addition beyond the submitted Round 1 prompt.

## 1. Scope

**In:** Floor check and Medicine-strip read, by voice or typed text. Confirm and log. Languages English, Hindi, Tamil. A self-test panel. Runs via `docker compose up`.

**Out (do not build, do not suggest):** payments, currency reading, bus boards, accounts, login, backend, any LLM, any language beyond en/hi/ta (later; `strings.json` is keyed by language code so more can be added), time-of-day filter for DID_I_CHECK, real Wispr streaming (stub only), service worker/PWA, analytics.

## 2. Decisions already made by the owner

- D1 Team of 3; the owner builds the prototype.
- D2 VS Code with GitHub Copilot agent mode. Backup: Antigravity. Progress must always be resumable from this file plus PROGRESS.md.
- D3 Demo strips: the generated sample strip is the guaranteed path; real strips the team buys are added later (see section 18).
- D4 Demo commands in English. Hindi and Tamil replies supported. Hindi is the language shown on camera.
- D5 Phone testing on Vercel (static deploy from GitHub).
- D6 No Wispr key. Stub plus on-screen text "Wispr key not set, using Chrome speech".
- D7 Tesseract.js 5.1.1 loaded from cdn.jsdelivr.net (not bundled).
- D8 Cut order if time runs short: 1 visual polish, 2 dosing codes, 3 Hindi/Tamil on non-core lines, 4 log and DID_I_CHECK. NEVER cut: Docker start, voice flow, "Cannot confirm", floor check, strip read.
- D9 Target submit: Monday 30 Nov 18:00. Hard deadline 23:59.

## 3. Repository layout (exact)

```
docker-compose.yml
.gitignore            (.env, node_modules/, .DS_Store, *.log)
.env.example          (one comment line: "No environment variables are used.")
README.md
PROGRESS.md
.github/copilot-instructions.md
docs/SPEC.md
public/index.html
public/styles.css
public/data/medicines.json
public/data/strings.json
public/js/config.js
public/js/state.js
public/js/input.js
public/js/intents.js
public/js/camera.js
public/js/gates.js
public/js/ocr.js
public/js/output.js
public/js/log.js
public/js/selftest.js
public/js/main.js
```

`docker-compose.yml`, exactly:

```yaml
services:
  web:
    image: nginx:alpine
    ports:
      - "3000:80"
    volumes:
      - ./public:/usr/share/nginx/html:ro
```

Rules: no build step, no npm, no bundler. ES modules loaded with `<script type="module" src="js/main.js">`. The main screen must render before any permission prompt. Camera and microphone are requested only when first needed. System font stack only (no web fonts). No external requests except Tesseract.js 5.1.1 from cdn.jsdelivr.net and whatever that library loads by default for itself.

## 4. Constants (public/js/config.js, exact names)

No threshold may appear inline anywhere else. Values marked (T) are starting points to be tuned on a real phone at Checkpoint C.

```js
export const CONFIG = {
  wakeDoubleSpaceMs: 600,
  noSpeechTimeoutMs: 8000,
  silenceCommitMs: 1800,
  silenceCommitCueMs: 3000,
  confirmWindowMs: 8000,
  minConfidence: 0.6,
  failuresBeforeButtons: 2,
  frames: 3,
  frameGapMs: 300,
  analysisWidth: 320,      // (T) px width of grayscale copy used for gates
  darkLuma: 40,
  coveredLuma: 15,
  coveredStdDev: 6,        // (T) "low variance" = luma standard deviation below this
  blurLapVar: 100,         // (T) variance of 3x3 Laplacian on analysis copy
  glareLuma: 250,          // (T) a pixel is saturated if luma >= this
  glarePct: 0.05,
  edgeMag: 40,             // (T) a pixel is an edge if |dx|+|dy| >= this
  edgePct: 0.15,
  floorW: 160, floorH: 120,
  floorRowPct: 0.40, floorGradMin: 60, floorRowsMin: 3,
  ocrDigitMinConf: 90,     // Tesseract confidence scale 0-100
  torchHoldMs: 20000,
  wakeBeepHz: 880, wakeBeepMs: 150, wakeVibrateMs: 100,
  buzzHz: 220, buzzMs: 400, uncertainPulses: [100,100,100,100,100],
  maxLogSpoken: 3
};
```

## 5. States and transitions

States (exact, uppercase): `IDLE, LISTENING, PARSING, CAPTURING, GATING, SPEAKING`.

| From | Trigger | Action | To |
|---|---|---|---|
| IDLE | wake | beep + vibrate; start speech adapter | LISTENING |
| IDLE | Floor / Strip / Repeat button | same as that intent, confidence = 1 | per intent |
| LISTENING | any result (interim or final) | reset silence timer | LISTENING |
| LISTENING | silence commit | stop adapter | PARSING |
| LISTENING | no result within noSpeechTimeoutMs after wake | count one failure | see 6.4 |
| LISTENING (confirm window open) | confirmWindowMs elapsed | close window, say nothing | IDLE |
| PARSING | intent resolved | table in section 7.5 | SPEAKING / CAPTURING / LISTENING |
| CAPTURING | 3 frames ready (or upload) | close camera (unless torch hold, 9.3) | GATING |
| GATING | a gate fails | speak that gate's line | SPEAKING then IDLE |
| GATING | all gates pass | analyse (sections 9, 10) | SPEAKING |
| SPEAKING | speech ends | go to the `next` state given by the caller | IDLE or LISTENING |
| SPEAKING | wake tapped | cancel speech [A1] | LISTENING |
| any | CANCEL intent | cancel speech, close camera, close confirm window, speak `stopped` | IDLE |

Wake while LISTENING, PARSING, CAPTURING or GATING is ignored. The microphone is muted (adapter stopped) during SPEAKING and restarted only if `next` is LISTENING.

## 6. Input

1. **Wake (any of):** click/tap on `#wake` (TalkBack double-tap activation arrives as a click); Space pressed twice within `wakeDoubleSpaceMs` while focus is not in `#typed` (ignore `event.repeat`). Volume Down is NOT possible in a web page: the button is the stand-in. On first wake, unlock audio (`AudioContext.resume()`) inside the same user gesture.
2. **Speech adapter:** `input.js` exposes one adapter interface `{ name, start(lang, handlers), stop() }` with two implementations: `chrome` (Web Speech API, `continuous = true`, `interimResults = true`) and `wispr` (stub: `start()` immediately reports "not configured"). The default is `chrome`. A small optional field lets the user paste a Wispr client key at runtime (memory only; never stored, logged or committed). Without it show "Wispr key not set, using Chrome speech". If the browser has no speech recognition, show "Speech not supported in this browser. Use the typed box." [NEW] and rely on `#typed`.
3. **Recognition language:** en-IN, hi-IN or ta-IN matching the current language. Default en.
4. **Confidence rules:** the final result's top alternative confidence `c`. `c == 0` means unknown: accept it for every intent EXCEPT CONFIRM. `0 < c < minConfidence`: act on nothing, treat as a failure. Typed text counts as confidence 1. An empty transcript is a failure. Failure handling: the first failure speaks `speech_fail` then returns to LISTENING; the second consecutive failure speaks `speech_fail`, returns to IDLE, and highlights and focuses `#btn-floor` (the three buttons are always visible) [A3]. Any understood intent resets the failure count.
5. **Silence commit:** after every result reset a timer; commit after `silenceCommitMs`, or `silenceCommitCueMs` if the last word of the latest transcript is a cue word. Initial no-speech timeout: `noSpeechTimeoutMs` after wake counts as a failure [A4].
6. **Typed box:** `#typed` + `#send`. Submitting runs the same pipeline as a final transcript with confidence 1. This is the only way to CONFIRM when confidence is unknown.

## 7. Intents

### 7.1 Keywords (exact; no synonyms may be added)

| Intent | Keywords |
|---|---|
| CHECK_FLOOR | floor, फर्श, தரை |
| READ_STRIP | strip, tablet, दवा, மாத்திரை |
| CONFIRM | confirm, haan, हाँ, ஆம் |
| CANCEL | stop, band karo, बंद करो, நிறுத்து |
| REPEAT | repeat, dobara |
| HELP | help, madad |
| DID_I_CHECK | "did i check" |
| LANG_HI | hindi, हिंदी, हिन्दी |
| LANG_TA | tamil, தமிழ் |
| LANG_EN | english, अंग्रेज़ी, अंग्रेजी, ஆங்கிலம் |
| Cue words | nahi, नहीं, wait, ruko, illai, இல்லை |

### 7.2 Matching
Normalise the transcript: Unicode NFC, lowercase, trim, collapse spaces. Roman keywords match as whole words or whole phrases. Devanagari and Tamil keywords match as substrings.

### 7.3 Cues
Find the LAST cue word. Parse only the text after it. If that text contains no intent keyword, ignore the cue and parse the whole transcript [A6]. Example: "Check the floor, nahi wait, read this strip first" becomes READ_STRIP.

### 7.4 Precedence (first match wins) [A5]
CANCEL > DID_I_CHECK > CONFIRM > REPEAT > HELP > (CHECK_FLOOR / READ_STRIP) > LANG_* > fallback HELP.
If both CHECK_FLOOR and READ_STRIP match, ask `ask_which` and go to LISTENING. LANG_* applies only when no other intent keyword is present. A clear transcript with no keyword at all is the fallback HELP. (A failed or low-confidence transcript is a failure per 6.4, not HELP.)

### 7.5 Intent outcomes

| Intent | Action | Next |
|---|---|---|
| CHECK_FLOOR | speak `announce_floor`, then capture in floor mode | CAPTURING |
| READ_STRIP | speak `announce_strip`, then capture in strip mode | CAPTURING |
| ask_which | speak `ask_which` | LISTENING |
| CONFIRM | if confirm window open and (confidence known and >= minConfidence, or typed): log entry, close window, speak `confirm_logged`. If window open but confidence unknown: speak `confirm_type`. If no window: speak `confirm_none` | IDLE |
| CANCEL | see section 5 | IDLE |
| REPEAT | speak the last spoken reply again, else `repeat_none` | IDLE |
| HELP | speak `help` | IDLE |
| DID_I_CHECK | speak today's log (section 12) | IDLE |
| LANG_* | set language, speak `lang_set` in the new language | IDLE |

## 8. Capture and gates

1. **Camera:** `getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })`. Open at CAPTURING. Draw each frame to a canvas at the video's native size. Take `frames` frames, `frameGapMs` apart. Then close the camera.
2. **Upload (test mode):** a mode selector (Floor / Strip) plus `<input type="file" accept="image/*">`. A chosen image runs through the same pipeline and counts as all three frames.
3. **Analysis copy:** scale each frame to `analysisWidth` wide (aspect kept), convert to luma `0.299R + 0.587G + 0.114B`.
4. **Readings per frame:** `meanLuma`, `stdDev` (of luma), `lapVar` (variance of the 3x3 Laplacian, kernel [0,1,0; 1,-4,1; 0,1,0]), `glarePct` (fraction of pixels with luma >= glareLuma), `edgePct` (fraction of pixels with |dx|+|dy| >= edgeMag using central differences).
5. **Gate order and messages (stop at the first failure):**

| # | Test | Strip mode | Floor mode |
|---|---|---|---|
| 1 | meanLuma < coveredLuma AND stdDev < coveredStdDev | `gate_covered` | `gate_covered` |
| 2 | meanLuma < darkLuma | `gate_dark_strip` | `gate_dark_floor` + torch (9.3) |
| 3 | lapVar < blurLapVar | `gate_blur` | `gate_blur` |
| 4 | glarePct > glarePct | `gate_glare` | skipped [A1b] |
| 5 | edgePct < edgePct | `gate_far` | skipped [A1b] |

Gates are evaluated for every frame in order. The first failing frame's first failing gate is spoken, then the app returns to IDLE ("speak one correction and stop"). The `#gates` panel always shows the latest readings and the verdict.
[A1b] Reason: a plain floor has few edges and would trigger "Bring closer" on every check.

## 9. Floor check

9.1 Never say "clear" or "safe". The only possible outcomes are `floor_edge` and `floor_unsure`.
9.2 On the LAST frame: make a `floorW` x `floorH` grayscale copy. Vertical gradient of a pixel = absolute difference between it and the pixel directly above (0 to 255). Consider rows 60 to 119 (lower half). A row counts if more than `floorRowPct` of its pixels have gradient > `floorGradMin`. If `floorRowsMin` or more rows count: speak `floor_edge`. Otherwise: play `uncertain` (3 vibration pulses + `buzzHz` buzz for `buzzMs`) and speak `floor_unsure`.
9.3 Torch [A10]: on a dark floor frame, if the track supports torch, turn it on, keep the camera stream open for `torchHoldMs`, speak `gate_dark_floor`; the next floor check reuses the open stream; after `torchHoldMs` with no new floor check, release the stream and torch. If torch is unsupported speak `no_torch`. Strip mode never uses the torch.

## 10. Strip read

1. OCR runs on all three frames, language `eng`, one reusable worker. Start loading OCR in the background after the main screen renders. If it fails to load the app still starts, and a read speaks `ocr_unavailable`.
2. The agent must inspect Tesseract.js 5.1.1's real output (README or console log) to find character-level confidence BEFORE coding this rule. If character-level confidence is not available, STOP and ask. Do not substitute word-level confidence.
3. Per frame extract: (a) medicine: normalise OCR text and each name alias to lowercase letters only; exact substring match against `medicines.json` names; if more than one medicine matches, treat as unrecognised [A7]; (b) strength token: number followed by unit (mg, mcg, g, ml; optional space; decimals allowed); the (medicine, value, unit) triple must be in that medicine's allowed list; (c) expiry: the date after a label that starts with "EXP" (case-insensitive: EXP, Exp., EXP DATE, EXPIRY). Ignore MFG dates. Accept month as 2 digits or English 3-letter abbreviation; separator ".", "/", "-" or space (the label may be joined to the month with no space, as in EXP.MAR.2029); year as 2 digits (read as 20yy) or 4 digits [A8]. Normalise to year-month. Example: "MFG.APR.2026 EXP.MAR.2029" gives 2029-03; the MFG date is ignored.
4. Verdict, in this precedence:

| Order | Condition | Line |
|---|---|---|
| 1 | OCR unavailable | `ocr_unavailable` |
| 2 | no frame yields a recognised (medicine, allowed strength) | `strip_unknown` |
| 3 | frames do not all give the identical (medicine, value, unit, expiry year-month) | `strip_disagree` |
| 4 | any digit in the strength or expiry token has confidence < `ocrDigitMinConf` in any frame | `strip_lowconf` [NEW] |
| 5 | no expiry found (identically in all frames) | `strip_noexpiry` [NEW] |
| 6 | today (local) is after the last day of the expiry month | `strip_expired`; no confirm window |
| 7 | otherwise | `strip_result` then `confirm_prompt`; open confirm window |

5. `strip_result` is spoken as one utterance: "{name}, {value} {unit word}, expires {month name} {year}." Names are spoken as stored in `medicines.json` (`display`) in every language.
6. Confirm window: opens when the `confirm_prompt` speech ends, stays open `confirmWindowMs` [A2], closes on timeout, confirm, a new capture, or CANCEL. State is LISTENING while open; silence closes it quietly.
7. Dosing codes (1-0-1, OD, BD, TDS, SOS) are Prompt 5b, optional. Until then do not read or mention them.
8. `medicines.json` contains only: Paracetamol 500 mg and 650 mg (for the generated sample) plus the real strips the team adds in section 18 [A9]. Every entry carries `"status": "sample, needs pharmacist review"`. Do not add any other medicine.

`medicines.json` schema:
```json
{ "version": 1, "medicines": [
  { "id": "paracetamol", "display": "Paracetamol", "names": ["paracetamol"],
    "strengths": [{ "value": 500, "unit": "mg" }, { "value": 650, "unit": "mg" }],
    "status": "sample, needs pharmacist review" } ] }
```

## 11. Output

1. **Strings:** `strings.json` is `{ "en": {...}, "hi": {...}, "ta": {...} }`; each has `strings`, `months` (12), `units` (mg, mcg, g, ml), `languageNames`. A missing Hindi/Tamil entry falls back to English AND is flagged in the `#gates` panel as "needs review". Hindi and Tamil lines are drafts and marked "needs review" until a native speaker checks them.
2. **Speech:** `speak(key, vars, next)` builds one utterance, cancels any current or pending speech first (one queue), mutes the microphone while speaking, and picks the first `speechSynthesis` voice whose lang starts with the current language (`en-IN`, `hi-IN`, `ta-IN`), else any English voice. If the wanted voice is missing, show "{language} voice not installed, using English." on screen [NEW]. Store the text of the last spoken reply for REPEAT.
3. **Sounds:** `wake`: `wakeBeepHz` sine for `wakeBeepMs` + vibrate `wakeVibrateMs`. `uncertain`: vibrate `uncertainPulses` + `buzzHz` sawtooth for `buzzMs`. `pass` [NEW]: 660 Hz then 880 Hz, 100 ms each. All sounds use one shared AudioContext.
4. **String keys (English exact):**

| Key | English |
|---|---|
| announce_floor [NEW] | Checking the floor. |
| announce_strip | Reading the strip. |
| floor_edge | Possible edge or step ahead. Probe with cane. |
| floor_unsure | Cannot confirm. Probe with cane. |
| strip_result | {name}, {value} {unit}, expires {month} {year}. |
| strip_unknown | Not recognised. Cannot confirm. |
| strip_disagree | Frames disagree. Cannot confirm. |
| strip_lowconf [NEW] | Not clear enough. Cannot confirm. |
| strip_noexpiry [NEW] | Expiry not found. Cannot confirm. |
| strip_expired | Expired. Check with a pharmacist. |
| gate_covered | Camera covered. Take the phone out. |
| gate_dark_floor | Too dark. Torch on, ask again. |
| gate_dark_strip | Too dark. Move to better light. |
| gate_blur | Hold steady. |
| gate_glare | Glare detected. Tilt the strip left. |
| gate_far | Bring closer. |
| speech_fail | I did not catch that. Say check floor or read strip. |
| perm_denied | Permission needed. Allow it in browser settings. |
| no_torch | Move to better light. |
| ask_which | Floor or strip? |
| help | I can check the floor or read a medicine strip. |
| confirm_prompt [NEW] | Say confirm to log it. |
| confirm_type [NEW] | Type confirm to log it. |
| confirm_logged [NEW] | Logged. |
| confirm_none [NEW] | Nothing to confirm. |
| did_yes | You checked {name} at {time}. |
| did_none | Nothing logged today. |
| stopped [NEW] | Stopped. |
| repeat_none [NEW] | Nothing to repeat. |
| lang_set [NEW] | Language set to {language}. |
| cam_error [NEW] | Camera not available. Cannot confirm. |
| ocr_unavailable [NEW] | Reading is not available right now. Cannot confirm. |

## 12. Log

Key `netrasatya.log.v1` in localStorage, a JSON array of `{ id, display, value, unit, expiry: "YYYY-MM", loggedAt: ISO string }`. Wrap every access in try/catch; if storage is unavailable keep the log in memory and show a one-line notice. "Today" is the local calendar day. DID_I_CHECK speaks up to `maxLogSpoken` of today's entries, newest first, each as `did_yes` with the time as 12-hour clock (`Intl`, locale of the current language); none gives `did_none`. The language is NOT persisted: it resets to English on reload.

## 13. UI contract (ids are binding)

`#wake` (full-width button, `aria-label="Wake NetraSatya"`), `#status` (state name plus short text), `#transcript` (live transcript), `#typed` + `#send`, `#btn-floor`, `#btn-strip`, `#btn-repeat` (always visible), `#gates` (latest readings, verdict, any "needs review" flags), `#testpanel` (mode selector, file input, "Generate sample strip", "Generate expired sample strip", "Run self-test"), `#wispr-key` (optional), footer text "Prototype, not a medical device." All dynamic regions use `aria-live="off"` because speech comes only from `speechSynthesis` (prevents TalkBack overlap) [A13]. Touch targets at least 48 px, visible focus outline, no hover-only or swipe-only controls. Visual styling is Prompt 8; before that, plain readable defaults.

## 14. Failure table

| Situation | Response | Next |
|---|---|---|
| Mic or camera permission denied | `perm_denied` | IDLE |
| Camera error other than permission | `cam_error` | IDLE |
| Torch unsupported | `no_torch` | IDLE |
| OCR assets fail to load | `ocr_unavailable` | IDLE |
| No speech recognition in browser | on-screen notice, typed box works | n/a |
| No speechSynthesis | on-screen text only | n/a |
| localStorage unavailable | in-memory log + notice | n/a |

## 15. Module and function contract (names are binding; private helpers are free)

- `config.js`: `CONFIG`.
- `state.js`: `STATES`, `getState()`, `transition(to, reason)`, `onStateChange(fn)`.
- `input.js`: `initInput(handlers)`, `wake()`, `stopListening()`, `submitTyped(text)`, `setWisprKey(key)`.
- `intents.js`: `KEYWORDS`, `parseIntent(text, confidence, lang)` returning `{ intent, ambiguous, lang }`.
- `camera.js`: `openCamera()`, `captureFrames(n, gapMs)`, `frameFromFile(file)`, `closeCamera()`, `setTorch(on)`, `torchSupported()`.
- `gates.js`: `analyseFrame(canvas)` returning readings, `checkGates(readings, mode)` returning `{ pass, key }`, `floorHeuristic(canvas)` returning `"edge"` or `"unsure"`.
- `ocr.js`: `initOcr()`, `readFrame(canvas)`, `judgeStrip(frameResults, table, now)` returning `{ status, medicine, value, unit, expiry }`.
- `output.js`: `speak(key, vars, next)`, `cancelSpeech()`, `playSound(name)`, `setLang(code)`, `getLang()`, `lastReply()`.
- `log.js`: `addEntry(entry)`, `entriesToday(now)`.
- `selftest.js`: `runSelfTests()`.
- `main.js`: wiring only; no business logic.

## 16. PROGRESS.md template

```
# PROGRESS
Stage: <n and name>
Done and working: <list>
NOT TESTED: <list>
Assumptions I had to make (should be none): <list>
Known bugs: <list>
Exact next step: <one step>
Suggested commit message: <text>
```

## 17. Self-tests (Prompt 7)

T1 dark floor frame gives `gate_dark_floor`. T2 blurred strip never passes. T3 glare strip never passes. T4 "Check the floor, nahi wait, read this strip first" resolves to READ_STRIP. T5 CONFIRM at confidence 0.4 is rejected. T6 an expired date gives `strip_expired`. T7 "10 mg" where only 500 and 650 are allowed gives `strip_unknown`. T8 "floor strip" gives `ask_which`. T9 an uploaded image counts as all three frames. T10 the log survives a page reload. T11 "EXP.MAR.2029" reads as 2029-03.

## 18. Open items (owner)

- The real strip: it is foil, 10 tabs, printed "MFG.APR.2026 EXP.MAR.2029". Still needed from the owner: the exact medicine name and strength as printed.
- (Decided: Hindi is shown on camera. Reviewers: owner = English, teammate 2 = Hindi, teammate 3 = Tamil.)
- A native speaker to review the Hindi and Tamil lines; a pharmacist to review `medicines.json`.

## 19. Not allowed without approval

Any library other than Tesseract.js 5.1.1; any CSS framework, icon set or web font; any extra feature, intent, keyword, string, sound or file; any change to a threshold outside `config.js`; claiming something works without running it.

## 20. Resolved ambiguities (from the Prompt 1 review). These are binding.

R1 Gate 4 is `reading.glarePct > CONFIG.glarePct`. Gate 5 is `reading.edgePct < CONFIG.edgePct`.
R2 Character-level confidence: before coding Prompt 5, the agent prints the real Tesseract.js 5.1.1 result object to the console and shows the owner what it contains. If per-character confidence is not there, STOP and ask. Never use word-level confidence.
R3 Upload mode: the mode selector in `#testpanel` decides Floor or Strip. Choosing a file skips the camera and enters GATING with that image as all three frames; everything after that is identical to the camera path.
R4 Torch: after a dark-floor result the stream stays open. The next CHECK_FLOOR intent captures from that open stream. There is no automatic recapture.
R5 Confirm window while open: state is LISTENING. Speech failures (no speech, empty, low confidence) and transcripts with no intent keyword are ignored: no `speech_fail`, no failure count. The window closes only on: `confirmWindowMs` timeout (silent, then IDLE), CONFIRM, a new capture, CANCEL, or any other understood intent (which is then processed normally).
R6 The `pass` sound plays once, after all gates pass and before analysis, in both modes.
R7 Strength token: case-insensitive, a non-negative decimal number, an optional single space, then one of mg, mcg, g, ml. It is compared numerically with the allowed values.
R8 Expiry: per frame, use the first valid date after the first label starting with EXP. MFG dates are ignored. Month is 01 to 12 or a 3-letter English abbreviation (JAN to DEC) only.
R9 Any failure to start OCR that prevents `eng` reads gives `ocr_unavailable`.
R10 `#gates` shows the readings of the first failing frame, or of the last frame if all pass, plus the verdict.
R11 The 160x120 floor copy is made with `drawImage` and the browser's default smoothing.
R12 `did_yes` speaks the stored `display` name in every language.
R13 Letters-only normalisation (10.3a) applies to medicine names only. Strength and expiry are parsed from the raw OCR text (lowercased, spaces collapsed), because they contain digits.
R14 T10: "Run self-test" writes the key `netrasatya.selftest.v1` with a timestamp and reports T10 as PENDING RELOAD. After the owner reloads the page and runs the self-test again, T10 passes if that key is found; the test then removes the key. The real log key is never touched by tests.
R15 HELP outranks CHECK_FLOOR and READ_STRIP exactly as in 7.4 ("help me check the floor" gives HELP).
R16 Sample strips: "Generate sample strip" draws a 1280x720 canvas, black bold sans-serif text at least 60 px on a light background, with the lines "PARACETAMOL TABLETS IP", "500 mg", "MFG.APR.2026", "EXP.MAR.2029". "Generate expired sample strip" is the same with "MFG.JAN.2023" and "EXP.FEB.2024". The generated image must pass the strip gates at the CONFIG values as they stand. If it does not, the agent reports the measured readings and STOPS; it must not invent a texture and must not change a threshold. The owner tunes thresholds at Checkpoint C.
R17 Recognition language follows the current language (6.3). Known risk: in hi-IN, spoken English words may arrive in Devanagari. This is tested at Checkpoint B. No keyword is added until the owner approves it.
R18 Prompt 2 decisions. (a) The strings loader lives in output.js and is exported as loadStrings() and t(key, vars); these two exports are approved additions to section 15. t() fills {placeholders}; for hi and ta it falls back to the English line when a key is missing; an unknown key logs console.error and returns an empty string. (b) English unit words are: mg = "milligrams", mcg = "micrograms", g = "grams", ml = "millilitres". (c) Until Prompt 6, hi and ta in strings.json hold "strings": {}, "months": [], "units": {}, "languageNames": {}. (d) Allowed state transitions, anything else is refused and logged to the console, except a transition to IDLE which is always allowed (CANCEL): IDLE to LISTENING, SPEAKING or PARSING; LISTENING to PARSING, IDLE or SPEAKING; PARSING to SPEAKING, CAPTURING, LISTENING or IDLE; CAPTURING to GATING, SPEAKING or IDLE; GATING to SPEAKING or IDLE; SPEAKING to IDLE, LISTENING or CAPTURING.
R19 Prompt 3 decisions (voice input and intents). (a) Files: new input.js and intents.js; edit main.js, index.html (add one `<p id="notice" aria-live="off">`, an approved extra id, and a plain note under #wispr-key) and styles.css (one `.highlight` rule). No other file changes. (b) Not in Prompt 3, do not build yet: wake beep, vibration, AudioContext unlock, speech output, sounds, confirm window, log. Every line that will later be spoken is shown as on-screen text through onNotice, using t(). (c) `initInput(handlers)` takes `{ onTranscript(text, isFinal), onIntent(result), onNotice(text), onFocusButtons() }`; `result` is `{ intent, ambiguous, lang, text, confidence, typed }`. (d) Intent values are exactly CANCEL, DID_I_CHECK, CONFIRM, REPEAT, HELP, CHECK_FLOOR, READ_STRIP, LANG_HI, LANG_TA, LANG_EN, ASK_WHICH. ASK_WHICH (ambiguous: true) is returned when both floor and strip keywords match; input.js handles it itself (onNotice(t('ask_which')), back to LISTENING, adapter restarted) and does not pass it to onIntent. For LANG_* `lang` is the target code; otherwise it is the current language. If several LANG_* keywords match, the order is HI, TA, EN. (e) After onIntent returns, input.js moves PARSING to IDLE if the state is still PARSING. (f) Commit text is all result transcripts joined with one space (final plus latest interim). Commit confidence is the top-alternative confidence of the last final result, or 0 if there is no final result yet. If the adapter ends by itself while LISTENING: commit at once if there is any text, otherwise count one failure. Recognition errors: `aborted` is ignored; `not-allowed` and `service-not-allowed` give onNotice(t('perm_denied')) and IDLE; any other error counts as one failure. (g) Failures follow 6.4 and show t('speech_fail') on screen; the second consecutive failure goes to IDLE and calls onFocusButtons(), which highlights and focuses #btn-floor. Any parsed intent, including the fallback HELP, resets the count. (h) submitTyped works in IDLE or LISTENING (it stops the adapter first) and is ignored in other states; empty or blank typed text is ignored and is not a failure. Typed text has confidence 1 and typed true. (i) wake() works only from IDLE. Space pressed twice is ignored when focus is in #typed or #wispr-key. If the browser has no speech recognition, wake shows onNotice("Speech not supported in this browser. Use the typed box.") and stays IDLE. (j) The wispr adapter exists as the stub in 6.2 but is never selected; chrome is always used. setWisprKey keeps the key in memory only. The note "Wispr key not set, using Chrome speech" is visible while the key box is empty and hidden when it is not. (k) #btn-floor, #btn-strip and #btn-repeat work only from IDLE: state goes to PARSING, the intent (CHECK_FLOOR, READ_STRIP, REPEAT; confidence 1; typed true) is shown exactly like a typed one, then IDLE. (l) Roman keywords match with boundaries on [a-z0-9]; "stopwatch" does not match "stop". (m) #status shows the state name, then " · Intent: {INTENT}" after an intent, until the next wake, typed submit or button press.

R21(a) Medicine table entries are exactly: paracetamol (display Paracetamol, alias paracetamol, strengths 500 mg and 650 mg); pantoprazole (display Pantoprazole, alias pantoprazole, strength 40 mg); tranexamic-acid (display Tranexamic acid, alias tranexamic, strength 500 mg); mefenamic-acid (display Mefenamic acid, alias mefenamic, strength 500 mg); gabapentin (display Gabapentin, alias gabapentin, strength 100 mg). Every entry has status "sample, needs pharmacist review". No other medicine or alias.
R21(b) Combination guard: Collect every strength token (R7, with the R23(g) boundary rules: the unit must not be followed by a letter, and the number must not be preceded by a digit or a decimal point) in a frame's OCR text. The frame's strength is the allowed (medicine, value, unit) triple among them. If the same frame also contains any strength token with a different (value, unit), or contains two different allowed triples, that frame yields no recognised result (so a frame with only one medicine match and a conflicting strength token is unrecognised, giving strip_unknown if no frame is recognised). This stops combination tablets such as "100 mg and 325 mg" or "500 mg + 65 mg" from being read as a single ingredient.

R23 Prompt 5 decisions (OCR and strip verdict). These amend sections 10 and 15 and R2, R7, R8, R13. Where they conflict with an earlier line, R23 wins.
(a) Files. New: public/js/ocr.js and public/data/medicines.json. Edit: public/js/config.js (one constant, see (k)) and public/js/main.js. No other file changes and no new ids; the #gates panel only gets more text. PROGRESS.md may always be updated.
(b) Not in Prompt 5: speech output, sounds, vibration, the confirm window and confirm_prompt, the log, the self-test runner, dosing codes, language switching, image pre-processing, and any Tesseract option other than the one (if needed) that gives per-symbol output. Every result line is shown as on-screen text in #notice, using t().
(c) Loading. initOcr() is called by main.js after the main screen has rendered and is NOT awaited. It injects one script tag for https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js, then creates one worker for language eng with the library's createWorker, accepting its default worker, core and language paths (do not override workerPath, corePath or langPath). It returns a promise that resolves true when the worker is ready and false on any failure (R9). main.js shows the OCR state (loading, ready or unavailable) as one plain line in #gates.
(d) R2 finding. Before writing judgeStrip, run readFrame on generateSampleStrip("valid") in a browser. Report the top-level keys of the real result object and one real per-symbol entry (its text and confidence), and confirm the confidence scale is 0 to 100. If per-symbol confidence needs an option to be switched on, switching it on is allowed; say which one. If per-symbol confidence is not available at all, STOP and ask. Also list every URL requested from outside localhost.
(e) readFrame(canvas) returns a promise of { text, conf }, or null if OCR failed to load. text is built from the per-symbol output, not from the library's own text field: symbols in reading order, one space between words, one newline between lines. conf is an array with exactly one number per character of text: a character that came from a symbol carries that symbol's confidence; an inserted space or newline carries 100.
(f) judgeStrip(frameResults, table, now). frameResults is an array of readFrame results (null allowed). table is the medicines array of medicines.json. now is a Date. It returns { status, medicine, value, unit, expiry, minDigitConf }. status is exactly one of: ocr_unavailable, strip_unknown, strip_disagree, strip_lowconf, strip_noexpiry, strip_expired, strip_result. medicine is the table entry object or null; value is a number or null; unit is a string or null; expiry is "YYYY-MM" or null. minDigitConf is the lowest confidence among the digits of the matched strength token and expiry token over all frames, or null. If frameResults is empty or any item is null, status is ocr_unavailable. Precedence is exactly 10.4. minDigitConf is an approved addition to section 15.
(g) Per-frame extraction. Work on the frame's text lowercased. Medicine: 10.3(a) with R13, letters only. Strength: R7, with these additions: the unit must not be followed by a letter (so "100 gabapex" is not "100 g"), and the number must not be preceded by a digit or a decimal point (so "1500 mg" is not "500 mg"). Combination guard: R21(b), unchanged. Expiry (this widens R8 and 10.3c): the label is a whole word beginning with "exp" (exp, exp., expiry, exp date, expiry date), optionally followed by ":". The date after it is a month, then a year. Month is 2 digits 01 to 12, or a 3-letter abbreviation JAN to DEC. Year is 2 digits (read as 20yy) or 4 digits starting with 20. Between the label and the month, and between the month and the year, any run of one or more of the characters . / - : and space is accepted. So EXP.MAR.2029, EXP. OCT. 2026, EXP.09/2025, EXP. 02/28, EXP MAR 2027 and EXP.APR.28 all work. A digit run that is longer than the month or year is rejected. Only the first EXP label in the frame is used; if no valid date follows it, that frame has no expiry. A date with no EXP label (for example a lone "FEB.2027") is never used.
(h) Verdict details. A frame is recognised when it has exactly one medicine match, exactly one allowed (medicine, value, unit) triple, and no conflicting strength token. Order 2: no frame is recognised. Order 3: the frames do not all have the same (medicine id, value, unit, expiry), where expiry may be null; an unrecognised frame never equals a recognised one. Order 4 uses the confidences of the digits inside the matched strength token and the matched expiry token. Order 5: expiry is null in all frames. Order 6: expired when (today's year, month) is later than (expiry year, month) in local time; the expiry month itself is not expired. Order 7: strip_result.
(i) Wiring. Strip mode, from the camera or from an image: after the gates pass, close the camera at once (this overrides R20(g) for strip mode), keep the state GATING, run readFrame once per distinct canvas (an uploaded or generated image is one canvas used as all three frames, so OCR runs once and the result is reused), then judgeStrip, then show the result line and go to IDLE. main.js fetches data/medicines.json once at startup; if it fails to load or is empty the status is ocr_unavailable. The result line is t(status) for every status except strip_result. For strip_result it is t('strip_result', { name: the entry's display, value, unit: the English unit word from the units table, month: the month name from the months table, year }). No confirm_prompt and no confirm window yet. Floor mode is unchanged.
(j) #gates panel in strip mode: the readings line as now; "Verdict: <status>"; for strip_result and strip_expired a line "Read: <display> <value> <unit>, expiry <YYYY-MM>"; a line "Lowest digit confidence: <n or none>"; a line "OCR text: <first 200 characters of frame 1, newlines shown as ' | '>". This is developer-facing text, not strings.json entries. The earlier wording "PASS (strip: gates only)" is retired.
(k) CONFIG gains ocrReadTimeoutMs: 45000, with the comment (T): the longest a strip read may wait for OCR (including waiting for OCR to finish loading) before the result is ocr_unavailable. A result that arrives after the timeout is ignored.
(l) medicines.json uses the schema of section 10 and has exactly these entries (R21a): id paracetamol, display Paracetamol, names ["paracetamol"], strengths 500 mg and 650 mg; id pantoprazole, display Pantoprazole, names ["pantoprazole"], strength 40 mg; id tranexamic-acid, display Tranexamic acid, names ["tranexamic"], strength 500 mg; id mefenamic-acid, display Mefenamic acid, names ["mefenamic"], strength 500 mg; id gabapentin, display Gabapentin, names ["gabapentin"], strength 100 mg. Every entry has "status": "sample, needs pharmacist review". No other medicine and no other alias.

---

R24 Speech, earcons, vibration, and Hindi/Tamil rules (Prompt 6). These win over earlier lines where they conflict.

(a) Scope: Prompt 6 implements output.js (speech via window.speechSynthesis, Web Audio earcons, navigator.vibrate), multilingual strings in public/data/strings.json (en, hi, ta), localized medicine spoken names in public/data/medicines.json, and wiring in public/js/main.js. Out of scope: confirm window ("Say confirm to log it"), localStorage daily log (DID_I_CHECK), self-test runner (T1-T11), and high-contrast CSS polish (Prompt 8).

(b) output.js exports and signatures:
    - export function initAudio(): creates/resumes a lazy AudioContext on user gesture; never throws if AudioContext is blocked or unsupported.
    - export function playEarcon(type): plays synthesized Web Audio API cues (zero external audio files):
      * 'wake': short ascending two-tone chime (e.g., 520 Hz -> 780 Hz, ~160 ms total).
      * 'pass': pleasant major third confirmation tone (e.g., 587 Hz -> 740 Hz, ~200 ms total).
      * 'uncertain': soft low two-pulse warning tone (e.g., 330 Hz -> 277 Hz, ~240 ms total).
      Never throws if AudioContext is unavailable or suspended.
    - export function pulse(pattern): calls navigator.vibrate(pattern) when navigator.vibrate exists; never throws on desktop/unsupported browsers. Standard patterns: wake [40], pass [60, 40, 60], uncertain [120, 60, 120].
    - export function speak(text, lang = 'en', onEnd = null): cancels any active speechSynthesis utterance (window.speechSynthesis.cancel()), creates a SpeechSynthesisUtterance(text), maps lang ('en' -> 'en-IN', 'hi' -> 'hi-IN', 'ta' -> 'ta-IN'), sets rate = 0.95, attaches onend/onerror handlers so onEnd() is always called once even if speechSynthesis is missing, muted, or fails, and calls window.speechSynthesis.speak(utterance). Also stores the last spoken { text, lang } in module state for repeatLast().
    - export function stopSpeaking(): calls window.speechSynthesis.cancel() safely if available.
    - export function repeatLast(): re-speaks the last spoken { text, lang } via speak(); if nothing has been spoken yet, speaks the localized idle/ready prompt in the current language.

(c) Barge-in and mic-echo protection:
    - Whenever wake() or user speech capture starts, call stopSpeaking() first so TTS never talks over the microphone.
    - While speechSynthesis is speaking, microphone recognition must not auto-trigger from the app's own voice; if listening is needed after a prompt, start listening inside the speak(..., onEnd) callback.

(d) Language switching (en / hi / ta):
    - Supported UI/speech languages: 'en' (English), 'hi' (Hindi), 'ta' (Tamil).
    - #lang selector in index.html switches active language immediately, updates button/status labels from strings.json[lang], and speaks a short confirmation in the chosen language (e.g., "English", "हिन्दी", "தமிழ்").
    - Voice language commands ("speak Hindi", "Hindi", "हिन्दी", "speak Tamil", "Tamil", "தமிழ்", "speak English", "English") parsed by intents.js update #lang and trigger the same language switch.

(e) strings.json structure (en, hi, ta):
    - Top-level keys: "en", "hi", "ta". Every key present in "en" must exist in "hi" and "ta" with natural, clear, short blind-user phrasing (no visual words like "see", "look", "shown", "screen", "green", "red").
    - Required keys per language:
      * ready: "NetraSatya ready. Say check strip or check floor."
      * listening: "Listening."
      * cancelled: "Cancelled."
      * nothing_heard: "I did not hear anything. Say wake or press Space twice."
      * mode_strip: "Strip mode."
      * mode_floor: "Floor mode."
      * checking_strip: "Checking strip."
      * checking_floor: "Checking floor."
      * gate_dark: "Too dark. Move to brighter light."
      * gate_glare: "Too much glare. Tilt the strip slightly."
      * gate_blur: "Blurry. Hold steady."
      * gate_framing: "Move the strip closer and keep it flat."
      * floor_clear: "Floor looks clear ahead. Walk with care."
      * floor_blocked: "Path may be blocked ahead. Pause and check with your cane."
      * strip_result_tpl: "{name}, {strength}, expires {month} {year}."
      * strip_expired: "Expired. Check with a pharmacist."
      * strip_noexpiry: "{name}, {strength}. Expiry date not clear. Check with a pharmacist."
      * strip_unknown: "Not recognised. Cannot confirm."
      * strip_disagree: "Readings did not match. Hold steady and try again."
      * strip_lowconf: "Not clear enough to confirm. Hold steady in good light."
      * ocr_unavailable: "Reading is not available right now. Cannot confirm."
      * error_camera: "Camera is not available."
      * error_mic: "Microphone is not available."
      * lang_changed: "English." (in hi: "हिन्दी।", in ta: "தமிழ்।")
      * months: array of 12 localized month names ["January", ..., "December"] for formatting YYYY-MM expiry dates.

(f) medicines.json localization:
    - Each medicine entry keeps its existing English matching fields ("generic", "brands", "strengths", "unit", "spoken") and adds optional localized spoken names: "spoken_hi" and "spoken_ta" (e.g., for Paracetamol: "spoken": "Paracetamol", "spoken_hi": "पैरासिटामोल", "spoken_ta": "பாராசிட்டமால்"). If a localized key is missing, fall back to "spoken".
    - Units spoken cleanly by language: "mg" -> "milligrams" (en), "मिलीग्राम" (hi), "மில்லிகிராம்" (ta).

(g) Earcon + vibration + speech pairing in main.js:
    - On wake: initAudio(); stopSpeaking(); playEarcon('wake'); pulse([40]); speak(strings[lang].listening, lang).
    - On clear/valid result (floor_clear or strip_result): playEarcon('pass'); pulse([60, 40, 60]); speak(message, lang).
    - On any warning, expired strip, blocked floor, gate failure, or unconfirmed result (floor_blocked, strip_expired, strip_noexpiry, strip_unknown, strip_disagree, strip_lowconf, ocr_unavailable, gate_*): playEarcon('uncertain'); pulse([120, 60, 120]); speak(message, lang).
    - Repeat button (#btn-repeat) or "repeat" voice intent calls initAudio() and repeatLast().
    - Stop button (#btn-stop) or "stop" voice intent calls stopSpeaking(), stops listening, resets to IDLE, and speaks strings[lang].cancelled.

---

R25 Confirm window, localStorage daily log, and "did I check" query rules (Prompt 7). These win over earlier lines where they conflict.

(a) Scope: Prompt 7 implements the confirm window (CONFIRM state after a valid strip verdict), localStorage daily check log (log.js), the "did I check" voice/button query (DID_I_CHECK), localized strings in public/data/strings.json (en, hi, ta), and wiring in public/js/main.js, public/js/intents.js, public/js/state.js, and public/index.html. Out of scope: automated self-test runner T1-T11 (Prompt 8) and final high-contrast CSS polish (Prompt 8).

(b) When the confirm window opens:
    - Opens ONLY after a valid, non-expired strip verdict (status === 'strip_result').
    - NEVER opens after expired strips, unknown medicines, unconfirmed/low-confidence/disagreeing reads, gate failures, or floor checks.
    - When status === 'strip_result' is announced:
      1. Transition state to CONFIRM (`STATES.CONFIRM`).
      2. Hold a pending entry `{ generic, spoken, spoken_hi, spoken_ta, strength, unit, expiry, dateKey, timestamp }` in memory (not yet written to localStorage).
      3. Speak the strip verdict followed by the localized confirm prompt (`strings[lang].confirm_prompt`, e.g., "Say confirm to log it."), and in the speak() `onEnd` callback start a 6-second confirm listening window (`CONFIRM_TIMEOUT_MS = 6000`).
      4. If the user says "confirm" (or "yes" / "log it" / "हां" / "पुष्टि" / "ஆம்" / "உறுதி") or clicks `#btn-confirm`: write the pending entry to localStorage, clear pending, play `'pass'` earcon + `[60, 40, 60]` pulse, speak `strings[lang].confirmed_logged` (e.g., "Logged for today."), and return to `IDLE`.
      5. If 6 seconds elapse with no confirmation, or the user says "cancel" / "stop" / "no", or clicks `#btn-stop`: discard the pending entry without writing to localStorage, speak `strings[lang].not_logged` (e.g., "Not logged."), and return to `IDLE`.

(c) localStorage schema and helper module (`public/js/log.js`):
    - Storage key: `'netrasatya.checks.v1'`.
    - Stored value: JSON array of confirmed check objects `{ id, generic, spoken, spoken_hi, spoken_ta, strength, unit, expiry, dateKey, timeLabel, timestamp }` where `dateKey` is local `YYYY-MM-DD` (e.g., `'2026-11-29'`) and `timeLabel` is local `HH:MM` 24-hour or readable local time.
    - Required exports in `public/js/log.js`:
      * `export function todayKey(now = new Date())`: returns local `'YYYY-MM-DD'`.
      * `export function appendCheck(entry, now = new Date())`: appends confirmed entry to `'netrasatya.checks.v1'` (wrapped in try/catch so storage quota/private mode never throws) and returns the saved record.
      * `export function getChecksForDate(dateKey = todayKey())`: returns array of entries matching `dateKey` (returns `[]` on missing or corrupt JSON without throwing).
      * `export function formatChecksSummary(entries, lang, stringsData, medicines)`: builds a natural spoken summary for today's confirmed checks:
        - If `entries.length === 0`: returns `stringsData[lang].strings.none_logged_today` (e.g., "No medicine checks logged today.").
        - If `entries.length > 0`: lists each entry's localized medicine name, strength, and local time (e.g., "Checked today: Paracetamol, 500 milligrams at 22:30.").
      * `export function clearChecks()`: removes `'netrasatya.checks.v1'` safely (for testing/reset).

(d) "Did I check" query (`DID_I_CHECK`):
    - Triggered by voice phrases ("did I check", "did I check my medicine", "what did I check", "check log", "क्या मैंने जाँच की", "मैंने क्या जाँचा", "நான் சரிபார்த்தேனா") in `intents.js` OR clicking `#btn-did-i-check` in `index.html`.
    - Reads `getChecksForDate(todayKey())`, formats the spoken summary via `formatChecksSummary(...)`, updates `#notice`, plays `'pass'` earcon if entries exist (or `'uncertain'` if none), speaks the summary in the active language, and returns to `IDLE`.

(e) HTML controls (`public/index.html`):
    - Add `#btn-confirm` ("Confirm") and `#btn-did-i-check` ("Did I check?") buttons if not already present, keeping all existing IDs intact.
    - `#btn-confirm` is enabled (or highlighted) only while state is `CONFIRM`, and disabled in `IDLE`/other states so accidental taps outside the confirm window do not log anything.

(f) Localization keys required in `public/data/strings.json` for `en`, `hi`, and `ta` (zero visual words like "see", "look", "screen", "green", "red", "clear"):
    - `confirm_prompt`:
      * en: `"Say confirm to log it."`
      * hi: `"इसे दर्ज करने के लिए कन्फर्म कहें।"`
      * ta: `"பதிவு செய்ய உறுதி என்று சொல்லுங்கள்."`
    - `confirmed_logged`:
      * en: `"Logged for today."`
      * hi: `"आज के लिए दर्ज किया गया।"`
      * ta: `"இன்றுக்காக பதிவு செய்யப்பட்டது."`
    - `not_logged`:
      * en: `"Not logged."`
      * hi: `"दर्ज नहीं किया गया।"`
      * ta: `"பதிவு செய்யப்படவில்லை."`
    - `none_logged_today`:
      * en: `"No medicine checks logged today."`
      * hi: `"आज कोई दवा जाँच दर्ज नहीं है।"`
      * ta: `"இன்று மருந்து சரிபார்ப்பு எதுவும் பதிவு செய்யப்படவில்லை."`
    - `checked_today_prefix`:
      * en: `"Checked today: "`
      * hi: `"आज जाँचा गया: "`
      * ta: `"இன்று சரிபார்த்தது: "`

---

R26 Automated self-test runner (T1-T11) and high-contrast accessible UI polish rules (Prompt 8). These win over earlier lines where they conflict.

(a) Scope: Prompt 8 implements the automated in-browser self-test suite (T1 through T11) in public/js/selftest.js, wires #btn-selftest and #selftest-results (or #notice/#testpanel output) in public/js/main.js and public/index.html, and polishes public/styles.css for high-contrast, large-target, mobile-first accessibility without breaking any existing DOM IDs or Prompt 1-7 features. Out of scope: final README/repo submission audit (Prompt 9).

(b) Self-test suite T1 through T11 (`public/js/selftest.js`):
    - Clicking `#btn-selftest` runs 11 deterministic automated tests sequentially (restoring prior `localStorage['netrasatya.checks.v1']` and active language when finished so user data is never lost), renders a clear per-test PASS/FAIL summary table/list in the test panel (`#selftest-results`), and speaks the total pass count (e.g., `"Self-test complete: 11 of 11 passed."` with `'pass'` earcon if 11/11 pass, or `'uncertain'` earcon if any fail).
    - Required 11 test cases (`T1`–`T11`):
      * `T1`: State machine transitions (`IDLE` -> `LISTENING` -> `CAPTURING` -> `OCR` -> `CONFIRM` -> `IDLE`, and invalid transition rejection).
      * `T2`: Intent parser (`parseIntent`) across English, Hindi, and Tamil phrases (`CHECK_STRIP`, `CHECK_FLOOR`, `CONFIRM`, `DID_I_CHECK`, `REPEAT`, `STOP`, `SET_LANG`).
      * `T3`: Image quality gates (`evaluateGates`) rejecting dark, glaring, and blurry synthetic canvases, and passing a clean high-contrast synthetic canvas.
      * `T4`: Floor obstacle heuristic (`checkFloor` / floor gate) distinguishing clear path vs. lower-center obstacle contrast.
      * `T5`: Strip verdict (`judgeStrip`) valid medicine match (`Paracetamol 500 mg EXP.MAR.2029` -> `strip_result`, `expiry: '2029-03'`).
      * `T6`: Strip verdict (`judgeStrip`) expired medicine detection (`Paracetamol 500 mg EXP.09/2025` -> `strip_expired`).
      * `T7`: Strip verdict (`judgeStrip`) safety rejections: missing expiry (`strip_noexpiry`), unknown medicine (`strip_unknown`), multi-frame disagreement (`strip_disagree`), and low digit confidence (`strip_lowconf`).
      * `T8`: OCR-unavailable fallback (`judgeStrip([null], ...)` -> `ocr_unavailable`).
      * `T9`: Multilingual string parity & safety wording check across `en`, `hi`, and `ta` in `strings.json` (every `en` key exists in `hi` and `ta`; zero banned visual words like `see`, `look`, `screen`, `green`, `red`, `clear`, `safe` in spoken strings).
      * `T10`: Confirm window & `localStorage` daily log round-trip (`appendCheck`, `getChecksForDate`, `formatChecksSummary` in `en`/`hi`/`ta`, corrupt JSON resilience, and cleanup/restore).
      * `T11`: Output primitives safety (`initAudio`, `playEarcon`, `pulse`, `speak` `onEnd` callback execution even when `speechSynthesis` is mocked/absent, `stopSpeaking`, `repeatLast`).

(c) High-contrast, large-target accessible UI (`public/styles.css` and `public/index.html`):
    - High contrast (`#000000` or `#0B0F14` background, `#FFFFFF` primary text, `#FFD60A` / `#38BDF8` high-contrast focus/active accents, >= 7:1 contrast ratio).
    - Touch targets: every interactive `<button>`, `<select>`, and `<input>` has `min-height: 52px`, clear spacing (`gap >= 10px`), large readable typography (`>= 18px` body, `>= 22px` primary buttons and status/notice readout), and bold `3px` `:focus-visible` outlines for TalkBack / switch / keyboard navigation.
    - Keep all existing element IDs (`#wake`, `#status`, `#transcript`, `#notice`, `#gates`, `#mode`, `#lang`, `#btn-repeat`, `#btn-stop`, `#btn-confirm`, `#btn-did-i-check`, `#image-file`, `#btn-selftest`, `#testpanel`, `#wispr-key`, etc.) intact and functional on 360px–430px mobile viewports with zero horizontal overflow.

---

R27 Expanded 10-medicine catalog, rotating sample strip generator, OCR date-number exclusion, and full EN/HI/TA voice & UI synchronization. These win over earlier lines where they conflict.

(a) 10-medicine catalog (`public/data/medicines.json`):
    - Include at least 10 common Indian medicines with `generic`, `brands`, `strengths`, `unit`, `spoken`, `spoken_hi`, and `spoken_ta`:
      1. `paracetamol` (brands: `["crocin", "dolo", "calpol"]`, strengths: `[500, 650]`, unit: `"mg"`, spoken: `"Paracetamol"`, spoken_hi: `"पैरासिटामोल"`, spoken_ta: `"பாராசிட்டமால்"`)
      2. `azithromycin` (brands: `["azithral", "azee"]`, strengths: `[250, 500]`, unit: `"mg"`, spoken: `"Azithromycin"`, spoken_hi: `"एज़िथ्रोमाइसिन"`, spoken_ta: `"அசித்ரோமைசின்"`)
      3. `amoxicillin` (brands: `["mox", "augmentin", "novamox"]`, strengths: `[250, 500]`, unit: `"mg"`, spoken: `"Amoxicillin"`, spoken_hi: `"एमोक्सिसिलिन"`, spoken_ta: `"அமோக்ஸிசிலின்"`)
      4. `cetirizine` (brands: `["cetzine", "okacet", "zyrtec"]`, strengths: `[5, 10]`, unit: `"mg"`, spoken: `"Cetirizine"`, spoken_hi: `"सेटिरिज़िन"`, spoken_ta: `"செட்டிரிசைன்"`)
      5. `pantoprazole` (brands: `["pan", "pantocid", "pan-d"]`, strengths: `[20, 40]`, unit: `"mg"`, spoken: `"Pantoprazole"`, spoken_hi: `"पैंटोप्राज़ोल"`, spoken_ta: `"பான்டோபிரசோல்"`)
      6. `ibuprofen` (brands: `["brufen", "combiflam"]`, strengths: `[200, 400]`, unit: `"mg"`, spoken: `"Ibuprofen"`, spoken_hi: `"इबुप्रोफेन"`, spoken_ta: `"இபுபுரோஃபென்"`)
      7. `metformin` (brands: `["glycomet", "glucophage"]`, strengths: `[500, 850, 1000]`, unit: `"mg"`, spoken: `"Metformin"`, spoken_hi: `"मेटफॉर्मिन"`, spoken_ta: `"மெட்ஃபார்மின்"`)
      8. `atorvastatin` (brands: `["lipitor", "atorva", "tonact"]`, strengths: `[10, 20, 40]`, unit: `"mg"`, spoken: `"Atorvastatin"`, spoken_hi: `"एटोरवास्टेटिन"`, spoken_ta: `"அடோர்வாஸ்டாடின்"`)
      9. `amlodipine` (brands: `["amlong", "stamlo"]`, strengths: `[5, 10]`, unit: `"mg"`, spoken: `"Amlodipine"`, spoken_hi: `"एम्लोडिपिन"`, spoken_ta: `"அம்லோடிபைன்"`)
      10. `aspirin` (brands: `["ecosprin", "disprin"]`, strengths: `[75, 150, 325]`, unit: `"mg"`, spoken: `"Aspirin"`, spoken_hi: `"एस्पिरिन"`, spoken_ta: `"ஆஸ்பிரின்"`)

(b) OCR dosage vs. date-number separation (`public/js/ocr.js`):
    - When extracting dosage strengths in `judgeStrip`, strip/exclude `MFG` and `EXP` date tokens (e.g., `MFG.APR.2026`, `EXP.MAR.2029`, `EXP.09/2025`, `02/28`, 4-digit years `2020`-`2039`) BEFORE scanning for dosage numbers, so manufacturing/expiry years are never mistaken for extra dosage strengths (`strip_unknown`).
    - Keep all 17 existing `judgeStrip` regression cases (A-Q) passing.

(c) Rotating sample strip generator (`public/js/selftest.js` and `public/js/main.js`):
    - `generateSampleStrip(kind = 'valid', index = null)` cycles across all 10 medicines in `medicines.json` on each click (when `index` is omitted, increment an internal rotation counter so every click draws the next medicine: Paracetamol, Azithromycin, Amoxicillin, Cetirizine, Pantoprazole, Ibuprofen, Metformin, Atorvastatin, Amlodipine, Aspirin).
    - Valid samples render clean high-contrast text: `<MEDICINE UPPERCASE> TABLETS IP`, `<STRENGTH> <UNIT>`, `MFG.APR.2026`, `EXP.MAR.2029` (or another future expiry) so Tesseract OCR reads them reliably and announces the exact medicine, strength, and expiry in the active language (`en`, `hi`, or `ta`).
    - Expired samples rotate across the 10 medicines as well, rendering `EXP.FEB.2024` so they trigger `strip_expired`.

(d) Full EN/HI/TA UI & voice synchronization (`public/js/main.js`, `public/js/input.js`, `public/data/strings.json`, `public/index.html`):
    - Switching `#lang` (`en`, `hi`, `ta`) or speaking a language command (`"Hindi"`, `"speak Hindi"`, `"हिन्दी"`, `"Tamil"`, `"speak Tamil"`, `"தமிழ்"`, `"English"`, `"speak English"`) immediately updates:
      1. Every visible button label and heading (`#wake`, `#btn-repeat`, `#btn-stop`, `#btn-confirm`, `#btn-did-i-check`, `#btn-selftest`, sample buttons, mode selector labels) using `strings.json[lang]`.
      2. `SpeechRecognition.lang` (`'en-IN'`, `'hi-IN'`, `'ta-IN'`) so voice recognition listens in the chosen language.
      3. Speaks the localized language confirmation (`strings[lang].lang_changed`).
    - If `SpeechRecognition` fires `not-allowed`, `service-not-allowed`, or `network` (such as inside an embedded IDE webview without mic access), speak and display a clear localized hint in `#notice` (e.g., `"Microphone blocked here. Open in Chrome or type/use buttons."`) and return cleanly to `IDLE` instead of failing silently.

---

R28 Inclusive Design System & Executive Visual Polish (Wispr Flow + Google Lookout aesthetic; zero JS/JSON changes).

(a) Scope & Safety: Edit ONLY `public/styles.css`, `public/index.html`, and `PROGRESS.md`. Do NOT modify any `.js` or `.json` files. Preserve every existing DOM ID (`#wake`, `#status`, `#transcript`, `#notice`, `#gates`, `#mode`, `#lang`, `#btn-confirm`, `#btn-did-i-check`, `#btn-repeat`, `#btn-stop`, `#testpanel`, `#btn-selftest`, `#selftest-results`, etc.), `aria-live`, `aria-label`, and event hook. Mark all decorative SVGs, halos, and equalizer bars `aria-hidden="true"` so TalkBack ignores them.

(b) Brand Header & State-Driven Hero Wake Stage:
    - Single centered mobile-first shell (`max-width: 480px`, generous spacing) with an elevated top header displaying `/logo.png`, **NetraSatya** title, subtitle, and crisp `#status` pill badge.
    - Make `#wake` an unmistakable tactile hero button (`min-height: 82px`, `font-size: 1.4rem`, bold weight) with a crisp inline SVG mic/soundwave icon (`aria-hidden="true"`), 5-bar kinetic equalizer visual, and state-reactive colors (`IDLE` = gold `#FFD60A` on `#0B0F14`; `LISTENING` = pulsing electric cyan `#38BDF8` sonar halo; `GATING`/`OCR` = amber `#F59E0B`; `CONFIRM` = emerald `#22C55E`; `ERROR` = crimson `#EF4444`).
    - Disable all pulse/equalizer animations inside `@media (prefers-reduced-motion: reduce)`.

(c) Multimodal Voice & Verdict Cards + WCAG AAA Controls:
    - Style `#transcript` ("You said") and `#notice` ("NetraSatya") as distinct, high-contrast dialogue cards (`>= 18px–20px` type, left accent borders, clear visual hierarchy) so sighted judges immediately see what the blind user hears.
    - Style `#gates` as compact telemetry pills (`Light`, `Blur`, `Glare`, `OCR`) and arrange `#mode`, `#lang`, `#btn-confirm`, `#btn-did-i-check`, `#btn-repeat`, and `#btn-stop` in clean 2-column thumb-friendly grids (`min-height: 54px`, `>= 10px` gap, crisp inline SVG icons with `aria-hidden="true"`, `>= 7:1` contrast, and `3px solid #FFD60A` `:focus-visible` rings).
    - Include multilingual sans-serif font fallbacks (`'Plus Jakarta Sans', 'Inter', 'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Tamil', system-ui, sans-serif`).

(d) Verification & Sample Lab (`#testpanel`) & Footer:
    - Style `#testpanel` as a refined bottom diagnostic card with clear button hierarchy, high-contrast green `PASS` / red `FAIL` badges in `#selftest-results`, zero horizontal overflow on `360px`, `375px`, and `430px` viewports, and a subtle trust disclaimer footer (`Prototype, not a medical device.`).

---

R29 Final Repository Audit & Hackathon Submission Readiness (Prompt 9). These win over earlier lines where they conflict.

(a) Scope: Audit the entire repository (`README.md`, `REAL_VS_STANDIN.md`, `PROGRESS.md`, `docs/SPEC.md`, `public/`), verify zero exposed API keys or stray temp artifacts, and polish `README.md` and `REAL_VS_STANDIN.md` so any judge inspecting the GitHub repository or live URL (`https://netrasatya.vercel.app/`) immediately sees the problem, architecture, safety gates, Wispr Flow integration design, real vs. stand-in boundaries, and exact local/mobile run instructions.

(b) `README.md` required sections:
    1. Project title (**NetraSatya — Vision That Tells You What You Cannot See**), tagline, live Vercel demo link (`https://netrasatya.vercel.app/`), and prototype disclaimer (`Prototype, not a medical device.`).
    2. Problem & Safety Principles (blind & low-vision medicine-strip verification and obstacle check in India; fail-closed *"Cannot confirm"* over false certainty; zero visual-only wording; high-contrast WCAG AAA + TalkBack ergonomics).
    3. Architecture & Pipeline (Voice Intent -> Optical Quality Gates [Light, Blur, Glare] -> 3-Frame Burst -> Deterministic OCR & Dosage/Date Parsing -> Multilingual TTS + Earcons + Haptics + Daily Check Log).
    4. Wispr Flow Integration & Real vs. Stand-In Summary (linking to `REAL_VS_STANDIN.md`).
    5. How to Run Locally & Verify (1-command static server + clicking **Run self-test** for `11/11 PASS`).

(c) `REAL_VS_STANDIN.md`: Ensure every real component (Web Speech API `en-IN`/`hi-IN`/`ta-IN`, Tesseract.js OCR, deterministic `judgeStrip` & optical gates, Web Audio earcons, Vibration API, `localStorage` log, 10-medicine catalog, `T1–T11` self-test suite) vs. stand-in/client-only boundary (zero embedded API secrets, optional BYOK Wispr Flow field, browser-side Tesseract.js stand-in for server-side vision/Wispr pipeline) is documented honestly and concisely.

---

R30 Flagship Visual Craft, Spatial Hierarchy & Mobile Ergonomics Polish (CSS + HTML layout/decorative SVG only; zero JS/JSON changes).

(a) Scope & Safety: Edit ONLY `public/styles.css`, `public/index.html`, and `PROGRESS.md`. Do NOT modify any `.js` or `.json` files. Preserve every DOM ID, ARIA attribute, and functional behavior (`11/11 PASS` self-test). Mark all decorative SVGs, halos, and dividers `aria-hidden="true"`.

(b) Elevated Visual Hierarchy & Surface Depth:
    - Obsidian canvas (`#06090F`) with layered glass-slate surfaces (`#0E1522` primary cards, `#151F30` interactive controls, subtle `1px solid rgba(148, 163, 184, 0.16)` top-lit borders, and soft ambient depth shadows).
    - **Brand Header:** Glassmorphic top bar with `/logo.png` (`48px` rounded-square emblem with subtle gold/cyan ring), **NetraSatya** title, subtitle `"Medicine & Obstacle Voice Guard"`, and a glowing live `#status` pill badge (dot indicator + crisp uppercase state text).
    - **Hero Voice Stage (`#wake`):** Tactile `88px` full-width pill/rounded-card hero button with radial spotlight sheen, centered inline SVG microphone + dual soundwave arcs (`aria-hidden="true"`), single-line `"Wake"` label (`1.55rem`, weight `800`), and a 5-bar kinetic equalizer that animates smoothly in `LISTENING`/`OCR` states (disabled under `prefers-reduced-motion: reduce`).
    - **Multimodal Dialogue Stage (`#transcript` & `#notice`):** Distinct speech-bubble / card styling with crisp uppercase micro-headers (`"YOU SAID"` in electric cyan `#38BDF8`, `"NETRASATYA"` in warm gold `#FFD60A`), generous `18px–20px` high-contrast readable typography (`#F8FAFC`), and clean empty-state hints.
    - **Text Command Bar (`#text-cmd` / `#btn-send`):** Sleek integrated pill composer (`min-height: 54px`) with clear focus ring so sighted judges or low-vision users can type commands effortlessly.
    - **Primary Action & Language Grid:** Clean 2-column grid (`gap: 12px`) with uniform `56px` height, `16px` bold typography, crisp inline SVG icons, distinct semantic styling for **Confirm** (emerald accent border/tint) and **Stop** (crimson safety button), and cleanly styled **Mode** + **Language (`EN / हिं / தமி`)** selectors with custom chevron arrows.
    - **Optical Gates Strip (`#gates`) & Verification Lab (`#testpanel`):** Horizontal pill telemetry strip for `Light`, `Blur`, `Glare`, and `OCR`, followed by a collapsible/clean diagnostic card for **Sample valid**, **Sample expired**, **Upload strip**, and **Run self-test** with high-contrast green `PASS` / red `FAIL` badges.

---

R31 Signature Kinetic Micro-Interactions, Optical Viewfinder Reticle & Semantic Verdict Polish (CSS + HTML only; zero JS/JSON changes).

(a) Scope & Safety: Edit ONLY `public/styles.css`, `public/index.html`, and `PROGRESS.md`. Do NOT modify any `.js` or `.json` files. Preserve every DOM ID, ARIA attribute, and functional behavior (`11/11 PASS` self-test). Mark all decorative SVGs, ripples, scanlines, corner brackets, and micro-labels `aria-hidden="true"` so TalkBack remains completely uncluttered. Disable all non-essential animations inside `@media (prefers-reduced-motion: reduce)`.

(b) Brand Header Trust Tag:
    - Below the subtitle in the top brand header, add a subtle high-contrast pill tag (`"FAIL-CLOSED • OFFLINE READY"`, `10px` uppercase tracking, cyan/gold border tint).

(c) Ambient Sonar Ripple & Tactile Spring Physics (`#wake`):
    - Add a subtle `3.5s` ambient gold breathing aura (`@keyframes wake-breathe`) in `IDLE` state, tactile spring press compression (`transform: scale(0.975)` with `cubic-bezier(0.34, 1.56, 0.64, 1)`), and expanding dual concentric sonar rings (`@keyframes sonar-ripple`) around `#wake` when active/listening.

(d) Optical Scanner Viewfinder Reticle & Laser Sweep:
    - Style the camera/preview stage (and sample canvas container when visible) with 4 illuminated corner viewfinder brackets (`[  ]`) and an animated translucent cyan laser scanline (`@keyframes laser-sweep`) that glides smoothly top-to-bottom while gating/scanning, snapping to emerald/amber/crimson border states.

(e) Semantic Verdict Tints & Micro-Labels:
    - Add subtle entrance slide (`@keyframes card-reveal`) and semantic left-border/ambient glows on `#notice` when verdict text appears (default luminous gold `#FFD60A`, emerald `#22C55E` tint when confirmed/valid, amber `#F59E0B` tint on `"Cannot confirm"`, crimson `#EF4444` tint on `"EXPIRED"` or obstacle warnings, using CSS `:has()` / text-independent hooks where supported, falling back cleanly to gold).
    - Add crisp `11px` uppercase `aria-hidden="true"` micro-labels (`LANGUAGE` above `#lang`, `SCAN MODE` above `#mode`) so the selector row is unmistakably distinct from the `#btn-floor` / `#btn-strip` action buttons below it.
    - Polish `#gates` into a clean multi-column pill dashboard and refine `#selftest-results` row spacing (`gap: 8px` after the green `PASS` badge so `PASS` and `T1:` never touch visually).

---

R32 Semantic Verdict States, Speech Rate Control & Visible Confirmed Dose Log.

(a) Scope & Safety: Preserve every existing DOM ID, ARIA attribute, and `11/11 PASS` self-test invariant (add `T12` only if backward-compatible, or keep `11/11 PASS` intact). Zero hardcoded API keys. All new UI text must localize cleanly across English (`en-IN`), Hindi (`hi-IN`), and Tamil (`ta-IN`).

(b) Semantic Verdict Hook (`data-verdict` on `#notice`):
    - Whenever `#notice` text is updated, automatically set `notice.dataset.verdict` based on outcome:
      * `"danger"` if text indicates expired medicine or obstacle warning (e.g., `/expired|obstacle|hazard|समाप्त|காலாவதி/i`).
      * `"warn"` if text indicates fail-closed uncertainty (e.g., `/cannot confirm|move closer|add light|पुष्टि नहीं|உறுதிப்படுத்த முடியவில்லை/i`).
      * `"confirmed"` if text indicates verified valid medicine, confirmed dose, or clear path.
      * `""` (empty) otherwise.
    - Style `#notice[data-verdict="confirmed"]` with emerald border/glow (`#22C55E`), `#notice[data-verdict="warn"]` with amber (`#F59E0B`), and `#notice[data-verdict="danger"]` with crimson (`#EF4444`).

(c) Speech Speed Selector (`#speech-rate`):
    - Add a `56px` accessible `<select id="speech-rate" aria-label="Speech speed">` with options `0.85` (`0.85x Slow`), `1.0` (`1.0x Normal`, default selected), and `1.25` (`1.25x Fast`), styled identically to `#lang` and `#mode` with a crisp `SPEECH SPEED` `aria-hidden="true"` micro-label.
    - Apply `parseFloat(speechRateSelect.value) || 1.0` to `SpeechSynthesisUtterance.rate` whenever NetraSatya speaks.

(d) Visible Confirmed Dose Log (`#dose-log-card` / `#dose-log` / `#btn-clear-log`):
    - Add a clean glass-slate card below the primary actions showing `"TODAY'S CONFIRMED DOSES"` (`#dose-log`, `aria-live="polite"`) populated from the existing `localStorage` confirmation history (showing time, medicine name/strength, and expiry date, or `"No doses confirmed yet today"` when empty) plus a compact `#btn-clear-log` button that clears today's log and announces confirmation.

R33 Prompt 10 Safety Wording and Checks Terminology. These rules override conflicting floor-output and R32 wording above.

(a) Floor outcomes may use only these exact lines in every language: `"Possible edge or step ahead. Probe with cane."` and `"Cannot confirm. Probe with cane."` `floor_clear` and `floor_blocked` are retired floor-result strings. Do not say or imply that a floor or path is clear or safe.

(b) R32(b)'s verdict colour hook keyed on `"clear path"` is withdrawn. A floor result must not produce the confirmed verdict.

(c) R32(d)'s visible log terminology uses `"checks"`, not `"doses"`: title `"TODAY'S CONFIRMED CHECKS"` and empty state `"No checks recorded yet today"`.

(d) Medicine aliases shorter than five letters must match complete OCR tokens, not substrings within other words. Punctuation inside a catalog alias is normalized consistently so aliases such as `"pan-d"` remain matchable. This rule does not authorize changing catalog entries.
