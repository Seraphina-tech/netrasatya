# PROGRESS
Stage: 3 done (voice input and intents). Code written; commit after the desktop microphone test. Next: stage 4 (camera, gates, floor check).
Done and working: Prompt 1: docker-compose.yml, .gitignore, .env.example, PROGRESS.md. Prompt 2: skeleton, state machine (state.js), strings loader (output.js), config.js, typed box. Prompt 3: intents.js, input.js, notice area, silence timer, cue words, failure handling, wake by button or double Space, Floor/Strip/Repeat buttons; typed tests and mocked-speech tests passed. The site runs at http://localhost:3000 via docker compose up.
NOT TESTED: real microphone speech on desktop and phone; real microphone-permission denial; phone layout; HTTPS deploy on Vercel (Checkpoint A); Hindi speech in hi-IN (Checkpoint B); single Space on a focused button after the Prompt 3 Space change.
Assumptions I had to make (should be none): none.
Known bugs: none known.
Exact next step: Prompt 4 (camera, three-frame capture, gates, floor check, sample strips). Rules R20 to R22 are in docs/SPEC.md section 21.
Suggested commit message: docs: spec R20-R22, rules, progress
