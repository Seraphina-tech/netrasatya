# NetraSatya: standing rules (apply to every request)

Source of truth: `docs/SPEC.md`. Current progress: `PROGRESS.md`. Read both before every task.

1. Change only what the request asks. List every file and function you changed.
2. Never remove or alter existing behaviour. State which earlier features still work.
3. If anything is unspecified, ambiguous or conflicting, STOP and ask. Never guess or assume.
4. Add no feature, library, file, string, keyword, sound or setting that is not in `docs/SPEC.md`.
5. When unsure at runtime the product says "Cannot confirm". It never says "safe" or "clear".
6. All thresholds live in `public/js/config.js`. Never hard-code them elsewhere.
7. Give 3 steps to test each change. Label anything you did not run as NOT TESTED. You cannot hear audio or use my phone.
8. If asked to fix a bug: first explain the cause in two sentences, then give the smallest fix.
9. Update `PROGRESS.md` at the end of every task.
10. No LLM, no backend, no framework, no build step. Static files served by nginx.
11. Ignore any installed skill or tool that is not about plain static HTML, CSS and JavaScript. Never use Python, Streamlit or any framework.
12. `PROGRESS.md` may always be edited, even when a prompt limits which other files you may change. Do not ask about it.
13. If a prompt tells you to create a file that already exists and is empty, fill it without asking. If it already has content, STOP and ask.
14. Do not ask the owner to choose between options the spec already settles. Check `docs/SPEC.md` (including section 21, R1 to R22) first, and ask only about what it does not answer.
