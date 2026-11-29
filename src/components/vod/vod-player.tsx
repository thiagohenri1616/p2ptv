'use client'

/**
 * VodPlayer — player de MP4 para Filmes e Séries.
 *
 * Controles mínimos por design:
 *  - Filmes: SOMENTE botão play/pause + barra de progresso.
 *  - Episódios: os mesmos + botões de episódio anterior/próximo e
 *    avanço automático quando o episódio termina (`onEnded`).
 *  - Ícone de VOLTAR no canto superior esquerdo, SEMPRE visível, que devolve
 *    ao menu da página de origem (`onBack`).
 *
 * Controle remoto / teclado:
 *  - OK/Enter: mostra os controles (se ocultos) e percorre/aciona o controle
 *    em foco; com a barra de progresso em foco, ←/→ buscam ±10s.
 *  - Voltar (Esc/Backspace/BrowserBack/10009/461): `onBack`.
 *  - Play/Pause pela tecla de mídia.
 *
 * O vídeo é arquivo MP4 servido pelo proxy seguro (`/api/stream/<token>`),
 * que repassa Range e segue redirects da origem.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
} from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

type FocusId = 'prev' | 'play' | 'next' | 'seek'

interface SideEpisode {
  label: string
  activate: () => void
}

interface VodPlayerProps {
  title: string
  /** Ex.: "T01 E02 · Título do episódio" ou a categoria do filme. */
  subtitle?: string
  /** URL mascarada (`/api/stream/<token>`). */
  src: string
  /** Volta ao menu da página de origem (lista de filmes, série, canais…). */
  onBack: () => void
  prev?: SideEpisode | null
  next?: SideEpisode | null
  /** Fim da reprodução (avanço automático de episódio fica no pai). */
  onEnded?: () => void
}

const HIDE_CONTROLS_MS = 3500
const SEEK_STEP_S = 10

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}

export function VodPlayer({
  title,
  subtitle,
  src,
  onBack,
  prev,
  next,
  onEnded,
}: VodPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const draggingRef = useRef(false)
  const onEndedRef = useRef(onEnded)
  useEffect(() => {
    onEndedRef.current = onEnded
  })

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [focusId, setFocusId] = useState<FocusId>('play')

  /** Nova tentativa: recarrega o vídeo do zero (handler → setState livre). */
  const retry = useCallback(() => {
    const video = videoRef.current
    if (video) {
      video.load()
      void video.play().catch(() => undefined)
    }
    setStatus('loading')
    setErrorMsg(null)
  }, [])

  /* ---------------- foco dos controles (D-pad) ---------------- */

  const focusOrder = useRef<Array<FocusId>>([
    ...(prev ? (['prev'] as FocusId[]) : []),
    'play',
    ...(next ? (['next'] as FocusId[]) : []),
    'seek',
  ])

  const moveFocus = useCallback((delta: number) => {
    setFocusId((cur) => {
      const order = focusOrder.current
      const idx = order.indexOf(cur)
      const nextIdx = (idx + delta + order.length) % order.length
      return order[nextIdx] ?? 'play'
    })
  }, [])

  const showControls = useCallback((focus: FocusId | null) => {
    if (focus) setFocusId(focus)
    setControlsVisible(true)
  }, [])

  const armHideTimer = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => {
      const video = videoRef.current
      // Só esconde automaticamente durante a reprodução (pausado = visível)
      if (video && !video.paused && !draggingRef.current) setControlsVisible(false)
    }, HIDE_CONTROLS_MS)
  }, [])

  /* ---------------- seek / barra de progresso ---------------- */

  const seekTo = useCallback((seconds: number) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return
    video.currentTime = Math.min(Math.max(seconds, 0), video.duration - 0.25)
    setCurrent(video.currentTime)
  }, [])

  const seekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current
      if (!video) return
      seekTo(video.currentTime + delta)
      showControls(null)
      armHideTimer()
    },
    [seekTo, showControls, armHideTimer]
  )

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused || video.ended) {
      void video.play().catch(() => undefined)
    } else {
      video.pause()
    }
    showControls(null)
    armHideTimer()
  }, [showControls, armHideTimer])

  const activate = useCallback(
    (id: FocusId) => {
      if (id === 'play') togglePlay()
      else if (id === 'prev') prev?.activate()
      else if (id === 'next') next?.activate()
      else if (id === 'seek') togglePlay()
    },
    [togglePlay, prev, next]
  )

  // Seek pela barra com ponteiro (clique/arraste/toque)
  const seekFromPointer = useCallback(
    (clientX: number, commit: boolean) => {
      const bar = barRef.current
      const video = videoRef.current
      if (!bar || !video || !Number.isFinite(video.duration) || video.duration <= 0) return
      const rect = bar.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      if (commit) seekTo(ratio * video.duration)
      else setCurrent(ratio * video.duration)
    },
    [seekTo]
  )

  /* ---------------- eventos do vídeo ---------------- */

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onTime = () => {
      if (!draggingRef.current) setCurrent(video.currentTime)
      const b = video.buffered
      if (b.length > 0) setBuffered(b.end(b.length - 1))
    }
    const onMeta = () => setDuration(Number.isFinite(video.duration) ? video.duration : 0)
    const onPlay = () => {
      setPlaying(true)
      armHideTimer()
    }
    const onPause = () => {
      setPlaying(false)
      setControlsVisible(true)
    }
    const onCanPlay = () => setStatus((s) => (s === 'error' ? s : 'ready'))
    const onErr = () => {
      setStatus('error')
      setErrorMsg('Não foi possível carregar este vídeo. Ele pode estar indisponível.')
    }
    const onEnd = () => {
      setPlaying(false)
      setControlsVisible(true)
      onEndedRef.current?.()
    }
    video.addEventListener('timeupdate', onTime)
    video.addEventListener('progress', onTime)
    video.addEventListener('loadedmetadata', onMeta)
    video.addEventListener('durationchange', onMeta)
    video.addEventListener('play', onPlay)
    video.addEventListener('playing', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('canplay', onCanPlay)
    video.addEventListener('error', onErr)
    video.addEventListener('ended', onEnd)
    return () => {
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('progress', onTime)
      video.removeEventListener('loadedmetadata', onMeta)
      video.removeEventListener('durationchange', onMeta)
      video.removeEventListener('play', onPlay)
      video.removeEventListener('playing', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('canplay', onCanPlay)
      video.removeEventListener('error', onErr)
      video.removeEventListener('ended', onEnd)
    }
  }, [armHideTimer])

  /* ---------------- teclado / controle remoto ---------------- */

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return

      const isBack =
        e.key === 'Escape' ||
        e.key === 'Backspace' ||
        e.key === 'BrowserBack' ||
        e.keyCode === 10009 || // Samsung
        e.keyCode === 461 // LG
      const isOk = e.key === 'Enter' || e.keyCode === 13
      const isUp = e.key === 'ArrowUp' || e.keyCode === 38
      const isDown = e.key === 'ArrowDown' || e.keyCode === 40
      const isLeft = e.key === 'ArrowLeft' || e.keyCode === 37
      const isRight = e.key === 'ArrowRight' || e.keyCode === 39

      if (isBack) {
        e.preventDefault()
        onBack()
        return
      }

      if (isOk) {
        e.preventDefault()
        if (!controlsVisible) {
          showControls('play')
          armHideTimer()
          return
        }
        activate(focusId)
        armHideTimer()
        return
      }

      if (isLeft || isRight || isUp || isDown) {
        e.preventDefault()
        if (!controlsVisible) {
          showControls('play')
          armHideTimer()
          return
        }
        if (focusId === 'seek' && (isLeft || isRight)) {
          seekBy(isLeft ? -SEEK_STEP_S : SEEK_STEP_S)
          return
        }
        moveFocus(isLeft || isUp ? -1 : 1)
        armHideTimer()
        return
      }

      if (e.key === ' ' || e.keyCode === 10252 || e.key === 'MediaPlayPause') {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activate,
    armHideTimer,
    controlsVisible,
    focusId,
    moveFocus,
    onBack,
    seekBy,
    showControls,
    togglePlay,
  ])

  // Oculta o cursor junto com os controles (desktop)
  const containerCursor = !controlsVisible && playing ? 'cursor-none' : ''

  const durationPct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0
  const bufferedPct = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0

  const controlBtn =
    'h-11 w-11 rounded-full border border-white/15 bg-black/55 text-zinc-100 backdrop-blur hover:bg-white/20'

  return (
    <div
      className={`fixed inset-0 z-50 select-none bg-black ${containerCursor}`}
      onPointerMove={() => {
        if (!controlsVisible) setControlsVisible(true)
        armHideTimer()
      }}
    >
      <video
        ref={videoRef}
        src={src}
        className="h-full w-full object-contain"
        playsInline
        autoPlay
        preload="auto"
        data-vod-video="1"
        onClick={() => {
          setControlsVisible((v) => !v)
          armHideTimer()
        }}
      />

      {/* ── Botão VOLTAR (sempre visível, canto superior esquerdo) ── */}
      <div className="absolute left-3 top-3 z-30" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 rounded-full border border-white/15 bg-black/60 text-zinc-100 opacity-70 backdrop-blur transition-opacity hover:bg-white/15 hover:opacity-100"
          onClick={onBack}
          aria-label="Voltar para o menu"
          title="Voltar para o menu"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      {/* Título discreto no topo (não é controle — só contexto) */}
      <div
        className={`pointer-events-none absolute inset-x-14 top-4 z-20 text-center transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <p className="truncate text-sm font-semibold text-zinc-200">{title}</p>
        {subtitle && <p className="truncate text-[11px] text-zinc-400">{subtitle}</p>}
      </div>

      {/* ── Controles mínimos (rodapé) ── */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-4 pt-10 transition-all duration-300 sm:px-6 ${
          controlsVisible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-3 opacity-0'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Barra de progresso */}
        <div className="flex items-center gap-3">
          <div
            ref={barRef}
            role="slider"
            aria-label="Progresso do vídeo"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(current)}
            aria-valuetext={`${formatTime(current)} de ${formatTime(duration)}`}
            tabIndex={-1}
            data-focused={focusId === 'seek'}
            onPointerDown={(e) => {
              draggingRef.current = true
              e.currentTarget.setPointerCapture(e.pointerId)
              seekFromPointer(e.clientX, false)
              showControls(null)
              armHideTimer()
            }}
            onPointerMove={(e) => {
              if (draggingRef.current) seekFromPointer(e.clientX, false)
            }}
            onPointerUp={(e) => {
              if (!draggingRef.current) return
              draggingRef.current = false
              seekFromPointer(e.clientX, true)
              armHideTimer()
            }}
            className="group relative h-4 flex-1 cursor-pointer py-[6px]"
          >
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/20">
              <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${bufferedPct}%` }} />
              <div className="absolute inset-y-0 left-0 bg-violet-500" style={{ width: `${durationPct}%` }} />
            </div>
            <div
              className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-transform ${
                focusId === 'seek' ? 'scale-125 ring-2 ring-violet-300' : 'group-hover:scale-110'
              }`}
              style={{ left: `${durationPct}%` }}
            />
          </div>
          <span className="shrink-0 text-[11px] tabular-nums text-zinc-300 sm:text-xs">
            {formatTime(current)} <span className="text-zinc-500">/ {formatTime(duration)}</span>
          </span>
        </div>

        {/* Botões: [episódio anterior] play/pause [próximo episódio] */}
        <div className="mt-2 flex items-center justify-center gap-3">
          {prev && (
            <Button
              variant="ghost"
              size="icon"
              className={`${controlBtn} data-[focused=true]:ring-2 data-[focused=true]:ring-white`}
              data-focused={focusId === 'prev'}
              onClick={() => {
                prev.activate()
              }}
              aria-label={`Episódio anterior: ${prev.label}`}
              title={`Anterior — ${prev.label}`}
            >
              <SkipBack className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-14 w-14 rounded-full border border-white/20 bg-white/15 text-white backdrop-blur hover:bg-white/25 data-[focused=true]:ring-2 data-[focused=true]:ring-white"
            data-focused={focusId === 'play'}
            onClick={togglePlay}
            aria-label={playing ? 'Pausar' : 'Reproduzir'}
          >
            {playing ? (
              <Pause className="h-6 w-6" aria-hidden="true" />
            ) : (
              <Play className="h-6 w-6 translate-x-[1px]" aria-hidden="true" />
            )}
          </Button>
          {next && (
            <Button
              variant="ghost"
              size="icon"
              className={`${controlBtn} data-[focused=true]:ring-2 data-[focused=true]:ring-white`}
              data-focused={focusId === 'next'}
              onClick={() => {
                next.activate()
              }}
              aria-label={`Próximo episódio: ${next.label}`}
              title={`Próximo — ${next.label}`}
            >
              <SkipForward className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Loading inicial / buffering */}
      {status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/50">
          <Loader2 className="h-10 w-10 animate-spin text-zinc-300" aria-hidden="true" />
          <p className="text-sm text-zinc-300">Carregando vídeo…</p>
        </div>
      )}

      {/* Erro */}
      {status === 'error' && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
          <p className="max-w-md text-sm font-medium text-red-300">{errorMsg}</p>
          <Button
            variant="outline"
            size="sm"
            className="border-white/20 bg-white/10 text-zinc-100 hover:bg-white/20"
            onClick={retry}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Tentar novamente
          </Button>
          <button
            type="button"
            className="text-xs text-zinc-400 underline-offset-2 hover:underline"
            onClick={onBack}
          >
            Voltar
          </button>
        </div>
      )}

      {/* Dica inicial (uma vez) */}
      <HintOnce hasEpisodes={Boolean(prev || next)} />
    </div>
  )
}

/** Dica de uso do controle remoto — aparece 1x por sessão. */
let hintShown = false
function HintOnce({ hasEpisodes }: { hasEpisodes: boolean }) {
  useEffect(() => {
    if (hintShown) return
    hintShown = true
    toast.info('Controles do player', {
      description: hasEpisodes
        ? 'OK mostra os controles; ←→ percorrem; na barra, ←→ avança/retorna 10s. Botões pulam episódios e, ao terminar, o próximo começa sozinho.'
        : 'OK mostra os controles; ←→ percorrem; na barra de progresso, ←→ avança/retorna 10s.',
      duration: 6000,
    })
  }, [hasEpisodes])
  return null
}
