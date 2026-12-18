import json
import os
import re
from pathlib import Path

import requests
from dotenv import load_dotenv
from google import genai
from google.genai import types

from .models import GeneratePromptRequest, GeneratePromptResponse

_BACKEND_ENV_PATH = Path(__file__).resolve().parents[3] / "backend" / ".env"

_TONE_INSTRUCTIONS: dict[str, str] = {
    "reflective": "спокійний, глибокий, рефлексивний та щирий тон",
    "inspiring": "натхненний, теплий, підтримуючий та сповнений віри у майбутнє тон",
    "nostalgic": "ніжний, ностальгійний, атмосферний та зворушливий тон",
}

_FALLBACK_GEMINI_MODELS = ("gemini-2.5-flash-lite", "gemini-2.0-flash")


class AIConfigurationError(RuntimeError):
    """Raised when required AI provider credentials are missing or unconfigured."""


class AIGenerationError(RuntimeError):
    """Raised when the AI provider fails to generate or return valid structured output."""


def _load_env() -> None:
    if _BACKEND_ENV_PATH.exists():
        load_dotenv(_BACKEND_ENV_PATH, override=False)


def load_gemini_api_key() -> str:
    """Load GEMINI_API_KEY from environment or backend/.env without hardcoding secrets."""
    _load_env()
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise AIConfigurationError(
            "GEMINI_API_KEY is not configured. Please add it to backend/.env."
        )
    return api_key


def _get_gemini_model_chain() -> list[str]:
    _load_env()
    primary = os.getenv("GEMINI_MODEL", "gemini-2.5-flash-lite").strip() or "gemini-2.5-flash-lite"
    chain: list[str] = []
    for candidate in (primary, *_FALLBACK_GEMINI_MODELS):
        if candidate and candidate not in chain:
            chain.append(candidate)
    return chain


def _build_prompt(payload: GeneratePromptRequest) -> str:
    tone_desc = _TONE_INSTRUCTIONS.get(payload.tone, _TONE_INSTRUCTIONS["reflective"])
    tags_text = ", ".join(tag.strip() for tag in payload.tags if tag.strip()) or "не вказано"
    unlock_text = payload.unlock_date.strip() if payload.unlock_date else "у майбутньому"

    return (
        "Ти — дбайливий літературний помічник сервісу TimeCapsule (цифрова скарбниця спогадів і листів у майбутнє).\n"
        "Твоє завдання — допомогти користувачу написати щирий лист собі в майбутнє українською мовою.\n\n"
        f"Тема / ключові слова: {payload.topic.strip()}\n"
        f"Теги: {tags_text}\n"
        f"Орієнтовна дата відкриття капсули: {unlock_text}\n"
        f"Бажаний тон: {payload.tone} ({tone_desc})\n\n"
        "Вимоги до відповіді у форматі JSON:\n"
        "1. `prompt_questions`: рівно 3 глибокі, теплі та конкретні запитання для рефлексії українською мовою, "
        "які безпосередньо стосуються вказаної теми та тегів.\n"
        "2. `draft_letter`: теплий, живий, емоційний чернетковий лист до майбутнього себе українською мовою "
        "(приблизно 80–220 слів), органічно вплітаючи тему, теги та вказаний тон.\n"
        "Пиши виключно українською мовою без англіцизмів і без markdown-обгорток."
    )


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def _validate_response(raw_text: str) -> GeneratePromptResponse:
    cleaned = _strip_json_fences(raw_text)
    if not cleaned:
        raise AIGenerationError("AI provider returned an empty response.")

    try:
        parsed = GeneratePromptResponse.model_validate_json(cleaned)
    except Exception as err:
        raise AIGenerationError(f"AI provider returned invalid structured JSON: {err}") from err

    questions = [q.strip() for q in parsed.prompt_questions if q.strip()]
    if len(questions) != 3:
        raise AIGenerationError(f"Expected 3 reflection questions, got {len(questions)}.")

    return GeneratePromptResponse(
        prompt_questions=questions,
        draft_letter=parsed.draft_letter.strip(),
    )


def _generate_via_openai_compatible(payload: GeneratePromptRequest) -> GeneratePromptResponse:
    _load_env()
    base_url = os.getenv("OPENAI_BASE_URL", "").strip().rstrip("/")
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise AIConfigurationError("OPENAI_API_KEY is required when OPENAI_BASE_URL is configured.")

    model = (
        os.getenv("OPENAI_MODEL", "").strip()
        or os.getenv("GEMINI_MODEL", "").strip()
        or "gemini-2.5-flash-lite"
    )
    prompt = _build_prompt(payload)
    endpoint = f"{base_url}/chat/completions"

    try:
        res = requests.post(
            endpoint,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "Return strictly valid JSON with keys `prompt_questions` (array of 3 Ukrainian strings) "
                            "and `draft_letter` (Ukrainian string)."
                        ),
                    },
                    {"role": "user", "content": prompt},
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.7,
            },
            timeout=30,
        )
        res.raise_for_status()
        data = res.json()
    except Exception as err:
        raise AIGenerationError(f"OpenAI-compatible endpoint request failed: {err}") from err

    try:
        content = data["choices"][0]["message"]["content"]
        if not isinstance(content, str):
            content = json.dumps(content, ensure_ascii=False)
    except (KeyError, IndexError, TypeError) as err:
        raise AIGenerationError(f"Unexpected OpenAI-compatible response shape: {err}") from err

    return _validate_response(content)


def _is_retryable_model_error(err: Exception) -> bool:
    msg = str(err).upper()
    return any(code in msg for code in ("403", "PERMISSION_DENIED", "404", "NOT_FOUND"))


def _generate_via_gemini(payload: GeneratePromptRequest) -> GeneratePromptResponse:
    api_key = load_gemini_api_key()
    prompt = _build_prompt(payload)
    client = genai.Client(api_key=api_key)

    last_error: Exception | None = None
    for model_name in _get_gemini_model_chain():
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=GeneratePromptResponse,
                    temperature=0.7,
                ),
            )
            return _validate_response(response.text or "")
        except Exception as err:
            last_error = err
            if _is_retryable_model_error(err):
                continue
            raise AIGenerationError(f"Gemini API request failed ({model_name}): {err}") from err

    raise AIGenerationError(
        f"Gemini API request failed across all fallback models: {last_error}"
    ) from last_error


def generate_memory_prompt(payload: GeneratePromptRequest) -> GeneratePromptResponse:
    """Generate 3 reflection questions and a Ukrainian draft letter via OpenAI-compatible API or Gemini fallback chain."""
    _load_env()
    if os.getenv("OPENAI_BASE_URL", "").strip():
        return _generate_via_openai_compatible(payload)
    return _generate_via_gemini(payload)
