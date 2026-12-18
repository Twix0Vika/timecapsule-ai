import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDispatch } from 'react-redux'
import {
  ArrowRight,
  CalendarDays,
  Clock3,
  FileImage,
  Image as ImageIcon,
  LockKeyhole,
  LogOut,
  Plus,
  Sparkles,
  Trash2,
  UnlockKeyhole,
} from 'lucide-react'
import { logout } from '@features/auth/frontend/api/authSlice'
import { isDevAuthBypassEnabled } from '@features/auth/frontend/config'
import { useCreateCapsuleMutation, useDeleteCapsuleMutation, useListCapsulesQuery } from '../api/capsulesApi'
import type { Capsule } from '../api/types'
import { AiPromptAssistant } from '../components/AiPromptAssistant'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024

type DashboardTab = 'all' | 'locked' | 'unlocked'
type SelectedPhoto = {
  url: string
  title: string
  text: string | null
}

const getMediaUrl = (path?: string | null) => {
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) return path
  return `http://localhost:8001/media/${path}`
}

const formatDate = (value: string) =>
  new Intl.DateTimeFormat('uk-UA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value))

function getApiErrorMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('data' in error)) return null
  const data = error.data
  if (typeof data === 'string') return data
  if (typeof data === 'object' && data !== null && 'detail' in data) {
    return typeof data.detail === 'string' ? data.detail : null
  }
  return null
}

function CountdownBadge({ target }: { target: string }) {
  const [now, setNow] = useState(Date.now())
  const remaining = Math.max(0, new Date(target).getTime() - now)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  if (remaining === 0) {
    return (
      <Badge variant="success">
        <UnlockKeyhole aria-hidden="true" size={12} />
        Готово до відкриття
      </Badge>
    )
  }

  const days = Math.floor(remaining / 86_400_000)
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000)
  const minutes = Math.floor((remaining % 3_600_000) / 60_000)
  const seconds = Math.floor((remaining % 60_000) / 1000)

  return (
    <Badge variant="secondary" className="tabular-nums">
      <Clock3 aria-hidden="true" size={12} />
      {days > 0 && `${days}д `}
      {String(hours).padStart(2, '0')}г {String(minutes).padStart(2, '0')}хв{' '}
      {String(seconds).padStart(2, '0')}с
    </Badge>
  )
}

function CapsuleStatus({ status }: { status: Capsule['status'] }) {
  if (status === 'locked') {
    return (
      <Badge variant="secondary">
        <LockKeyhole aria-hidden="true" size={12} />
        Запечатана
      </Badge>
    )
  }

  return (
    <Badge variant="success">
      <UnlockKeyhole aria-hidden="true" size={12} />
      {status === 'opened' ? 'Переглянута' : 'Готова'}
    </Badge>
  )
}

export function DashboardPage() {
  const navigate = useNavigate()
  const dispatch = useDispatch()
  const { data: capsules = [], isLoading, error } = useListCapsulesQuery()
  const [deleteCapsule, { isLoading: isDeleting }] = useDeleteCapsuleMutation()
  const [createCapsule, { isLoading: isCreating }] = useCreateCapsuleMutation()

  const [activeTab, setActiveTab] = useState<DashboardTab>('all')
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [selectedPhoto, setSelectedPhoto] = useState<SelectedPhoto | null>(null)
  const [title, setTitle] = useState('')
  const [target, setTarget] = useState('')
  const [text, setText] = useState('')
  const [notifyEmail, setNotifyEmail] = useState('dev@example.com')
  const [files, setFiles] = useState<File[]>([])
  const [formError, setFormError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const stats = useMemo(
    () => ({
      total: capsules.length,
      locked: capsules.filter((capsule) => capsule.status === 'locked').length,
      ready: capsules.filter((capsule) => capsule.status === 'ready').length,
      opened: capsules.filter((capsule) => capsule.status === 'opened').length,
    }),
    [capsules],
  )

  const filteredCapsules = useMemo(() => {
    if (activeTab === 'locked') {
      return capsules.filter((capsule) => capsule.status === 'locked')
    }
    if (activeTab === 'unlocked') {
      return capsules.filter((capsule) => capsule.status !== 'locked')
    }
    return capsules
  }, [activeTab, capsules])

  const memoryPhotos = useMemo(
    () =>
      capsules.flatMap((capsule) => {
        if (capsule.status === 'locked') return []
        return capsule.media_files.map((url) => ({
          url,
          title: capsule.title,
          text: capsule.text,
        }))
      }),
    [capsules],
  )

  const resetForm = () => {
    setTitle('')
    setTarget('')
    setText('')
    setFiles([])
    setFormError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? [])
    const totalBytes = selected.reduce((total, file) => total + file.size, 0)
    if (totalBytes > MAX_UPLOAD_BYTES) {
      setFormError('Загальний розмір файлів не може перевищувати 15 МБ.')
      setFiles([])
      event.target.value = ''
      return
    }
    setFormError('')
    setFiles(selected)
  }

  const submitCapsule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const unlockDate = new Date(target)
    if (!Number.isFinite(unlockDate.getTime()) || unlockDate.getTime() <= Date.now()) {
      setFormError('Оберіть коректну дату розблокування у майбутньому.')
      return
    }
    if (!title.trim() || !notifyEmail.trim()) {
      setFormError('Заповніть назву капсули та email для сповіщення.')
      return
    }

    setFormError('')
    try {
      await createCapsule({
        title: title.trim(),
        target_datetime: unlockDate.toISOString(),
        text,
        notify_email: notifyEmail.trim(),
        files,
      }).unwrap()
      resetForm()
      setIsCreateOpen(false)
    } catch (submitError: unknown) {
      setFormError(
        getApiErrorMessage(submitError) ?? 'Не вдалося створити капсулу. Перевірте дані та спробуйте ще раз.',
      )
    }
  }

  const handleDelete = async (capsule: Capsule) => {
    if (!window.confirm(`Видалити капсулу «${capsule.title}»? Цю дію неможливо скасувати.`)) {
      return
    }
    try {
      await deleteCapsule(capsule.id).unwrap()
    } catch (deleteError: unknown) {
      window.alert(getApiErrorMessage(deleteError) ?? 'Не вдалося видалити капсулу.')
    }
  }

  const handleLogout = () => {
    dispatch(logout())
    navigate('/login')
  }

  const tabs: { value: DashboardTab; label: string; count: number }[] = [
    { value: 'all', label: 'Усі капсули', count: stats.total },
    { value: 'locked', label: 'Запечатані', count: stats.locked },
    { value: 'unlocked', label: 'Відкриті', count: stats.ready + stats.opened },
  ]

  return (
    <main className="timecapsule-shell min-h-screen pb-16">
      <header className="timecapsule-header">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="timecapsule-logo flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
              <Sparkles aria-hidden="true" size={18} />
            </div>
            <div className="min-w-0">
              <p className="editorial-heading text-lg font-bold leading-none tracking-tight">TimeCapsule</p>
              <p className="mt-1 truncate text-[11px] font-medium text-[#7e6a65]">Скарбниця спогадів</p>
            </div>
          </div>

          <nav
            aria-label="Фільтр капсул"
            className="hidden items-center gap-1 rounded-full border border-[#EADFD8] bg-[#FAF7F2] p-1 md:flex"
          >
            {tabs.map((tab) => (
              <Button
                key={tab.value}
                type="button"
                variant={activeTab === tab.value ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={activeTab === tab.value}
                onClick={() => setActiveTab(tab.value)}
                className={
                  activeTab === tab.value
                    ? 'bg-white text-[#3d2c29] shadow-sm hover:bg-white'
                    : 'text-[#7e6a65]'
                }
              >
                {tab.label} <span className="text-[10px] opacity-70">{tab.count}</span>
              </Button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {isDevAuthBypassEnabled && (
              <Badge variant="secondary" className="hidden lg:inline-flex">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#e8a49c]" />
                Dev mode
              </Badge>
            )}
            <Button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="timecapsule-primary rounded-full px-4"
            >
              <Plus aria-hidden="true" size={15} />
              <span className="hidden sm:inline">Нова капсула</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleLogout}
              aria-label="Вийти з облікового запису"
              className="rounded-full text-[#7e6a65] hover:bg-white hover:text-[#3d2c29]"
            >
              <LogOut aria-hidden="true" size={15} />
            </Button>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden bg-gradient-to-br from-[#FAF7F2] via-[#FFFDF9] to-[#FBE8E6] pb-12 pt-24">
        <div className="pointer-events-none absolute -right-20 -top-20 h-80 w-80 rounded-full bg-[#FBE8E6]/60 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-5 py-8 sm:px-8">
          <Badge variant="outline" className="mb-5 border-[#EADFD8] bg-white/70 uppercase tracking-[0.12em]">
            <Sparkles aria-hidden="true" size={12} />
            Скарбниця спогадів · Ваш особистий архів
          </Badge>
          <h1 className="editorial-heading max-w-4xl text-5xl leading-tight text-[#3d2c29] sm:text-6xl lg:text-7xl">
            Збережи момент
            <br />
            <span className="font-normal italic text-[#8c5346]">до того, як він стане спогадом.</span>
          </h1>
          <p className="mt-5 max-w-2xl text-sm leading-7 text-[#7e6a65] sm:text-base">
            Кожна капсула — це діалог із майбутнім. Запечатай свої найщиріші почуття, подорожі та важливі
            миті, щоб повернутися до них у потрібний час.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="timecapsule-primary rounded-full px-6"
            >
              <Plus aria-hidden="true" size={16} />
              Створити капсулу часу
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab('unlocked')}
              className="timecapsule-secondary rounded-full px-5"
            >
              Переглянути відкриті <ArrowRight aria-hidden="true" size={14} />
            </Button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl space-y-8 px-5 pt-8 sm:px-8">
        {isDevAuthBypassEnabled && (
          <Badge variant="secondary" className="px-4 py-2 text-xs">
            Development preview: local mock capsule data
          </Badge>
        )}

        {memoryPhotos.length > 0 && (
          <Card className="bento-card overflow-hidden rounded-3xl border-[#EADFD8] bg-[#FFFDF9]/90 shadow-sm">
            <CardHeader className="flex-row items-start justify-between gap-4 space-y-0 p-5 sm:p-6">
              <div>
                <p className="editorial-kicker">Зібрані миттєвості</p>
                <CardTitle className="editorial-heading mt-1 text-2xl text-[#3d2c29]">
                  Галерея спогадів
                </CardTitle>
                <p className="mt-1 text-sm text-[#7e6a65]">Кадри з уже відкритих капсул</p>
              </div>
              <Badge variant="secondary" className="shrink-0">
                <ImageIcon aria-hidden="true" size={12} />
                {memoryPhotos.length} фото
              </Badge>
            </CardHeader>
            <CardContent className="memory-gallery-row px-5 pb-5 sm:px-6 sm:pb-6">
              {memoryPhotos.map((photo, index) => (
                <Button
                  key={`${photo.title}-${index}`}
                  type="button"
                  variant="ghost"
                  onClick={() => setSelectedPhoto(photo)}
                  className="memory-gallery-thumbnail group relative h-32 w-32 shrink-0 overflow-hidden rounded-2xl border border-[#EADFD8] p-0"
                  aria-label={`Переглянути фото: ${photo.title}`}
                >
                  <img
                    src={getMediaUrl(photo.url)}
                    alt={photo.title}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pb-2 pt-5 text-left text-[11px] font-semibold text-white">
                    {photo.title}
                  </span>
                </Button>
              ))}
            </CardContent>
          </Card>
        )}

        {isLoading && (
          <Card className="rounded-3xl border-[#EADFD8] bg-[#FFFDF9]/90">
            <CardContent className="flex flex-col items-center py-16 text-center">
              <div className="mb-4 h-9 w-9 animate-spin rounded-full border-2 border-[#e8a49c] border-t-transparent" />
              <p className="text-sm text-[#7e6a65]">Відкриваємо вашу особисту скарбницю...</p>
            </CardContent>
          </Card>
        )}

        {error && (
          <Card className="rounded-3xl border-rose-200 bg-rose-50/80">
            <CardContent className="p-6 text-center text-rose-800">
              <p className="font-semibold">Не вдалося з’єднатися із сервером капсул.</p>
              <p className="mt-1 text-xs text-rose-700">
                Переконайтеся, що backend працює за адресою http://localhost:8001
              </p>
            </CardContent>
          </Card>
        )}

        {!isLoading && !error && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard
                label="Загальний архів"
                value={stats.total}
                icon={<Sparkles aria-hidden="true" size={17} />}
              />
              <StatCard
                label="Запечатано в часі"
                value={stats.locked}
                icon={<LockKeyhole aria-hidden="true" size={17} />}
              />
              <StatCard
                label="Готові до перегляду"
                value={stats.ready + stats.opened}
                icon={<UnlockKeyhole aria-hidden="true" size={17} />}
              />
            </div>

            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="editorial-kicker">Ваші історії</p>
                <h2 className="editorial-heading mt-1 text-3xl text-[#3d2c29]">Капсули часу</h2>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Фільтр капсул">
                {tabs.map((tab) => (
                  <Button
                    key={tab.value}
                    type="button"
                    size="sm"
                    variant={activeTab === tab.value ? 'secondary' : 'outline'}
                    aria-pressed={activeTab === tab.value}
                    onClick={() => setActiveTab(tab.value)}
                    className="rounded-full"
                  >
                    {tab.label} ({tab.count})
                  </Button>
                ))}
              </div>
            </div>

            {filteredCapsules.length === 0 ? (
              <Card className="rounded-3xl border-dashed border-[#EADFD8] bg-[#FFFDF9]/90">
                <CardContent className="flex flex-col items-center px-6 py-14 text-center">
                  <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FBE8E6] text-[#8c5346]">
                    <Sparkles aria-hidden="true" size={26} />
                  </div>
                  <h3 className="editorial-heading text-2xl text-[#3d2c29]">Тут поки немає капсул</h3>
                  <p className="mt-2 max-w-md text-sm leading-6 text-[#7e6a65]">
                    Створіть капсулу часу, додайте важливі думки чи світлини та оберіть день, коли захочете їх
                    відкрити.
                  </p>
                  <Button
                    type="button"
                    onClick={() => setIsCreateOpen(true)}
                    className="timecapsule-primary mt-5 rounded-full px-5"
                  >
                    <Plus aria-hidden="true" size={15} /> Створити капсулу
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid auto-rows-fr gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {filteredCapsules.map((capsule) => (
                  <CapsuleCard
                    key={capsule.id}
                    capsule={capsule}
                    onDelete={() => void handleDelete(capsule)}
                    onEdit={() => navigate(`/edit/${capsule.id}`)}
                    onOpen={() => navigate(`/capsule/${capsule.id}`)}
                    isDeleting={isDeleting}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <Dialog
        open={isCreateOpen}
        onOpenChange={(open) => {
          setIsCreateOpen(open)
          if (!open) resetForm()
        }}
      >
        <DialogContent className="timecapsule-modal max-h-[90vh] max-w-xl overflow-y-auto rounded-3xl border-[#EADFD8] bg-[#FFFDF9] p-6 text-[#3d2c29] sm:p-8">
          <DialogHeader className="space-y-2 text-left">
            <p className="editorial-kicker">Нова капсула часу</p>
            <DialogTitle className="editorial-heading text-3xl text-[#3d2c29]">Запечатати спогад</DialogTitle>
            <DialogDescription className="text-sm leading-6 text-[#7e6a65]">
              Збережіть думки, фотографії та важливі миті до обраного дня.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCapsule} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="capsule-title">Назва капсули *</Label>
              <Input
                id="capsule-title"
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Наприклад, Подорож до Карпат"
                className="timecapsule-field h-11 rounded-xl border-[#EADFD8] bg-white"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="capsule-target">Дата та час розблокування *</Label>
              <Input
                id="capsule-target"
                required
                type="datetime-local"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                min={new Date(Date.now() + 60_000).toISOString().slice(0, 16)}
                className="timecapsule-field h-11 rounded-xl border-[#EADFD8] bg-white"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="capsule-email">Email для сповіщення *</Label>
              <Input
                id="capsule-email"
                required
                type="email"
                value={notifyEmail}
                onChange={(event) => setNotifyEmail(event.target.value)}
                placeholder="you@example.com"
                className="timecapsule-field h-11 rounded-xl border-[#EADFD8] bg-white"
              />
            </div>
            <AiPromptAssistant
              capsuleTitle={title}
              unlockDate={target}
              onAppendText={(snippet) =>
                setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${snippet}` : snippet))
              }
            />
            <div className="space-y-2">
              <Label htmlFor="capsule-text">Лист або текст спогаду</Label>
              <Textarea
                id="capsule-text"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="Що ви хочете передати собі у майбутнє?"
                rows={4}
                className="timecapsule-field resize-y rounded-xl border-[#EADFD8] bg-white"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="capsule-files">Фотографії та документи (до 15 МБ)</Label>
              <Input
                ref={fileInputRef}
                id="capsule-files"
                type="file"
                multiple
                accept="image/*,video/*,.pdf"
                onChange={handleFileChange}
                className="timecapsule-field h-auto cursor-pointer rounded-xl border-dashed border-[#d9b9b1] bg-[#FBE8E6]/40 py-3 file:mr-3 file:rounded-full file:border-0 file:bg-white file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[#8c5346]"
              />
              {files.length > 0 && <p className="text-xs text-[#7e6a65]">{files.length} файл(ів) вибрано</p>}
            </div>

            {formError && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                {formError}
              </p>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsCreateOpen(false)}
                className="rounded-full"
              >
                Скасувати
              </Button>
              <Button type="submit" disabled={isCreating} className="timecapsule-primary rounded-full px-5">
                <LockKeyhole aria-hidden="true" size={14} />
                {isCreating ? 'Запечатування...' : 'Запечатати капсулу'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={selectedPhoto !== null} onOpenChange={(open) => !open && setSelectedPhoto(null)}>
        <DialogContent className="timecapsule-modal max-h-[90vh] max-w-3xl overflow-y-auto rounded-3xl border-[#EADFD8] bg-[#FFFDF9] p-0 text-[#3d2c29]">
          {selectedPhoto && (
            <>
              <div className="flex max-h-[60vh] items-center justify-center overflow-hidden bg-[#FAF7F2]">
                <img
                  src={getMediaUrl(selectedPhoto.url)}
                  alt={selectedPhoto.title}
                  className="max-h-[60vh] max-w-full object-contain"
                />
              </div>
              <div className="p-6 sm:p-8">
                <p className="editorial-kicker">Збережений момент</p>
                <DialogTitle className="editorial-heading mt-1 text-2xl text-[#3d2c29]">
                  {selectedPhoto.title}
                </DialogTitle>
                {selectedPhoto.text && (
                  <DialogDescription className="mt-3 whitespace-pre-wrap text-sm leading-7 text-[#7e6a65]">
                    {selectedPhoto.text}
                  </DialogDescription>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <footer className="mx-auto mt-14 flex max-w-7xl items-center justify-between px-5 text-xs text-[#a4918c] sm:px-8">
        <span>TimeCapsule · Діалог із майбутнім</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleLogout}
          className="rounded-full text-[#806b65]"
        >
          <LogOut aria-hidden="true" size={13} /> Вийти
        </Button>
      </footer>
    </main>
  )
}

function StatCard({ label, value, icon }: { label: string; value: number; icon: ReactNode }) {
  return (
    <Card className="bento-card rounded-3xl border-[#EADFD8] bg-[#FFFDF9]/90 shadow-sm">
      <CardContent className="flex items-center justify-between gap-4 p-5">
        <div>
          <p className="text-xs font-semibold text-[#7e6a65]">{label}</p>
          <p className="editorial-heading mt-1 text-4xl text-[#3d2c29]">{value}</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#FBE8E6] text-[#9b625c]">
          {icon}
        </div>
      </CardContent>
    </Card>
  )
}

function CapsuleCard({
  capsule,
  onDelete,
  onEdit,
  onOpen,
  isDeleting,
}: {
  capsule: Capsule
  onDelete: () => void
  onEdit: () => void
  onOpen: () => void
  isDeleting: boolean
}) {
  const isLocked = capsule.status === 'locked'
  const mediaUrl = !isLocked ? getMediaUrl(capsule.media_files[0]) : ''

  return (
    <Card className="bento-card timecapsule-card overflow-hidden rounded-3xl border-[#EADFD8] bg-[#FFFDF9]/90 shadow-sm">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0 p-5 pb-3">
        <div className="min-w-0">
          <CardTitle className="editorial-heading line-clamp-2 text-xl leading-snug text-[#3d2c29]">
            {capsule.title}
          </CardTitle>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-[#7e6a65]">
            <CalendarDays aria-hidden="true" size={13} className="text-[#c27f76]" />
            {formatDate(capsule.target_datetime)}
          </p>
        </div>
        <CapsuleStatus status={capsule.status} />
      </CardHeader>

      <CardContent className="flex flex-1 flex-col px-5 pb-5 pt-0">
        <div className="mb-4 flex min-h-28 items-center gap-4 rounded-2xl border border-[#EADFD8] bg-gradient-to-br from-[#FAF7F2] to-[#FBE8E6]/60 p-3">
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-[#EADFD8] bg-white">
            {mediaUrl ? (
              <img src={mediaUrl} alt={capsule.title} loading="lazy" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-center justify-center text-[#c18c85]">
                {isLocked ? (
                  <LockKeyhole aria-hidden="true" size={24} />
                ) : (
                  <FileImage aria-hidden="true" size={24} />
                )}
              </div>
            )}
            {capsule.media_files.length > 0 && !isLocked && (
              <Badge
                variant="outline"
                className="absolute bottom-1 right-1 border-white/70 bg-white/90 px-1.5 py-0.5 text-[10px]"
              >
                <FileImage aria-hidden="true" size={10} />
                {capsule.media_files.length}
              </Badge>
            )}
          </div>
          <div className="min-w-0 flex-1">
            {isLocked ? (
              <>
                <p className="text-xs font-medium text-[#7e6a65]">Відкриється</p>
                <p className="editorial-heading mt-1 text-lg leading-snug text-[#3d2c29]">
                  {formatDate(capsule.target_datetime)}
                </p>
                <CountdownBadge target={capsule.target_datetime} />
              </>
            ) : (
              <>
                <p className="text-xs font-medium text-[#7e6a65]">Збережений спогад</p>
                <p className="mt-1 line-clamp-3 text-xs leading-5 text-[#806b65]">
                  {capsule.text || 'Капсула готова до перегляду.'}
                </p>
              </>
            )}
          </div>
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#EADFD8]/70 pt-3">
          {isLocked ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onEdit}
              className="rounded-full border-[#EADFD8] text-[#7e6a65]"
            >
              <UnlockKeyhole aria-hidden="true" size={13} /> Редагувати
            </Button>
          ) : (
            <Button type="button" onClick={onOpen} size="sm" className="timecapsule-primary rounded-full">
              <UnlockKeyhole aria-hidden="true" size={13} /> Відкрити
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDelete}
            disabled={isDeleting}
            aria-label={`Видалити капсулу ${capsule.title}`}
            className="h-8 w-8 rounded-full text-[#a4918c] hover:bg-rose-50 hover:text-rose-700"
          >
            <Trash2 aria-hidden="true" size={14} />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
