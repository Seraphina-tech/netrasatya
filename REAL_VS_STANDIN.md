# Real Components vs. Stand-Ins

NetraSatya is a static, browser-side prototype served by nginx. It has no application backend, cloud database, or server-side vision pipeline.

| Component | Implemented behavior | Boundary / stand-in |
| --- | --- | --- |
| Speech input | Browser Web Speech API recognition, configured for `en-IN`, `hi-IN`, and `ta-IN` where the browser supports it. | Browser support, permissions, network access, and installed recognition services determine availability. The current input path selects the Chrome/Web Speech adapter. |
| Wispr Flow | An optional bring-your-own-key (BYOK) UI field and an adapter placeholder are present. | No Wispr Flow API call or configured recognition adapter exists. The key field does not enable the service; its value is held only in page memory. It is not sent to a server. This is a client-only stand-in for a future integration, not a live Wispr integration. |
| OCR | Tesseract.js is loaded in the browser and reads English text from captured frames. | This browser-side OCR is a prototype stand-in for any hosted vision/OCR service. It depends on the CDN and browser resources; there is no server-side vision pipeline. |
| Medicine decision | Deterministic `judgeStrip` matches OCR text to the local catalog, checks supported strengths and expiry/date information, and rejects uncertainty such as unknown or disagreeing readings. | It is not clinical review, product-authenticity verification, drug-interaction checking, or dosing advice. Catalog entries are marked as samples needing pharmacist review. |
| Optical gates | Local image calculations check image quality, including darkness/coverage, blur, glare, and relevant edge/contrast conditions; the floor mode uses a lower-image contrast heuristic. | These are deterministic prototype heuristics, not a certified vision or navigation system. |
| Speech output and feedback | Browser speech synthesis uses the selected language; Web Audio generates earcons; the Vibration API is used when available. | Voice quality, audio playback, and vibration depend on device/browser support and user permissions. Haptics are best effort. |
| Daily check log | Confirmed checks are stored in browser `localStorage`, with an in-memory fallback if storage is unavailable. | Data stays in that browser profile; it is not synchronized, backed up, or sent to a server. |
| Catalog | Ten rotating sample medicines: Paracetamol, Azithromycin, Amoxicillin, Cetirizine, Pantoprazole, Ibuprofen, Metformin, Atorvastatin, Amlodipine, and Aspirin. Three legacy entries support regression cases. | The catalog is sample data and is not an authoritative or exhaustive medicines database. |
| Automated self-test | The in-browser T1–T11 suite exercises state transitions, intent parsing, image gates, floor heuristic, strip verdicts, localization wording, log behavior, and output primitives. | A passing deterministic self-test validates those software checks only; it does not certify real camera OCR, medical accuracy, microphone recognition, or safe navigation. |

## Fail-closed behavior

The application returns an uncertain/“Cannot confirm” result rather than treating a weak or ambiguous reading as a valid medicine match. Examples include unavailable OCR, an unknown medicine, disagreement between frames, low-confidence dosage digits, or missing/expired expiry information. Image-quality rejection also prevents a positive result from poor input. The floor heuristic is not a claim that a route is safe or clear.

## Credentials and deployment boundary

The public app is static and contains no embedded API credentials. The optional Wispr field is not connected to a service. Never commit or enter a production API secret into a public client-side page; a future live Wispr integration would need an appropriately secured design outside this static prototype. The current browser-only OCR and speech paths do not call an application backend.

## Disclaimer

**Prototype, not a medical device.** Use a pharmacist or qualified professional for medicine decisions and established mobility aids/support for navigation.
