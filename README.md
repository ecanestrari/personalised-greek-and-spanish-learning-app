# personalised-greek-and-spanish-learning-app

**Kouventa**: conversation-first language practice for the family. It currently has a Greek course (Standard Modern Greek with Cypriot notes, explanations comparing with Spanish) and an Argentinian Spanish course (Rioplatense, with vos, explanations in English).

It's an installable web app (PWA) with no accounts, no server, no tracking and no paid APIs. Each learner's progress stays on their own device, and names used in example sentences are stored there too, never in this repository.

## Layout

- `content/el.json`, `content/es-AR.json`: the courses (units, grammar, phrases, drills, dialogues, missions). `{me}` / `{child}` placeholders are filled from device settings. 17 units each, about 300 phrases. Units were written by an AI and still need a native speaker's check (Course → Look through it).
- `js/course.js`: session builder (reviews, new material, drills, dialogues, missions)
- `js/srs.js`: FSRS-4.5 spaced repetition
- `js/text.js`: answer checking (accents, Greeklish, typos; never forgives grammar errors)
- `js/audio.js`: single audio manager (recordings first, then the device voice with a watchdog)
- `js/personalise.js`: fills names and gendered forms per learner
- `sw.js`: offline cache

## Develop

```
npm test                      # logic tests (Node 20+)
python3 -m http.server 8000   # then open http://localhost:8000
```
