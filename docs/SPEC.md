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


## 21. Addendum of 29 Nov (R20 to R22). Binding. Where it conflicts with an earlier section, this addendum wins.

R20 Prompt 4 decisions (camera, gates, floor check). These amend sections 4 and 15.
(a) Files. New: camera.js, gates.js, selftest.js. In Prompt 4 selftest.js holds ONLY the export generateSampleStrip(kind); runSelfTests arrives in Prompt 7. Edit: config.js (one constant, see (k)), main.js, index.html (enable the two sample buttons; add no ids), styles.css. No other file changes. PROGRESS.md may always be updated.
(b) Not in Prompt 4: speech output, sounds, vibration, OCR, Tesseract, medicines.json, confirm window, log, the self-test runner, language switching. Every line that will later be spoken is shown as on-screen text in #notice using t(). Labels in the #gates panel (for example "Verdict: PASS") are developer-facing text, not strings.json entries.
(c) Approved additions to section 15. gates.js exports evaluateFrames(frames, mode) returning { pass, key, frameIndex, readings, floor }. mode is "floor" or "strip". key is the failing gate's string key, or null. readings are those of the first failing frame, or of the last frame if all pass (R10). floor is "edge" or "unsure" when mode is "floor" and all gates pass, else null. selftest.js exports generateSampleStrip(kind) with kind "valid" or "expired", returning a 1280x720 canvas.
(d) Intent flow. In main.js, for CHECK_FLOOR and READ_STRIP (typed, spoken or button): show t('announce_floor') or t('announce_strip') in #notice, transition to CAPTURING synchronously inside the intent handler, then run the check. This overrides the "back to IDLE" part of R19(e) and R19(k) for these two intents only. All other intents behave as in Prompt 3.
(e) Camera path. openCamera() (reuses an already open stream; waits CONFIG.cameraWarmupMs only when the stream was newly opened), captureFrames(CONFIG.frames, CONFIG.frameGapMs) returning an array of canvases at the video's native size, then transition to GATING and call evaluateFrames. Errors: NotAllowedError or SecurityError gives notice t('perm_denied') and IDLE; any other camera error gives t('cam_error') and IDLE. Every error path calls closeCamera().
(f) Results (nothing is spoken yet). Then the state goes to IDLE (GATING to IDLE is allowed). Gate failure: notice t(key). Pass in floor mode: t('floor_edge') or t('floor_unsure'). Pass in strip mode: no notice; the #gates verdict says reading arrives in Prompt 5.
(g) Torch (R4 and 9.3), camera path only. On gate_dark_floor: if torchSupported() is true, call setTorch(true), keep the stream open, start a CONFIG.torchHoldMs timer that calls closeCamera(), and show t('gate_dark_floor'). If torch is not supported, show t('no_torch') and close the camera. The next CHECK_FLOOR reuses the open stream and cancels the timer. After every other outcome call closeCamera() (this also turns the torch off). READ_STRIP always turns the torch off first. Uploads never touch the torch: a dark floor upload shows t('gate_dark_floor') as plain text.
(h) Upload path. A chosen file or a sample button is accepted only in IDLE. Transitions: IDLE to PARSING to CAPTURING to GATING (the camera is skipped). The image counts as all three frames. The mode comes from the #testpanel selector, except the sample buttons, which always use strip mode. Reset the file input value afterwards so the same file can be chosen again. frameFromFile(file) uses createImageBitmap and draws at native size; on failure: console.error and notice t('cam_error').
(i) Preview. camera.js creates one video element with class camera-preview (autoplay, playsinline, muted), inserted immediately before #gates and visible only while a stream is open. No new id.
(j) Analysis math. Analysis copy: drawImage onto a canvas CONFIG.analysisWidth wide, height rounded from the aspect ratio, default smoothing (R11). Luma per pixel from section 8.3. meanLuma and stdDev (population standard deviation) over all pixels. lapVar = variance of the 3x3 Laplacian response (kernel in 8.4) over interior pixels only (exclude the 1-pixel border), computed as mean(L^2) minus mean(L)^2. glarePct = pixels with luma >= glareLuma divided by all pixels. edgePct = interior pixels with |dx|+|dy| >= edgeMag, divided by the interior pixel count, where dx = I(x+1,y) - I(x-1,y) and dy = I(x,y+1) - I(x,y-1). Gate order and modes: 8.5 with R1. Floor heuristic: 9.2 with R11, on the last frame only; rows 60 to 119 inclusive; a row's pixels are x = 0 to 159; gradient = |I(x,y) - I(x,y-1)|.
(k) CONFIG gains one constant: cameraWarmupMs: 700, with the comment (T). It is the wait after a newly opened stream starts playing, before the first frame.
(l) #gates panel, plain text: a readings line (meanLuma, stdDev, lapVar to 1 decimal; glarePct and edgePct as percentages to 1 decimal) and a line "Verdict: ..." with one of: "Verdict: FAIL <gate key>", "Verdict: PASS (strip: gates only)", "Verdict: PASS (floor: edge)", "Verdict: PASS (floor: unsure)".
(m) Sample generator (clarifies R16). Canvas 1280x720; background #F0F0F0; text #000000, bold sans-serif, horizontally centred; the four lines of R16; each line's font size = min(200 px, the largest size that fits 90 percent of the width); line height 1.15 x font size; the stack is vertically centred; if the stack is taller than 700 px, scale all sizes down together. No texture, noise, border or shadow. If the valid sample fails any strip gate, report the readings and STOP; do not change any threshold (R16).
(n) The sample canvas is shown in #testpanel as a canvas element with class sample-canvas, replacing any previous one.

R21 Real strips recorded by the owner on 29 Nov. These facts were typed from the owner's photos and have NOT been checked by the assistant. The owner must verify each row against the physical strip before Prompt 5. Prompt 4 does not use this table.
Strip | Printed name | Strength | Expiry as printed | In medicines.json
1 | Ascovit-500 (Vitamin C) | 100 mg + 400 mg (combination) | EXP. OCT. 2026 (expired) | No
2 | P-40, Pantoprazole | 40 mg | EXP MAR 2027 | Yes
3 | GABAPEX-100, Gabapentin | 100 mg | FEB.2027 with no EXP label (hidden by the crimp) | Yes (expect strip_noexpiry)
4 | Tranov-500, Tranexamic acid | 500 mg | EXP. JAN.2027, stamped vertically | Yes
5 | MEFPAS 500, Mefenamic acid | 500 mg | EXP.09/2025 (expired), stamped vertically | Yes
6 | AUGPEN 625 BID | 500 mg + 125 mg (combination) | EXP.MAY 2028 | No
7 | Viterol | not visible | EXP. OCT. 2027 | No
8 | Calcigen-F | combination | expiry cut off | No
9 | Nicip Plus | 100 mg + 325 mg (combination) | EXP.APR.28 | No (used as the "Not recognised" demo)
10 | Paracetamol Tablets IP 500 mg | 500 mg | EXP. 02/28 | Yes
11 | Ascovit-500, single cut piece | combination | OCT. 2026 (expired) | No
(a) For Prompt 5, medicines.json holds exactly these medicines: Paracetamol (500 mg and 650 mg), Pantoprazole (40 mg), Tranexamic acid (500 mg), Mefenamic acid (500 mg), Gabapentin (100 mg). Names array (letters-only stems, section 10.3a): paracetamol, pantoprazole, tranexamic, mefenamic, gabapentin. Display names: Paracetamol, Pantoprazole, Tranexamic acid, Mefenamic acid, Gabapentin. Every entry carries "status": "sample, needs pharmacist review". This amends 10.8.
(b) Combination guard (new rule for Prompt 5). Collect every strength token (R7) in a frame's OCR text. The frame's strength is the allowed (medicine, value, unit) triple among them. If the same frame also contains any strength token with a different (value, unit), or contains two different allowed triples, that frame yields no recognised result. This stops combination tablets such as 500 mg + 125 mg from being read as a single ingredient. It fails closed.
(c) Strips 4 and 5 have vertically stamped expiry text. The strip must be held so the stamp reads horizontally in the frame.
(d) Dosing codes are dropped (section 10.7 and D8 item 2). The only strip printing a code (AUGPEN BID) is a combination and is blocked by (b). Prompt 5b is cancelled unless the owner objects.
(e) Section 18 open item "exact medicine name and strength" is resolved by this table once the owner has verified it.

R22 Demo set (proposed) and honesty lines.
Scenes: 1 valid Paracetamol 500 mg (EXP. 02/28) reads name, strength and expiry and asks to confirm. 2 MEFPAS 500 (EXP.09/2025) says "Expired. Check with a pharmacist." 3 Nicip Plus says "Not recognised. Cannot confirm." (combination guard). 4 A glare or blurred shot of any foil strip gives a gate message. 5 Gabapentin says "Expiry not found. Cannot confirm." The generated sample strip is the fallback for every scene.
Pitch honesty lines: it reads only single-ingredient strips listed in its table and fails closed on everything else; OCR on shiny foil is unreliable by nature; the table is not pharmacist-reviewed; Chrome speech needs internet; there is no clinical validation.
