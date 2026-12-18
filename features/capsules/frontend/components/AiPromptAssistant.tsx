import { useState } from 'react'
import { Loader2, Plus, Sparkles, Wand2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useGeneratePromptMutation } from '../api/capsulesApi'
import type { GeneratePromptResponse, PromptTone } from '../api/types'

const TONE_OPTIONS: { value: PromptTone; label: string }[] = [
  { value: 'reflective', label: 'Рефлексивний' },
  { value: 'inspiring', label: 'Натхненний' },
  { value: 'nostalgic', label: 'Ностальгійний' },
]

const extractErrorMessage = (error: unknown, fallback: string): string => {
  if (typeof error === 'object' && error !== null && 'data' in error) {
    const data = error.data
    if (typeof data === 'object' && data !== null && 'detail' in data && typeof data.detail === 'string') {
      return data.detail
    }
    if (typeof data === 'string') {
      return data
    }
  }
  return fallback
}

interface AiPromptAssistantProps {
  capsuleTitle?: string
  unlockDate?: string
  onAppendText: (snippet: string) => void
}

export function AiPromptAssistant({ capsuleTitle = '', unlockDate, onAppendText }: AiPromptAssistantProps) {
  const [aiTopic, setAiTopic] = useState('')
  const [aiTone, setAiTone] = useState<PromptTone>('reflective')
  const [aiResult, setAiResult] = useState<GeneratePromptResponse | null>(null)
  const [aiError, setAiError] = useState('')
  const [generatePrompt, { isLoading: generating }] = useGeneratePromptMutation()

  const handleGeneratePrompt = async () => {
    const cleanTopic = aiTopic.trim() || capsuleTitle.trim()
    if (!cleanTopic) {
      setAiError('Введіть тему або ключові слова для генерації підказок.')
      return
    }
    setAiError('')
    try {
      const parsedTags = cleanTopic
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
      const response = await generatePrompt({
        topic: cleanTopic,
        tags: parsedTags.length > 1 ? parsedTags : [],
        unlock_date: unlockDate || undefined,
        tone: aiTone,
      }).unwrap()
      setAiResult(response)
    } catch (error: unknown) {
      setAiError(
        extractErrorMessage(
          error,
          "Не вдалося згенерувати підказки. Перевірте з'єднання або ключ Gemini API.",
        ),
      )
    }
  }

  return (
    <Card className="rounded-3xl border-[#EADFD8] bg-gradient-to-br from-[#FAF7F2] via-[#FFFDF9] to-[#FBE8E6]/60 shadow-xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FBE8E6] text-[#8c5346]">
              <Wand2 size={15} />
            </div>
            <CardTitle className="editorial-heading text-lg text-[#3d2c29]">
              AI-помічник для листа в майбутнє
            </CardTitle>
          </div>
          <Badge variant="secondary">Gemini 2.5 Flash</Badge>
        </div>
        <CardDescription className="text-xs text-[#7e6a65]">
          Опишіть тему або ключові слова — помічник запропонує 3 запитання для рефлексії та чернетку листа.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <Input
            value={aiTopic}
            onChange={(e) => setAiTopic(e.target.value)}
            placeholder="напр., Випускний, подорож у Карпати, мрії на 5 років"
            className="rounded-2xl border-[#EADFD8] bg-white text-sm text-[#3d2c29] placeholder:text-[#a4918c]"
          />
          <Button
            type="button"
            disabled={generating}
            onClick={handleGeneratePrompt}
            className="timecapsule-primary shrink-0 rounded-full px-5 text-xs font-semibold"
          >
            {generating ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                Генерація...
              </>
            ) : (
              <>
                <Sparkles size={14} />
                Згенерувати
              </>
            )}
          </Button>
        </div>

        {/* Tone Selector */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#7e6a65]">Тон:</span>
          {TONE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setAiTone(option.value)}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition-all ${
                aiTone === option.value
                  ? 'border-[#e8a49c] bg-[#e8a49c] text-white shadow-2xs'
                  : 'border-[#EADFD8] bg-white/90 text-[#7e6a65] hover:text-[#3d2c29]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        {aiError && (
          <p
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
          >
            {aiError}
          </p>
        )}

        {aiResult && (
          <div className="space-y-3 pt-1">
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#8c5346]">
                Запитання для рефлексії (натисніть, щоб додати в лист):
              </p>
              <div className="flex flex-col gap-2">
                {aiResult.prompt_questions.map((question, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onAppendText(question)}
                    className="flex items-start justify-between gap-2 rounded-2xl border border-[#EADFD8] bg-white/90 px-3.5 py-2.5 text-left text-xs text-[#3d2c29] transition-all hover:border-[#e8a49c] hover:bg-[#FFFDF9]"
                  >
                    <span className="leading-relaxed">{question}</span>
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      <Plus size={10} /> Додати
                    </Badge>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-[#EADFD8] bg-white/90 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#8c5346]">
                  Чернетка листа
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onAppendText(aiResult.draft_letter)}
                  className="rounded-full border-[#EADFD8] bg-[#FBE8E6]/60 text-xs font-semibold text-[#8c5346] hover:bg-[#FBE8E6]"
                >
                  Використати чернетку
                </Button>
              </div>
              <p className="whitespace-pre-wrap text-xs italic leading-relaxed text-[#5d4a46]">
                {aiResult.draft_letter}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
