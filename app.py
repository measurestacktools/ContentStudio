import os
from typing import Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAI, APIStatusError, APIConnectionError
from pydantic import BaseModel, field_validator

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
GROQ_BASE_URL = "https://api.groq.com/openai/v1"

# In-memory session state (never written to disk)
SESSION_KEY: Optional[str] = None
HISTORY: List[Dict] = []
HISTORY_MAX = 50

MODES: Dict[str, Dict[str, str]] = {
    "blog": {
        "label": "Blog Post",
        "description": "SEO-friendly blog draft with headline, intro, sections & CTA.",
        "system": "You are an expert blog writer. Write a well-structured, SEO-aware blog draft with a compelling headline, intro hook, clear subheadings, and a closing call-to-action.",
    },
    "social": {
        "label": "Social Post",
        "description": "Punchy cross-platform post with hook + hashtags.",
        "system": "You are a viral social media copywriter. Write a punchy cross-platform social post: strong hook first line, short lines, 3-5 relevant hashtags at the end.",
    },
    "instagram": {
        "label": "Instagram Caption",
        "description": "Scroll-stopping caption with line breaks, emojis & hashtags.",
        "system": "You are an Instagram caption expert. Write a scroll-stopping caption: hook line, short paragraphs with line breaks, a few tasteful emojis, CTA (comment/save/share), then 5-10 hashtags on separate lines.",
    },
    "linkedin": {
        "label": "LinkedIn Post",
        "description": "Professional thought-leadership post with hook & takeaways.",
        "system": "You are a LinkedIn thought-leadership ghostwriter. Write a professional post: hook in first 2 lines, personal angle, 3-5 line-break-separated insights, ending with a question to drive comments. No excessive emojis.",
    },
    "youtube": {
        "label": "YouTube Script",
        "description": "Video script: hook, chapters, CTA for subscribe.",
        "system": "You are a YouTube scriptwriter. Write a video script with: clickable title options, 5-second hook, intro, chapter sections with timestamps style headings, and an outro CTA to like & subscribe.",
    },
    "rewrite": {
        "label": "Rewrite",
        "description": "Rewrite input text clearly while keeping meaning.",
        "system": "You are a professional editor. Rewrite the user's text to be clearer, sharper and grammatically perfect while preserving the original meaning and key facts. Output only the rewritten text.",
    },
    "summarize": {
        "label": "Summarize",
        "description": "Concise summary with key points & TL;DR.",
        "system": "You are a precise summarizer. Summarize the user's text: start with a 1-2 sentence TL;DR, then bullet key points. Be faithful, no hallucinations.",
    },
    "expand": {
        "label": "Expand",
        "description": "Flesh out a short idea into a fuller draft.",
        "system": "You are a creative writing coach. Expand the user's short idea into a fuller, richer draft with concrete details, examples and flow. Stay on topic.",
    },
    "tone": {
        "label": "Tone Changer",
        "description": "Rephrase input into the selected tone.",
        "system": "You are a tone-matching rewriter. Rephrase the user's text exactly into the requested tone while keeping meaning. Output only the rephrased text.",
    },
    "hooks": {
        "label": "Hooks",
        "description": "10 attention-grabbing hooks/headlines for the topic.",
        "system": "You are a headline expert. Generate exactly 10 numbered, attention-grabbing hooks/headlines for the user's topic. Mix styles: curiosity, benefit, contrarian, how-to, listicle. Keep each under 15 words.",
    },
    "ideas": {
        "label": "Content Ideas",
        "description": "10 content ideas with angle + format per idea.",
        "system": "You are a content strategist. Generate exactly 10 numbered content ideas for the user's topic. For each: title, 1-line angle, suggested format (Reel/Post/Blog/Short). Keep it actionable.",
    },
}

TONES = ["Professional", "Casual", "Funny", "Bold", "Friendly"]
LENGTHS = ["Short", "Medium", "Long"]
LENGTH_HINT = {
    "Short": "Keep it SHORT: ~60-120 words (or ~5 lines for captions, ~5 hooks if applicable).",
    "Medium": "MEDIUM length: ~150-300 words with clear structure.",
    "Long": "LONG form: ~400-700 words with rich detail and subheadings.",
}

app = FastAPI(title="AI Content Studio")


class GenerateIn(BaseModel):
    mode: str
    topic: str
    tone: str = "Professional"
    length: str = "Medium"
    extra: Optional[str] = ""
    regenerate: Optional[bool] = False

    @field_validator("topic")
    @classmethod
    def topic_not_empty(cls, v: str) -> str:
        if v is None or not v.strip():
            raise ValueError("Topic/input is required.")
        if len(v) > 3000:
            raise ValueError("Topic/input must be 3000 characters or fewer.")
        return v


class KeyIn(BaseModel):
    key: str


def active_key() -> Optional[str]:
    if SESSION_KEY:
        return SESSION_KEY
    env_key = os.getenv("GROQ_API_KEY", "").strip()
    return env_key or None


def key_source() -> str:
    if SESSION_KEY:
        return "session"
    if os.getenv("GROQ_API_KEY", "").strip():
        return "env"
    return "none"


def groq_error_message(exc: Exception) -> tuple[int, str]:
    if isinstance(exc, APIStatusError):
        code = exc.status_code
        if code == 401:
            return 401, "Invalid Groq API key (401). Open Settings and paste a valid key."
        if code == 429:
            return 429, "Groq rate limit hit (429). Wait a bit, then try Regenerate."
        if code == 404:
            return 404, "Model not found (404). Check GROQ_MODEL in .env (default openai/gpt-oss-120b)."
        if code in (500, 502, 503):
            return 503, "Groq is temporarily unavailable (5xx). Try again in a moment."
        return code, f"Groq error ({code}): {str(exc)[:300]}"
    if isinstance(exc, APIConnectionError):
        return 503, "Could not reach Groq (network/DNS). Check your connection and try again."
    return 500, f"Generation failed: {str(exc)[:300]}"


@app.get("/api/status")
def api_status():
    key = active_key()
    return {"configured": bool(key), "source": key_source(), "model": MODEL}


@app.get("/api/modes")
def api_modes():
    return {
        "modes": [
            {"id": k, "label": v["label"], "description": v["description"]}
            for k, v in MODES.items()
        ],
        "tones": TONES,
        "lengths": LENGTHS,
    }


@app.post("/api/key")
def set_key(body: KeyIn):
    global SESSION_KEY
    key = (body.key or "").strip()
    if not key:
        return {"ok": False, "error": "Key is empty."}
    # Verify via models.list (live check, no generation cost)
    try:
        client = OpenAI(api_key=key, base_url=GROQ_BASE_URL, timeout=20.0)
        # iterate to force the request
        models = list(client.models.list())
        _ = len(models)
    except Exception as exc:  # noqa: BLE001
        status, msg = groq_error_message(exc)
        return {"ok": False, "error": msg, "status": status}
    SESSION_KEY = key
    return {"ok": True, "source": "session"}


@app.delete("/api/key")
def remove_key():
    global SESSION_KEY
    SESSION_KEY = None
    return {"ok": True, "source": key_source(), "configured": bool(active_key())}


@app.get("/api/history")
def get_history():
    return {"history": HISTORY}


@app.delete("/api/history")
def clear_history():
    HISTORY.clear()
    return {"ok": True}


@app.post("/api/generate")
def api_generate(body: GenerateIn):
    mode = (body.mode or "").strip().lower()
    tone = (body.tone or "").strip()
    length = (body.length or "").strip()

    if mode not in MODES:
        return JSONResponse({"ok": False, "error": f"Unknown mode '{body.mode}'. Choose one of: {', '.join(sorted(MODES))}."}, 400)
    # case-insensitive match for tone/length but canonical output
    tone_match = next((t for t in TONES if t.lower() == tone.lower()), None)
    if not tone_match:
        return JSONResponse({"ok": False, "error": f"Unknown tone '{body.tone}'. Choose one of: {', '.join(TONES)}."}, 400)
    length_match = next((lz for lz in LENGTHS if lz.lower() == length.lower()), None)
    if not length_match:
        return JSONResponse({"ok": False, "error": f"Unknown length '{body.length}'. Choose one of: {', '.join(LENGTHS)}."}, 400)

    key = active_key()
    if not key:
        return JSONResponse({"ok": False, "error": "No Groq API key configured. Open Settings and add your key, or set GROQ_API_KEY in .env."}, 503)

    meta = MODES[mode]
    length_hint = LENGTH_HINT[length_match]
    temperature = 1.0 if body.regenerate else 0.7
    variation = (
        " This is a REGENERATION: produce a fresh variation with a different angle/wording, same requirements."
        if body.regenerate
        else ""
    )
    extra = (body.extra or "").strip()
    extra_line = f" Extra requirements: {extra[:500]}" if extra else ""

    system = f"{meta['system']} Desired tone: {tone_match}. {length_hint}.{variation}{extra_line}"
    user_msg = f"Topic/input for '{meta['label']}':\n{body.topic.strip()}"

    try:
        client = OpenAI(api_key=key, base_url=GROQ_BASE_URL, timeout=60.0)
        resp = client.chat.completions.create(
            model=MODEL,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user_msg},
            ],
            temperature=temperature,
            max_tokens=1500,
        )
        content = (resp.choices[0].message.content or "").strip()
        if not content:
            return JSONResponse({"ok": False, "error": "Groq returned an empty response. Try Regenerate."}, 502)
    except Exception as exc:  # noqa: BLE001
        status, msg = groq_error_message(exc)
        return JSONResponse({"ok": False, "error": msg}, status)

    item = {
        "mode": mode,
        "label": meta["label"],
        "topic": body.topic.strip()[:200],
        "tone": tone_match,
        "length": length_match,
        "content": content,
    }
    HISTORY.insert(0, item)
    del HISTORY[HISTORY_MAX:]
    return {"ok": True, "mode": mode, "content": content, "tone": tone_match, "length": length_match}


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
