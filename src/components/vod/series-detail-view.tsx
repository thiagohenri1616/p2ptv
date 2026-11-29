'use client'

/**
 * SeriesDetailView — página dedicada da série em `/series/<slug>-<hash>`.
 *
 * Cabecalho com botão VOLTAR (→ /series), pôster + informações da série,
 * seletor de TEMPORADAS e lista de EPISÓDIOS. Ao escolher um episódio, o
 * player abre sobre a página (com episódio anterior/próximo e avanço
 * automático ao terminar — o botão voltar do player reabre ESTA página,
 * preservando a temporada/episódio selecionados).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Calendar,
  Clapperboard,
  Clock,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  Star,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { toast, Toaster } from 'sonner'

import { Button } from '@/components/ui/button'
import { VodPlayer } from '@/components/vod/vod-player'
import { LoginView } from '@/components/tv/login-view'
import {
  AppRail,
  MobileSectionNav,
  RAIL_ITEMS,
  type RailItem,
} from '@/components/nav/app-rail'
import { useAppAuth } from '@/components/vod/use-app-auth'
import { parseSeriesSlug, xcSeriesInfoRequest, type AppAuth, type XcSeriesDetail } from '@/lib/xc'

type Zone = 'rail' | 'seasons' | 'episodes'

interface EpisodeRow {
  idx: number // índice no array COMPLETO de episódios (ordem global)
  season: number
  episode: number
  title: string
  image: string | null
  duration: string | null
  url: string
}

export default function SeriesDetailView({ slug }: { slug: string }) {
  const router = useRouter()
  const { auth, stage, onLoggedIn, onExpired } = useAppAuth()
  const seriesHash = useMemo(() => parseSeriesSlug(slug), [slug])

  const [detail, setDetail] = useState<XcSeriesDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  const [seasonIdx, setSeasonIdx] = useState(0)
  const [zone, setZone] = useState<Zone>('episodes')
  const [episodeFocus, setEpisodeFocus] = useState(0)
  const [railIdx, setRailIdx] = useState(2) // "Séries" na trilha
  const [playingIdx, setPlayingIdx] = useState<number | null>(null)
  const [loggedOut, setLoggedOut] = useState(false)

  const listRef = useRef<HTMLDivElement | null>(null)
  const stateRef = useRef({ zone, seasonIdx, episodeFocus, seasons: 0, episodesLen: 0 })

  /* ---------------- carga do detalhe ---------------- */

  const loadDetail = useCallback(
    async (_a: AppAuth, hash: string, _bump?: number) => {
      setLoading(true)
      setError(null)
      try {
        const data = await xcSeriesInfoRequest(hash)
        setDetail(data)
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Falha ao carregar a série.'
        if (msg.includes('Sessão expirada')) {
          onExpired()
          return
        }
        setError(msg)
      } finally {
        setLoading(false)
      }
    },
    [onExpired]
  )

  useEffect(() => {
    if (stage !== 'ready' || !auth || !seriesHash) return
    void loadDetail(auth, seriesHash, reload)
  }, [auth, loadDetail, reload, seriesHash, stage])

  /* ---------------- dados derivados ---------------- */

  const seasons = detail?.seasons ?? []
  const seasonNumber = seasons[Math.min(seasonIdx, Math.max(0, seasons.length - 1))] ?? 1

  const seasonEpisodes: EpisodeRow[] = useMemo(() => {
    if (!detail) return []
    return detail.episodes
      .map((ep, idx) => ({ idx, ...ep }))
      .filter((ep) => ep.season === seasonNumber)
  }, [detail, seasonNumber])


  // Foco não passa do fim da lista (clamp em render)
  const clampedEpisodeFocus = Math.min(episodeFocus, Math.max(0, seasonEpisodes.length - 1))

  // Snapshot para o handler de teclado (sem re-bind do listener)
  useEffect(() => {
    stateRef.current = {
      zone,
      seasonIdx,
      episodeFocus: clampedEpisodeFocus,
      seasons: detail?.seasons.length ?? 0,
      episodesLen: seasonEpisodes.length,
    }
  })

  // Mantém o episódio focado visível
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const rowH = 76
    const top = clampedEpisodeFocus * rowH
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + rowH > el.scrollTop + el.clientHeight) {
      el.scrollTop = top + rowH - el.clientHeight
    }
  }, [clampedEpisodeFocus, zone])

  /* ---------------- reprodução ---------------- */

  const playAt = useCallback(
    (globalIdx: number) => {
      if (!detail) return
      if (globalIdx < 0 || globalIdx >= detail.episodes.length) return
      setPlayingIdx(globalIdx)
    },
    [detail]
  )

  const handleEnded = useCallback(() => {
    if (!detail || playingIdx === null) return
    if (playingIdx + 1 < detail.episodes.length) {
      const next = detail.episodes[playingIdx + 1]
      toast.info(`Próximo episódio`, {
        description: `T${String(next.season).padStart(2, '0')}E${String(next.episode).padStart(2, '0')} · ${next.title}`,
        duration: 4000,
      })
      setPlayingIdx(playingIdx + 1)
    }
  }, [detail, playingIdx])

  const side = useCallback(
    (delta: -1 | 1): { label: string; activate: () => void } | null => {
      if (!detail || playingIdx === null) return null
      const target = playingIdx + delta
      if (target < 0 || target >= detail.episodes.length) return null
      const ep = detail.episodes[target]
      return {
        label: `T${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`,
        activate: () => setPlayingIdx(target),
      }
    },
    [detail, playingIdx]
  )

  /* ---------------- teclado / controle remoto ---------------- */

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current
      if (playingIdx !== null || !detail || s.seasons === 0) return

      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        if (e.key === 'Escape') target.blur()
        return
      }

      const isBack =
        e.key === 'Escape' ||
        e.key === 'Backspace' ||
        e.key === 'BrowserBack' ||
        e.keyCode === 10009 ||
        e.keyCode === 461
      const isOk = e.key === 'Enter' || e.keyCode === 13
      const isUp = e.key === 'ArrowUp' || e.keyCode === 38
      const isDown = e.key === 'ArrowDown' || e.keyCode === 40
      const isLeft = e.key === 'ArrowLeft' || e.keyCode === 37
      const isRight = e.key === 'ArrowRight' || e.keyCode === 39

      if (isBack) {
        e.preventDefault()
        router.push('/series')
        return
      }

      if (s.zone === 'rail') {
        if (isUp) {
          setRailIdx((i) => Math.max(0, i - 1))
          e.preventDefault()
        } else if (isDown) {
          setRailIdx((i) => Math.min(RAIL_ITEMS.length - 1, i + 1))
          e.preventDefault()
        } else if (isRight) {
          setZone('seasons')
          e.preventDefault()
        } else if (isOk) {
          const item: RailItem | undefined = RAIL_ITEMS[railIdx]
          if (item) router.push(item.href)
          e.preventDefault()
        }
        return
      }

      if (s.zone === 'seasons') {
        if (isLeft) {
          // Na 1ª temporada, ← entra no menu de seções (canto esquerdo)
          if (s.seasonIdx === 0) {
            setZone('rail')
            e.preventDefault()
          } else {
            setSeasonIdx((i) => Math.max(0, i - 1))
            e.preventDefault()
          }
        } else if (isRight) {
          setSeasonIdx((i) => Math.min(s.seasons - 1, i + 1))
          e.preventDefault()
        } else if (isUp || isDown) {
          setZone('episodes')
          e.preventDefault()
        } else if (isOk) {
          setZone('episodes')
          e.preventDefault()
        }
        return
      }

      // zone === 'episodes'
      if (isUp) {
        setEpisodeFocus((i) => Math.max(0, i - 1))
        e.preventDefault()
      } else if (isDown) {
        setEpisodeFocus((i) => Math.min(s.episodesLen - 1, i + 1))
        e.preventDefault()
      } else if (isLeft) {
        setZone('seasons')
        e.preventDefault()
      } else if (isOk) {
        const row = seasonEpisodes[Math.min(s.episodeFocus, seasonEpisodes.length - 1)]
        if (row) playAt(row.idx)
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [detail, playAt, playingIdx, railIdx, router, seasonEpisodes])

  /* ---------------- estados de tela ---------------- */

  const handleLogout = useCallback(() => {
    setLoggedOut(true)
    onExpired()
  }, [onExpired])

  if (loggedOut || stage === 'login') {
    return (
      <div className="fixed inset-0">
        <Toaster position="bottom-center" theme="dark" richColors closeButton />
        <LoginView onLoggedIn={(a) => { setLoggedOut(false); onLoggedIn(a) }} />
      </div>
    )
  }

  if (stage === 'boot' || loading) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[#131028] text-zinc-100">
        <Toaster position="bottom-center" theme="dark" richColors closeButton />
        <Loader2 className="h-8 w-8 animate-spin text-violet-400" aria-hidden="true" />
        <p className="text-sm text-zinc-400">Carregando série…</p>
      </div>
    )
  }

  if (!seriesHash) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[#131028] px-6 text-center text-zinc-100">
        <Toaster position="bottom-center" theme="dark" richColors closeButton />
        <p className="text-sm text-red-300">Endereço da série inválido.</p>
        <Button
          variant="outline"
          size="sm"
          className="border-white/20 bg-white/10 text-zinc-100 hover:bg-white/20"
          onClick={() => router.push('/series')}
        >
          Ir para Séries
        </Button>
      </div>
    )
  }

  if (error || !detail) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[#131028] px-6 text-center text-zinc-100">
        <Toaster position="bottom-center" theme="dark" richColors closeButton />
        <p className="max-w-md text-sm text-red-300">{error ?? 'Série não encontrada.'}</p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="border-white/20 bg-white/10 text-zinc-100 hover:bg-white/20"
            onClick={() => setReload((n) => n + 1)}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Tentar novamente
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="border-white/20 bg-white/10 text-zinc-100 hover:bg-white/20"
            onClick={() => router.push('/series')}
          >
            Voltar para Séries
          </Button>
        </div>
      </div>
    )
  }

  const playing = playingIdx !== null ? detail.episodes[playingIdx] : null

  return (
    <div className="fixed inset-0 flex select-none overflow-hidden bg-[#131028] text-zinc-100">
      <Toaster position="bottom-center" theme="dark" richColors closeButton />

      {/* ── Trilha de seções: TV / Filmes / Séries ─────────────────── */}
      <AppRail
        active="series"
        focused={zone === 'rail'}
        focusIdx={railIdx}
        onNavigate={(item) => router.push(item.href)}
        onLogout={handleLogout}
      />

      <div className="flex min-w-0 flex-1 flex-col">
      {/* ── Cabeçalho ── */}
      <header className="flex items-center gap-2 border-b border-white/10 bg-[#181433] px-3 py-2.5 sm:px-4">
        <button
          type="button"
          onClick={() => router.push('/series')}
          aria-label="Voltar para Séries"
          title="Voltar para Séries"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 bg-black/40 text-zinc-200 hover:bg-white/15"
        >
          <ArrowLeft className="h-4.5 w-4.5" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-white">{detail.name}</p>
          <p className="truncate text-[11px] text-zinc-500">
            {seasonEpisodes.length} episódio{seasonEpisodes.length === 1 ? '' : 's'} na
            temporada {seasonNumber}
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          aria-label="Sair da conta"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      {/* Pílulas de seções TV / Filmes / Séries (mobile) */}
      <MobileSectionNav active="series" />

      {/* ── Corpo ── */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        {/* Pôster + informações */}
        <section className="flex shrink-0 gap-4 p-4 sm:p-6 md:h-full md:w-[24rem] md:flex-col md:overflow-y-auto lg:w-[26rem]">
          <div className="relative aspect-[2/3] w-32 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#1b1738] shadow-xl sm:w-40 md:w-full">
            {detail.cover ? (
              <img
                src={detail.cover}
                alt={`Capa de ${detail.name}`}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="grid h-full w-full place-items-center">
                <Clapperboard className="h-10 w-10 text-zinc-700" aria-hidden="true" />
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {detail.rating && (
                <span className="flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">
                  <Star className="h-3 w-3 fill-amber-300" aria-hidden="true" />
                  {detail.rating}
                </span>
              )}
              {detail.releaseDate && (
                <span className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[11px] text-zinc-300">
                  <Calendar className="h-3 w-3" aria-hidden="true" />
                  {detail.releaseDate.slice(0, 4)}
                </span>
              )}
              {detail.genre && (
                <span className="truncate rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[11px] text-zinc-300">
                  {detail.genre.split(',')[0]}
                </span>
              )}
            </div>
            {detail.plot && (
              <p className="mt-2 text-[12px] leading-5 text-zinc-400">
                {detail.plot.length > 420 ? `${detail.plot.slice(0, 420)}…` : detail.plot}
              </p>
            )}
            {detail.cast && (
              <p className="mt-2 line-clamp-2 text-[11px] text-zinc-500">
                <span className="font-semibold text-zinc-400">Elenco:</span> {detail.cast}
              </p>
            )}
            <p className="mt-2 text-[10px] leading-4 text-zinc-600 md:hidden" aria-hidden="true">
              ↑↓ episódios · ← temporadas · Enter assiste
            </p>
          </div>
        </section>

        {/* Temporadas + episódios */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-white/10 md:border-l md:border-t-0">
          {/* Temporadas (chips) */}
          <div
            className="flex flex-wrap gap-1.5 border-b border-white/10 p-3 sm:px-5"
            role="tablist"
            aria-label="Temporadas"
          >
            {seasons.map((num, idx) => {
              const active = idx === seasonIdx
              const focusedSeason = zone === 'seasons' && idx === seasonIdx
              return (
                <button
                  key={num}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setSeasonIdx(idx)
                    setZone('episodes')
                    setEpisodeFocus(0)
                  }}
                  className={`rounded-full border px-3.5 py-1.5 text-[12px] transition-colors ${
                    focusedSeason
                      ? 'border-white bg-white/15 text-white outline outline-2 outline-offset-[-2px] outline-white'
                      : active
                        ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                        : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  Temporada {num}
                </button>
              )
            })}
          </div>

          <div className="flex items-center justify-between px-4 py-1.5 text-[11px] text-zinc-500 sm:px-5">
            <span className="hidden md:inline" aria-hidden="true">
              {zone === 'episodes'
                ? '↑↓ episódios · Enter: assistir · ←: temporadas'
                : zone === 'seasons'
                  ? '←→ temporadas · Enter: episódios · ← (na 1ª): menu'
                  : '↑↓: seções · OK: abrir · →: voltar'}
            </span>
            <span className="md:hidden">Toque em um episódio para assistir</span>
          </div>

          {/* Lista de episódios */}
          <div
            ref={listRef}
            className="min-h-0 flex-1 overflow-y-auto px-3 pb-8 sm:px-5"
            role="listbox"
            aria-label="Episódios"
          >
            {seasonEpisodes.map((ep, i) => {
              const focused = zone === 'episodes' && i === clampedEpisodeFocus
              return (
                <button
                  key={`${ep.season}-${ep.episode}-${ep.idx}`}
                  type="button"
                  role="option"
                  aria-selected={focused}
                  onClick={() => playAt(ep.idx)}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors ${
                    focused
                      ? 'bg-white/15 outline outline-2 outline-offset-[-2px] outline-white'
                      : 'hover:bg-white/5'
                  }`}
                >
                  <span className="w-7 shrink-0 text-center text-[13px] font-bold tabular-nums text-zinc-500">
                    {ep.episode}
                  </span>
                  <span className="relative block aspect-video w-24 shrink-0 overflow-hidden rounded-md border border-white/10 bg-black/40 sm:w-28">
                    {ep.image ? (
                      <img
                        src={ep.image}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="grid h-full w-full place-items-center">
                        <Clapperboard className="h-4 w-4 text-zinc-700" aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[13px] ${
                        focused ? 'font-semibold text-white' : 'text-zinc-200'
                      }`}
                    >
                      {ep.title}
                    </span>
                    <span className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
                      {ep.duration && (
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {ep.duration}
                        </span>
                      )}
                      <span className="flex items-center gap-1 text-violet-400/80">
                        <Play className="h-3 w-3" aria-hidden="true" />
                        MP4
                      </span>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      </div>
      </div>

      {/* ── Player (sobre a página) ── */}
      {playing && (
        <VodPlayer
          key={playingIdx ?? 0}
          title={detail.name}
          subtitle={`T${String(playing.season).padStart(2, '0')}E${String(playing.episode).padStart(2, '0')} · ${playing.title}`}
          src={playing.url}
          onBack={() => setPlayingIdx(null)}
          prev={side(-1)}
          next={side(1)}
          onEnded={handleEnded}
        />
      )}
    </div>
  )
}
