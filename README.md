# AI Content Studio

Premium dark creator-studio UI (pink/violet) for generating real content with Groq (`openai/gpt-oss-120b`).
Mode cards + editor layout — not a single-prompt chatbot.

## Features
- **11 real modes** via single `POST /api/generate {mode, topic, tone, length, extra?}` — each with its own tailored system prompt:
  `blog, social, instagram, linkedin, youtube, rewrite, summarize, expand, tone, hooks, ideas`
- Tone selector (Professional/Casual/Funny/Bold/Friendly), length selector (Short/Medium/Long)
- Required topic/input area (≤3000 chars), editable result `<textarea>`, Copy, Regenerate (temp bump + variation instruction), Clear
- Per-card mode descriptions; session history sidebar (click to reload), in-memory server + UI list
- Settings modal: verify key via Groq `models.list`, session memory, Remove; `.env` fallback; status pill
- Validation: bad mode/tone/length whitelists, empty/long input; friendly errors incl. Groq 401/429/404/503

## Quickstart
```bash
pip install -r requirements.txt
copy .env.example .env   # add GROQ_API_KEY (or use Settings modal in UI)
uvicorn app:app --port 8007
```
Open http://localhost:8007

## API
- `GET /api/status` → `{configured, source, model}`
- `GET /api/modes` → modes/tones/lengths
- `POST /api/key {key}` → verifies via `models.list`, stores in session memory
- `DELETE /api/key` → removes session key
- `POST /api/generate {mode, topic, tone, length, extra?, regenerate?}` → `{ok, mode, content, ...}`
- `GET /api/history` / `DELETE /api/history`

## Tests
```bash
pip install -r requirements-test.txt
pytest -q
```

## Also here: `garden/`

**Rainstorm at One Millimeter** — a self-contained Three.js experience (vendored three r0.187,
fully procedural, no build step): stand ant-high on a leaf while exercise-ball raindrops
detonate into crystal crowns, glass domes roll and merge, and a furred bumblebee thunders
over the grass canyon. See [`garden/README.md`](garden/README.md).

```bash
python3 -m http.server 8123 --directory garden   # → http://localhost:8123
node garden/scripts/smoke.mjs                    # headless world + simulation check
```
