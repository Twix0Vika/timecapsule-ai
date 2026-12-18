import argparse
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from features.capsules.backend.ai_service import (  # noqa: E402
    generate_memory_prompt,
    load_gemini_api_key,
)
from features.capsules.backend.models import (  # noqa: E402
    GeneratePromptRequest,
    GeneratePromptResponse,
)

DATASET_PATH = Path(__file__).resolve().parent / "golden_dataset.json"
_CYRILLIC_RE = re.compile(r"[а-щьюяіїєґА-ЩЬЮЯІЇЄҐ]")

_TONE_OPENERS: dict[str, str] = {
    "reflective": "Зупиняюся на мить у тиші, щоб зберегти для тебе чесні думки про",
    "inspiring": "Пишу тобі з великою вірою в наші сили та натхненням, згадуючи",
    "nostalgic": "З особливою теплотою і легкою світлою ностальгією згадую",
}


class JudgeScore(BaseModel):
    score: int = Field(..., ge=1, le=5)
    reason: str


def _is_ukrainian(text: str) -> bool:
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return False
    cyrillic = sum(1 for ch in letters if _CYRILLIC_RE.match(ch))
    return (cyrillic / len(letters)) >= 0.75


def _mock_generate_prompt(req: GeneratePromptRequest) -> GeneratePromptResponse:
    topic = req.topic.strip()
    tags = [t.strip() for t in req.tags if t.strip()]
    tags_clause = f" Особливо хочеться згадати такі деталі, як {', '.join(tags)}." if tags else ""
    opener = _TONE_OPENERS.get(req.tone, _TONE_OPENERS["reflective"])
    unlock_note = (
        f" Коли ти відкриєш цю капсулу {req.unlock_date}, усміхнись тому, яким(ою) ти був(ла) сьогодні."
        if req.unlock_date
        else ""
    )

    questions = [
        f"Який найяскравіший момент із події «{topic}» ти найбільше боїшся забути?",
        "Що в цьому досвіді змінило тебе або дало новий погляд на життя?",
        "Яку найтеплішу пораду ти хочеш передати собі в майбутнє з цього дня?",
    ]
    draft = (
        f"Привіт, майбутній я! {opener} «{topic}».{tags_clause} "
        "Зараз кожна дрібниця здається живою й важливою: голоси, світло, очікування та внутрішній спокій. "
        "Я хочу, щоб ці рядки стали твоїм теплим якорем у майбутньому та нагадуванням, що найцінніші миті "
        f"живуть у вдячності й сміливості мріяти.{unlock_note}"
    )
    return GeneratePromptResponse(prompt_questions=questions, draft_letter=draft)


def _judge_output(
    case_input: dict[str, Any],
    questions: list[str],
    draft_letter: str,
) -> JudgeScore:
    api_key = load_gemini_api_key()
    client = genai.Client(api_key=api_key)
    judge_prompt = (
        "Оціни якість згенерованої відповіді для сервісу листів у майбутнє TimeCapsule за шкалою від 1 до 5.\n"
        "Критерії: природність української мови, відповідність темі/тегам/тону, емоційна теплота та глибина запитань.\n\n"
        f"Вхідні дані: {json.dumps(case_input, ensure_ascii=False)}\n"
        f"Запитання: {json.dumps(questions, ensure_ascii=False)}\n"
        f"Чернетка листа: {draft_letter}\n\n"
        "Поверни JSON з полями `score` (ціле число 1..5) та `reason` (коротке пояснення до 15 слів)."
    )
    response = client.models.generate_content(
        model="gemini-2.5-flash-lite",
        contents=judge_prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=JudgeScore,
            temperature=0.2,
        ),
    )
    return JudgeScore.model_validate_json((response.text or "").strip())


def run_suite(use_judge: bool, use_mock: bool, limit: int | None = None) -> int:
    dataset: list[dict[str, Any]] = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    if limit is not None:
        dataset = dataset[:limit]

    results: list[dict[str, Any]] = []
    saw_permission_denied = False

    for case in dataset:
        case_id = case["id"]
        expected = case["expected"]
        req = GeneratePromptRequest(**case["input"])

        start = time.perf_counter()
        failures: list[str] = []
        draft_len = 0
        judge_score: int | None = None

        try:
            output = _mock_generate_prompt(req) if use_mock else generate_memory_prompt(req)
            latency_ms = round((time.perf_counter() - start) * 1000)

            if len(output.prompt_questions) != expected["question_count"]:
                failures.append(f"questions={len(output.prompt_questions)}")

            draft_len = len(output.draft_letter)
            if draft_len < expected["min_draft_chars"]:
                failures.append(f"draft_too_short({draft_len})")
            if draft_len > expected["max_draft_chars"]:
                failures.append(f"draft_too_long({draft_len})")

            combined = " ".join([*output.prompt_questions, output.draft_letter]).lower()
            if not _is_ukrainian(combined):
                failures.append("non_ukrainian")

            keywords = [kw.lower() for kw in expected.get("relevance_keywords", [])]
            if keywords and not any(kw in combined for kw in keywords):
                failures.append("low_topic_relevance")

            if use_judge and not use_mock:
                judge = _judge_output(case["input"], output.prompt_questions, output.draft_letter)
                judge_score = judge.score
        except Exception as err:
            latency_ms = round((time.perf_counter() - start) * 1000)
            err_text = str(err)
            if "403" in err_text or "PERMISSION_DENIED" in err_text:
                saw_permission_denied = True
            failures.append(f"error:{type(err).__name__}: {err}")

        results.append(
            {
                "id": case_id,
                "tone": req.tone,
                "latency_ms": latency_ms,
                "passed": len(failures) == 0,
                "draft_chars": draft_len,
                "judge_score": judge_score,
                "notes": "OK" if not failures else "; ".join(failures),
            }
        )

    mode_label = "OFFLINE MOCK" if use_mock else "LIVE"
    header = (
        f"{'Case ID':<24} | {'Tone':<10} | {'Latency':>9} | {'Chars':>6} | "
        f"{'Judge':>5} | {'Status':<6} | Notes"
    )
    divider = "-" * len(header)
    print(f"\nTimeCapsule Gemini AI Benchmark Results ({mode_label})")
    print(divider)
    print(header)
    print(divider)

    for row in results:
        status_str = "PASS" if row["passed"] else "FAIL"
        judge_str = f"{row['judge_score']}/5" if row["judge_score"] is not None else "n/a"
        print(
            f"{row['id']:<24} | {row['tone']:<10} | {row['latency_ms']:>7}ms | "
            f"{row['draft_chars']:>6} | {judge_str:>5} | {status_str:<6} | {row['notes']}"
        )

    print(divider)
    total = len(results)
    passed_count = sum(1 for r in results if r["passed"])
    avg_latency = round(sum(r["latency_ms"] for r in results) / total) if total else 0
    scored = [r["judge_score"] for r in results if r["judge_score"] is not None]
    avg_judge = f"{(sum(scored) / len(scored)):.2f}/5" if scored else "n/a"
    print(
        f"Summary: {passed_count}/{total} passed | Avg Latency: {avg_latency}ms | "
        f"Avg Quality Score: {avg_judge}\n"
    )

    if saw_permission_denied:
        print(
            "Hint: Gemini returned 403 PERMISSION_DENIED (free tier unavailable for this project).\n"
            "  - Run deterministic suite offline: uv run python benchmarks/run_benchmarks.py --mock\n"
            "  - Or configure OPENAI_BASE_URL + OPENAI_API_KEY in backend/.env (e.g., OmniRoute / OpenRouter).\n"
        )

    return 0 if passed_count == total else 1


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run TimeCapsule Gemini AI golden dataset benchmarks."
    )
    parser.add_argument(
        "--judge",
        action="store_true",
        help="Run optional Gemini LLM-as-a-judge quality scoring (1-5) for each case.",
    )
    parser.add_argument(
        "--mock",
        action="store_true",
        help="Run deterministic benchmarks offline using local Ukrainian mock generation.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optional max number of benchmark cases to run.",
    )
    args = parser.parse_args()
    raise SystemExit(run_suite(use_judge=args.judge, use_mock=args.mock, limit=args.limit))


if __name__ == "__main__":
    main()
