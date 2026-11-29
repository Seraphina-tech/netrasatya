# NetraSatya — Vision That Tells You What You Cannot See

**Voice-first medicine-strip verification and obstacle awareness for blind and low-vision people in India.**

**Live demo:** [https://netrasatya.vercel.app/](https://netrasatya.vercel.app/)

> **Prototype, not a medical device.** NetraSatya is an experimental assistive prototype, not a substitute for a pharmacist, clinician, or mobility aid.

## Problem and safety principles

Medicine packaging and everyday obstacles can be difficult to inspect without sight. NetraSatya offers voice-driven checks for medicine-strip text and a simple floor-obstacle heuristic. It is designed to fail closed: when image quality, OCR, medicine identity, dosage strength, expiry, or frames are uncertain, the response is **“Cannot confirm”** rather than a confident guess.

- A match is a text-reading result, not a recommendation to take a medicine or a verification of its authenticity.
- The floor check reports only limited edge/step patterns; it cannot establish route conditions or replace a mobility aid.
- Voice-first prompts avoid relying on visual-only instructions. The interface uses a high-contrast design, 7:1 target, and TalkBack-friendly controls; this is not a formal conformance certification.
- Image analysis and daily history run in the browser. The log is local to that browser and device.

## Architecture and pipeline

```mermaid
flowchart LR
  A[Voice intent / typed command] --> B{Check mode}
  B -->|Medicine strip| C[Camera capture: 3 frames]
  C --> D[Optical quality gates: light, blur, glare]
  D -->|Pass| E[Accepted 3-frame burst to Tesseract.js OCR]
  E --> F[Deterministic medicine, strength, and date parsing]
  F --> G[Fail-closed result and confirmation]
  B -->|Floor| H[Camera capture and optical quality gates]
  H -->|Pass| I[Floor obstacle contrast heuristic]
  G --> J[Localized speech, earcon, optional haptic]
  I --> J
  G --> K[Daily check log in localStorage]
```

For strip checks, the browser captures three frames and evaluates their optical quality before OCR; rejected frames do not proceed to a positive strip verdict.

Speech recognition uses the browser Web Speech API; outputs use browser speech synthesis, Web Audio earcons, and vibration where supported. The strip catalog contains ten rotating sample medicines: Paracetamol, Azithromycin, Amoxicillin, Cetirizine, Pantoprazole, Ibuprofen, Metformin, Atorvastatin, Amlodipine, and Aspirin. Three additional legacy entries remain for regression coverage; they are not part of the ten-medicine sample rotation.

English, Hindi, and Tamil UI and speech locales are supported (`en-IN`, `hi-IN`, and `ta-IN`). The medicine catalog is draft data and has not been reviewed by a pharmacist. The Hindi and Tamil lines are drafts and have not been reviewed by native speakers. Browser voice availability and camera, audio, and vibration permissions vary by device.

## Wispr Flow integration and real vs. stand-in

**Wispr Flow is NOT integrated.** Chrome/Web Speech is used for speech input, and the Wispr adapter is a stub. The optional key field does not activate a Wispr service; there is no Wispr API request or backend. Do not enter a production secret in the public demo. See [REAL_VS_STANDIN.md](./REAL_VS_STANDIN.md) for the full implementation boundary.

## Run locally and verify

With Docker Compose installed, from the repository root run this one command:

```sh
docker compose up web
```

Open [http://localhost:3000/](http://localhost:3000/) and click **Run self-test**. The expected result is **11/11 PASS**. Stop the local server with `Ctrl+C`.

For phone testing, open the HTTPS live demo on the device and grant browser camera/microphone permissions when asked. Mobile browsers generally require a secure context for camera access; a plain-HTTP LAN address may not provide it. Do not treat a successful self-test as proof of real-world medicine or obstacle detection.
