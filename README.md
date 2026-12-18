# TimeCapsule

Full-stack service for time-locked memories, letters, and anniversaries built with **FastAPI**, **React 19 (TypeScript)**, **shadcn/ui**, and **Google Gemini (`google-genai`)**.

## Local Development

1. **Backend** (`http://localhost:8001`):
   ```bash
   cd backend
   cp .env.example .env   # add GEMINI_API_KEY (or optional OPENAI_BASE_URL + OPENAI_API_KEY)
   uv sync
   uv run dev
   ```
2. **Frontend** (`http://localhost:5175`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## AI Provider Configuration (`backend/.env`)

- **Gemini SDK (default)**: Set `GEMINI_API_KEY` and optional `GEMINI_MODEL` (defaults to `gemini-2.5-flash-lite` with automatic fallback across `gemini-2.5-flash-lite` -> `gemini-2.0-flash` on `403`/`404`).
- **OpenAI-compatible proxy (optional)**: Set `OPENAI_BASE_URL` and `OPENAI_API_KEY` (plus optional `OPENAI_MODEL`) to route `POST /api/capsules/generate-prompt` to an OpenAI-compatible `/chat/completions` endpoint (e.g., OmniRoute or OpenRouter).

## Quality Checks

Run all typechecks, linters, and formatters from the repository root:

```bash
npm run check && npm run build
```

## AI Memory Prompt Assistant & Golden Dataset Benchmarks

The `POST /api/capsules/generate-prompt` endpoint generates 3 Ukrainian reflection questions and a draft letter to your future self using structured JSON output.

Run the golden dataset benchmark suite (`backend/benchmarks/golden_dataset.json`):

```bash
# Offline deterministic benchmark run (no paid billing required)
cd backend && uv run python benchmarks/run_benchmarks.py --mock

# Live provider benchmark run (schema, 3 questions, Ukrainian language, length, topic relevance)
cd backend && uv run python benchmarks/run_benchmarks.py

# Live provider benchmark run with optional Gemini LLM-as-a-judge quality scoring (1-5)
cd backend && uv run python benchmarks/run_benchmarks.py --judge
```
