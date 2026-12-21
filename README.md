# Kouventa

Conversation-first language practice for the family. An installable web app (PWA): no accounts, no server and no tracking. Progress stays on the device.

- `content/el.json`: the Greek course (units, grammar, phrases, drills, dialogues, missions)
- `js/course.js`: session builder (reviews, new material, drills, dialogues, missions)
- `js/srs.js`: FSRS-4.5 spaced repetition
- `js/text.js`: answer checking (accents, Greeklish, typos; never forgives grammar errors)
- `js/audio.js`: single audio manager (recordings first, device voice fallback with watchdog)
- `npm test`: logic tests

Run locally with `python3 -m http.server` and open http://localhost:8000.
