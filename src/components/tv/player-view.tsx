'use client'

/**
 * PlayerView — player em tela cheia com painel de INFORMAÇÕES (estilo
 * TiviMate) na parte inferior da tela. Dois modos:
 *
 *  - AO VIVO (P2P Media Loader + hls.js): banner de sintonia, badge P2P,
 *    programa atual com progresso e "A seguir";
 *  - VOD (filmes/séries, mp4 nativo via /api/vod): barra de seek com
 *    tempo, ←/→ procuram ±10s, play/pause — sem P2P (não é HLS).
 *
 * Regras de interação (menu único do app):
 *  - OK/Enter ou clique/toque no MEIO da tela alterna as informações;
 *    o painel auto-oculta após 9s (estilo TiviMate);
 *  - Voltar é tratado pelo tv-app (abre o menu de browse — nunca aqui);
 *  - banner de sintonia nos primeiros 5s de carregamento.
 */

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import {
  Clapperboard,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react'

import { useP2pPlayer } from '@/components/tv/use-p2p-player'
import { formatBytes, formatHour, formatSpeed } from '@/lib/tv-types'

export interface PlayerProgram {
  title: string
  start: string
  end: string
}

export interface PlayerChannelInfo {
  id: string
  num: number
  name: string
  categoryLabel: string
  /** Evento (quando o canal foi aberto pela aba Eventos). */
  event?: { league: string; whenText: string } | null
  streamUrl: string
  logoUrl: string | null
  /** Conteúdo sob demanda (filme/episódio) — player mp4 nativo. */
  vod?: boolean
}

/** Controles imperativos usados pelo tv-app (D-pad) no modo VOD. */
export interface PlayerHandle {
  seekBy(seconds: number): void
  togglePlay(): void
}

const INFO_AUTO_HIDE_MS = 9000
const TUNE_BANNER_MS = 5000

interface PlayerViewProps {
  channel: PlayerChannelInfo
  muted: boolean
  onMuteToggle: () => void
  /** OK/Enter ou clique no meio da tela: alterna o painel de informações. */
  onToggleInfo: () => void
  infoOpen: boolean
  onToggleFullscreen: () => void
  compact: boolean
  nowProgram?: PlayerProgram | null
  nextProgram?: PlayerProgram | null
  /** "Tentar novamente" revalida o stream no servidor (token novo). */
  onRevalidate?: () => void
}

function initialsFor(name: string): string {
  const parts = name
    .replace(/\b(hd|fhd|sd|4k)\b/gi, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  const letters = parts.slice(0, 2).map((p) => p[0] ?? '')
  return (letters.join('') || 'UNI').toUpperCase().slice(0, 3)
}

/** Ticker de progresso do programa ao vivo (atualiza a cada 30s). */
function useProgressTicker(now?: PlayerProgram | null): number {
  const [pct, setPct] = useState(0)
  useEffect(() => {
    if (!now) return
    const tick = () => {
      const s = Date.parse(now.start)
      const e = Date.parse(now.end)
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return
      setPct(Math.min(100, Math.max(0, ((Date.now() - s) / (e - s)) * 100)))
    }
    const initial = window.setTimeout(tick, 0)
    const t = window.setInterval(tick, 30_000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(t)
    }
  }, [now])
  return pct
}

function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '--:--'
  const s = Math.floor(totalSeconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

/* ------------------------------------------------------------------ */
/* Player AO VIVO (P2P + HLS) — comportamento existente                */
/* ------------------------------------------------------------------ */

function LivePlayerView({
  channel,
  muted,
  onMuteToggle,
  onToggleInfo,
  infoOpen,
  onToggleFullscreen,
  compact,
  nowProgram,
  nextProgram,
  onRevalidate,
}: PlayerViewProps) {
  const { videoRef, status, error, stats, retry } = useP2pPlayer(
    channel.streamUrl,
    muted,
    channel.id
  )
  const clickGuardRef = useRef(0)
  const [brokenLogoFor, setBrokenLogoFor] = useState<string | null>(null)
  const logoBroken = brokenLogoFor === channel.id
  const [tuneBanner, setTuneBanner] = useState(false)
  const progressPct = useProgressTicker(nowProgram)

  /* Banner de sintonia: 5s a cada troca de canal (setState via timeout —
   * nunca síncrono no corpo do effect) */
  useEffect(() => {
    const show = window.setTimeout(() => setTuneBanner(true), 0)
    const hide = window.setTimeout(() => setTuneBanner(false), TUNE_BANNER_MS)
    return () => {
      window.clearTimeout(show)
      window.clearTimeout(hide)
    }
  }, [channel.id])

  /* Auto-ocultar as informações (somente quando abertas) */
  useEffect(() => {
    if (!infoOpen) return
    const t = window.setTimeout(() => onToggleInfo(), INFO_AUTO_HIDE_MS)
    return () => window.clearTimeout(t)
  }, [infoOpen, channel.id, onToggleInfo])

  /* Clique/toque no MEIO da tela alterna as informações (duplo clique em
   * menos de 350ms é ignorado para não piscar o painel). */
  const handleSurfaceClick = () => {
    const now = Date.now()
    if (now - clickGuardRef.current < 350) return
    clickGuardRef.current = now
    onToggleInfo()
  }

  const p2pPercent =
    stats.p2p + stats.http > 0 ? Math.round((stats.p2p / (stats.p2p + stats.http)) * 100) : 0

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        data-tv-video
        playsInline
        autoPlay
        className="h-full w-full object-contain"
        onClick={handleSurfaceClick}
      />

      {/* Área de toque central (garante alvo >= 44px em qualquer tela) */}
      <button
        type="button"
        aria-label="Informações da transmissão"
        onClick={handleSurfaceClick}
        className="absolute inset-x-0 top-1/2 z-10 h-24 w-full -translate-y-1/2 cursor-default bg-transparent"
      />

      {/* Banner de sintonia */}
      {tuneBanner && status !== 'playing' && (
        <div className="pointer-events-none absolute left-1/2 top-6 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-black/70 px-4 py-2 text-[12px] text-zinc-200 backdrop-blur">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" aria-hidden="true" />
          Sintonizando {channel.name}…
        </div>
      )}

      {/* Estado de erro */}
      {status === 'error' && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black/80 p-6 text-center">
          <div className="max-w-sm">
            <p className="text-[15px] font-semibold text-zinc-100">
              Não foi possível sintonizar {channel.name}
            </p>
            <p className="mt-2 text-[13px] leading-5 text-zinc-400">
              {error ?? 'A fonte só transmite ao vivo — tente mais tarde ou escolha outra transmissão.'}
            </p>
            <button
              type="button"
              onClick={() => (onRevalidate ? onRevalidate() : retry())}
              className="mt-5 rounded-lg border border-violet-400/40 bg-violet-500/20 px-4 py-2 text-[13px] font-semibold text-violet-100 transition-colors hover:bg-violet-500/30"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      )}

      <InfoPanel
        channel={channel}
        compact={compact}
        infoOpen={infoOpen}
        logoBroken={logoBroken}
        onLogoError={() => setBrokenLogoFor(channel.id)}
        badge="AO VIVO"
        badgeClass="bg-red-600"
        hint="OK/clique no meio: informações · ↑↓ trocar · voltar: menu"
        p2pStats={
          <>
            <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-bold text-violet-300">
              P2P
            </span>
            <span>{p2pPercent}% P2P</span>
            <span>{stats.peers} peers</span>
            <span>↓ {formatSpeed(stats.p2pSpeed + stats.httpSpeed)}</span>
            <span>↑ {formatSpeed(stats.uploadSpeed)}</span>
            <span className="hidden sm:inline">
              ({formatBytes(stats.p2p)} P2P · {formatBytes(stats.http)} HTTP)
            </span>
          </>
        }
        programArea={
          nowProgram ? (
            <div className="mt-3">
              <p className="truncate text-[13.5px] font-semibold text-zinc-100">
                {formatHour(nowProgram.start)} – {formatHour(nowProgram.end)}{' '}
                {nowProgram.title}
              </p>
              <div
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressPct)}
                aria-label="Progresso do programa"
              >
                <div
                  className="h-full rounded-full bg-violet-400 transition-[width] duration-500"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="mt-3 text-[13px] text-zinc-500">Programação não disponível</p>
          )
        }
        nextProgramLine={
          nextProgram ? (
            <p className="mt-2 truncate text-[12.5px] text-zinc-400">
              <span className="font-semibold text-zinc-300">
                {formatHour(nextProgram.start)}
              </span>{' '}
              A seguir: {nextProgram.title}
            </p>
          ) : null
        }
        onMuteToggle={onMuteToggle}
        muted={muted}
        onToggleFullscreen={onToggleFullscreen}
      />

      {/* Controles flutuantes (escondidos quando o painel inferior está
       * aberto — os mesmos botões já existem dentro dele) */}
      {!infoOpen && (
        <div className="absolute bottom-3 right-3 z-20 flex gap-1.5 opacity-70 transition-opacity hover:opacity-100">
          <button
            type="button"
            onClick={onMuteToggle}
            aria-label={muted ? 'Ativar som' : 'Silenciar'}
            className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-zinc-200 backdrop-blur transition-colors hover:bg-black/80"
          >
            {muted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label="Alternar tela cheia"
            className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-zinc-200 backdrop-blur transition-colors hover:bg-black/80"
          >
            <Minimize className="hidden h-4 w-4" aria-hidden="true" />
            <Maximize className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Painel de informações compartilhado (base da tela)                  */
/* ------------------------------------------------------------------ */

function InfoPanel(props: {
  channel: PlayerChannelInfo
  compact: boolean
  infoOpen: boolean
  logoBroken: boolean
  onLogoError: () => void
  badge: string
  badgeClass: string
  hint: string
  p2pStats?: React.ReactNode
  programArea: React.ReactNode
  nextProgramLine?: React.ReactNode
  onMuteToggle: () => void
  muted: boolean
  onToggleFullscreen: () => void
  vodArea?: React.ReactNode
}) {
  const { channel, compact, infoOpen, logoBroken, onLogoError } = props
  if (!infoOpen) return null
  return (
    <div
      className="absolute inset-x-0 bottom-0 z-20 border-t border-white/10 bg-gradient-to-t from-black/85 via-black/60 to-transparent px-5 pt-10 pb-5 backdrop-blur-[2px]"
      role="dialog"
      aria-label={`Informações de ${channel.name}`}
    >
      <div className={`mx-auto flex max-w-3xl items-start gap-4 ${compact ? 'scale-[0.92]' : ''}`}>
        {channel.vod ? (
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-[#262150] text-violet-200">
            <Clapperboard className="h-5 w-5" aria-hidden="true" />
          </span>
        ) : (
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-[#262150] text-lg font-bold text-violet-200">
            {channel.num}
          </span>
        )}
        {channel.logoUrl && !logoBroken ? (
          <img
            src={channel.logoUrl}
            alt=""
            className="h-12 w-12 shrink-0 rounded-md border border-white/10 bg-black/40 object-contain p-1"
            onError={onLogoError}
          />
        ) : (
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-md border border-white/10 bg-[#1b1740] text-[13px] font-extrabold text-violet-300">
            {initialsFor(channel.name)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[17px] font-bold leading-tight text-white">
            <span className="truncate">{channel.name}</span>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${props.badgeClass}`}>
              {props.badge}
            </span>
          </p>
          <p className="mt-0.5 text-[12px] text-zinc-400">{channel.categoryLabel}</p>

          {props.vodArea ?? props.programArea}
          {props.nextProgramLine}

          {props.p2pStats && (
            <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
              {props.p2pStats}
            </p>
          )}

          {/* Controles */}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={props.onMuteToggle}
              aria-label={props.muted ? 'Ativar som' : 'Silenciar'}
              className="grid h-9 w-9 place-items-center rounded-md border border-white/10 bg-white/5 text-zinc-300 transition-colors hover:bg-white/10"
            >
              {props.muted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={props.onToggleFullscreen}
              aria-label="Alternar tela cheia"
              className="grid h-9 w-9 place-items-center rounded-md border border-white/10 bg-white/5 text-zinc-300 transition-colors hover:bg-white/10"
            >
              <Maximize className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="ml-1 text-[10.5px] text-zinc-600">{props.hint}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Player VOD (filmes/séries) — mp4 nativo com seek                    */
/* ------------------------------------------------------------------ */

function VodPlayerView({
  channel,
  muted,
  onMuteToggle,
  onToggleInfo,
  infoOpen,
  onToggleFullscreen,
  compact,
  ref,
}: PlayerViewProps & { ref?: React.ForwardedRef<PlayerHandle> }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [status, setStatus] = useState<'loading' | 'playing' | 'paused' | 'error'>('loading')
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [reloadKey, setReloadKey] = useState(0)
  const clickGuardRef = useRef(0)

  /* Autoplay (via timeout: sem setState síncrono no corpo do effect).
   * O componente é remontado por key a cada conteúdo novo (sem reset manual). */
  useEffect(() => {
    const t = window.setTimeout(() => {
      const v = videoRef.current
      if (!v) return
      v.muted = muted
      void v.play().catch(() => {
        // Autoplay bloqueado (ou erro de rede) — fica pausado aguardando o usuário
        setStatus((s) => (s === 'loading' ? 'paused' : s))
      })
    }, 0)
    return () => window.clearTimeout(t)
  }, [channel.id, reloadKey])

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted
  }, [muted])

  useImperativeHandle(
    ref,
    () => ({
      seekBy: (seconds: number) => {
        const v = videoRef.current
        if (!v || !Number.isFinite(v.duration)) return
        v.currentTime = Math.min(v.duration, Math.max(0, v.currentTime + seconds))
      },
      togglePlay: () => {
        const v = videoRef.current
        if (!v) return
        if (v.paused) void v.play().catch(() => undefined)
        else v.pause()
      },
    }),
    []
  )

  const handleSurfaceClick = () => {
    const now = Date.now()
    if (now - clickGuardRef.current < 350) return
    clickGuardRef.current = now
    onToggleInfo()
  }

  /* Auto-ocultar as informações (somente quando abertas e tocando) */
  useEffect(() => {
    if (!infoOpen || status === 'paused') return
    const t = window.setTimeout(() => onToggleInfo(), INFO_AUTO_HIDE_MS)
    return () => window.clearTimeout(t)
  }, [infoOpen, status, channel.id, onToggleInfo])

  const seekTo = (value: number) => {
    const v = videoRef.current
    if (!v || !Number.isFinite(value)) return
    v.currentTime = value
    setTime(value)
  }

  const durationKnown = duration > 0 && Number.isFinite(duration)
  const seekPct = durationKnown ? Math.min(100, (time / duration) * 100) : 0

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <video
        key={`${channel.id}:${reloadKey}`}
        ref={videoRef}
        data-tv-video
        playsInline
        autoPlay
        preload="metadata"
        src={channel.streamUrl}
        className="h-full w-full object-contain"
        onClick={handleSurfaceClick}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onPlaying={() => setStatus('playing')}
        onPlay={() => setStatus('playing')}
        onPause={() => setStatus((s) => (s === 'error' ? s : 'paused'))}
        onWaiting={() => setStatus((s) => (s === 'playing' ? 'loading' : s))}
        onError={() => setStatus('error')}
      />

      {/* Área de toque central (>= 44px) */}
      <button
        type="button"
        aria-label="Informações do conteúdo"
        onClick={handleSurfaceClick}
        className="absolute inset-x-0 top-1/2 z-10 h-24 w-full -translate-y-1/2 cursor-default bg-transparent"
      />

      {/* Carregando */}
      {status === 'loading' && (
        <div className="pointer-events-none absolute left-1/2 top-6 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-black/70 px-4 py-2 text-[12px] text-zinc-200 backdrop-blur">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" aria-hidden="true" />
          Carregando {channel.name}…
        </div>
      )}

      {/* Pausado — botão central */}
      {status === 'paused' && (
        <button
          type="button"
          onClick={handleSurfaceClick}
          aria-label="Retomar"
          className="absolute inset-0 z-10 grid place-items-center"
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-black/70 text-white backdrop-blur">
            <Play className="ml-0.5 h-7 w-7" aria-hidden="true" />
          </span>
        </button>
      )}

      {/* Erro (ex.: rede/CDN indisponível) */}
      {status === 'error' && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black/80 p-6 text-center">
          <div className="max-w-sm">
            <p className="text-[15px] font-semibold text-zinc-100">
              Não foi possível carregar {channel.name}
            </p>
            <p className="mt-2 text-[13px] leading-5 text-zinc-400">
              O conteúdo não respondeu agora. Verifique a conexão e tente novamente.
            </p>
            <button
              type="button"
              onClick={() => {
                setStatus('loading')
                setReloadKey((k) => k + 1)
              }}
              className="mt-5 rounded-lg border border-violet-400/40 bg-violet-500/20 px-4 py-2 text-[13px] font-semibold text-violet-100 transition-colors hover:bg-violet-500/30"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      )}

      <InfoPanel
        channel={channel}
        compact={compact}
        infoOpen={infoOpen}
        logoBroken={false}
        onLogoError={() => undefined}
        badge="VOD"
        badgeClass="bg-violet-600"
        hint="←→ procurar · OK informações · voltar: menu"
        onMuteToggle={onMuteToggle}
        muted={muted}
        onToggleFullscreen={onToggleFullscreen}
        vodArea={
          <div className="mt-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current
                  if (!v) return
                  if (v.paused) void v.play().catch(() => undefined)
                  else v.pause()
                }}
                aria-label={status === 'playing' ? 'Pausar' : 'Reproduzir'}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-violet-500/25 text-violet-100 transition-colors hover:bg-violet-500/40"
              >
                {status === 'playing' ? (
                  <Pause className="h-4.5 w-4.5" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 h-4.5 w-4.5" aria-hidden="true" />
                )}
              </button>
              <div className="min-w-0 flex-1">
                <input
                  type="range"
                  min={0}
                  max={durationKnown ? duration : 1}
                  step={1}
                  value={Math.min(time, durationKnown ? duration : 1)}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="Posição do vídeo"
                  className="vod-seek w-full"
                  style={{
                    background: `linear-gradient(to right, #a78bfa ${seekPct}%, rgba(255,255,255,0.15) ${seekPct}%)`,
                  }}
                />
                <p className="mt-1 flex justify-between text-[10.5px] tabular-nums text-zinc-500">
                  <span>{formatTime(time)}</span>
                  <span>{durationKnown ? formatTime(duration) : '--:--'}</span>
                </p>
              </div>
            </div>
          </div>
        }
      />

      {/* Controles flutuantes (play/pause + mute + tela cheia) */}
      {!infoOpen && (
        <div className="absolute bottom-3 right-3 z-20 flex gap-1.5 opacity-70 transition-opacity hover:opacity-100">
          <button
            type="button"
            onClick={() => {
              const v = videoRef.current
              if (!v) return
              if (v.paused) void v.play().catch(() => undefined)
              else v.pause()
            }}
            aria-label={status === 'playing' ? 'Pausar' : 'Reproduzir'}
            className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-zinc-200 backdrop-blur transition-colors hover:bg-black/80"
          >
            {status === 'playing' ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onMuteToggle}
            aria-label={muted ? 'Ativar som' : 'Silenciar'}
            className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-zinc-200 backdrop-blur transition-colors hover:bg-black/80"
          >
            {muted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label="Alternar tela cheia"
            className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-zinc-200 backdrop-blur transition-colors hover:bg-black/80"
          >
            <Minimize className="hidden h-4 w-4" aria-hidden="true" />
            <Maximize className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}

export const PlayerView = forwardRef<PlayerHandle, PlayerViewProps>(function PlayerView(
  props,
  ref
) {
  if (props.channel.vod) return <VodPlayerView key={props.channel.id} {...props} ref={ref} />
  return <LivePlayerView {...props} />
})
