'use client'

/**
 * TvApp — cliente híbrido: TV ao vivo (P2P, fontes M3U alexdev) + Filmes e
 * Séries sob demanda (mp4 via XC, /api/vod/*).
 *
 * Fluxo: tela de login (e-mail ou número + senha) → rail de seções à
 * esquerda (TV · Filmes · Séries) → conteúdo:
 *  - TV: menu único de browse (Guia em grade EPG ou Lista de canais, com
 *    categorias à esquerda) → player ao vivo;
 *  - Filmes/Séries: página estilo Prime Video (categorias + pôsteres lado a
 *    lado); Séries abre a página de temporadas/episódios → player VOD.
 *
 * Navegação (TV): degraus categorias → lista → grade; ← da sidebar foca a
 * rail de ícones. Em Filmes/Séries as views gerenciam as próprias setas e o
 * Voltar retorna para a TV. Durante a reprodução, OK/Enter ou clique/toque
 * no meio da tela abre/fecha as INFORMAÇÕES (painel inferior; VOD tem seek).
 *
 * Híbrido: controle remoto de TV (D-pad, OK, Voltar, dígitos, mídia),
 * teclado, mouse e touch. URLs reais nunca chegam ao cliente — streams
 * saem como `/api/stream/<token>` (ao vivo) e `/api/vod/<token>` (VOD).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast, Toaster } from 'sonner'

import { AdminPanel } from '@/components/tv/admin-panel'
import {
  ChannelsView,
  EVENTS_CATEGORY_ID,
  type ChannelsZone,
} from '@/components/tv/channels-view'
import { GuideView, type BrowseMode } from '@/components/tv/guide-view'
import { IconRail, RAIL_ITEMS, type AppMode } from '@/components/tv/icon-rail'
import { LoginView } from '@/components/tv/login-view'
import { MoviesView } from '@/components/tv/movies-view'
import {
  PlayerView,
  type PlayerChannelInfo,
  type PlayerHandle,
  type PlayerProgram,
} from '@/components/tv/player-view'
import { SeriesView } from '@/components/tv/series-view'
import type { VodSelection, VodViewHandle } from '@/components/tv/vod-shared'
import type {
  EpgResponse,
  TvCatalog,
  TvChannel,
  TvEvent,
  TvUser,
} from '@/lib/tv-types'
import type { VodMovie } from '@/lib/vod-types'
import { normalizeText } from '@/lib/tv-types'
import {
  currentBlockIndex,
  guideBlocks,
  guideWindow,
} from '@/lib/guide'

type Stage = 'boot' | 'login' | 'loading-data' | 'ready'
type View = 'browse' | 'player'

const ZAP_DEBOUNCE_MS = 220
const DIGIT_COMMIT_MS = 1200

interface PlayingInfo {
  channel: TvChannel
  event: TvEvent | null
  streamUrl: string
  /** Conteúdo sob demanda (filme/episódio) — player mp4 nativo. */
  vod?: boolean
  /** Rótulo da seção VOD para o painel do player. */
  vodCategoryLabel?: string
}

export default function TvApp() {
  /* ---------------- sessão / dados ---------------- */
  const [stage, setStage] = useState<Stage>('boot')
  const [user, setUser] = useState<TvUser | null>(null)
  const [catalog, setCatalog] = useState<TvCatalog | null>(null)
  const [epg, setEpg] = useState<EpgResponse | null>(null)

  /* ---------------- navegação ---------------- */
  const [view, setView] = useState<View>('browse')
  const [browseMode, setBrowseMode] = useState<BrowseMode>('guide')
  const [infoOpen, setInfoOpen] = useState(false)
  const [playing, setPlaying] = useState<PlayingInfo | null>(null)
  const [resolving, setResolving] = useState(false)
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const [zone, setZone] = useState<ChannelsZone>('channels')
  const [categoryIdx, setCategoryIdx] = useState(1) // 0=Eventos, 1=Todos
  const [channelIdx, setChannelIdx] = useState(0)
  const [programIdx, setProgramIdx] = useState(0) // bloco em foco na Guia
  const [adminOpen, setAdminOpen] = useState(false)

  /* ---------------- rail de seções (TV / Filmes / Séries) ---------------- */
  const [mode, setMode] = useState<AppMode>('tv')
  const [railFocus, setRailFocus] = useState(false)
  const [railIdx, setRailIdx] = useState(0)

  /* ---------------- vários ---------------- */
  const [muted, setMuted] = useState(false)
  const [compact, setCompact] = useState(false)
  const [digits, setDigits] = useState('')

  const rootRef = useRef<HTMLDivElement | null>(null)
  const hintShownRef = useRef(false)
  const digitTimerRef = useRef<number | null>(null)
  const pendingPlayRef = useRef<TvChannel | null>(null)
  const digitsRef = useRef('')
  const zapTimerRef = useRef<number | null>(null)
  const streamUrlsRef = useRef<Record<string, string>>({})
  const playingRef = useRef<PlayingInfo | null>(null)
  const moviesRef = useRef<VodViewHandle | null>(null)
  const seriesRef = useRef<VodViewHandle | null>(null)
  const playerRef = useRef<PlayerHandle | null>(null)
  useEffect(() => {
    playingRef.current = playing
  }, [playing])

  /* ================= carregamento de dados ================= */

  const loadCatalog = useCallback(async (opts?: { silent?: boolean }): Promise<TvCatalog | null> => {
    const res = await fetch('/api/channels', { cache: 'no-store' })
    if (res.status === 401) throw new Error('unauthorized')
    const json = (await res.json()) as TvCatalog & { error?: string }
    if (!res.ok) {
      if (!opts?.silent) toast.error(json.error ?? 'Falha ao carregar transmissões da fonte.')
      return null
    }
    setCatalog(json)
    if (!json.source.ok) {
      if (!opts?.silent)
        toast.error(json.source.error ?? 'Fonte das transmissões indisponível no momento.')
    } else if (json.source.outageSince && !opts?.silent) {
      toast.warning('A fonte das transmissões está fora do ar agora', {
        description:
          'Todas as transmissões estão indisponíveis no provedor. A reconexão é automática — quando a fonte voltar, tudo volta ao normal.',
        duration: 8000,
      })
    }
    return json
  }, [])

  // EPG carrega em paralelo SEM bloquear a lista (pode demorar: proxy)
  const loadEpg = useCallback(async (opts?: { silent?: boolean }) => {
    try {
      const res = await fetch('/api/epg', { cache: 'no-store' })
      if (!res.ok) return
      const json = (await res.json()) as EpgResponse
      setEpg(json)
      if (!opts?.silent && json.source.ok) {
        const n = Object.keys(json.epg).length
        if (n > 0) {
          toast.success(`Guia de programação carregada (${n} transmissões)`, {
            duration: 3500,
          })
        }
      }
    } catch {
      // EPG é opcional — a lista funciona sem ele
    }
  }, [])

  const loadAll = useCallback(async () => {
    setStage('loading-data')
    try {
      await loadCatalog()
      setStage('ready')
      void loadEpg()
    } catch (err) {
      if (err instanceof Error && err.message === 'unauthorized') {
        setUser(null)
        setStage('login')
        return
      }
      toast.error('Falha ao carregar os dados. Tente novamente.')
      setStage('login')
    }
  }, [loadCatalog, loadEpg])

  /* Agenda sempre atualizada: recarrega catálogo (5min) e EPG (10min) em
   * segundo plano enquanto o usuário navega — nunca durante o playback e
   * sem toasts repetitivos (silent). */
  useEffect(() => {
    if (stage !== 'ready') return
    const catalogTimer = window.setInterval(() => {
      if (view === 'browse' && !playing) void loadCatalog({ silent: true })
    }, 5 * 60_000)
    const epgTimer = window.setInterval(() => {
      if (view === 'browse' && !playing) void loadEpg({ silent: true })
    }, 10 * 60_000)
    return () => {
      window.clearInterval(catalogTimer)
      window.clearInterval(epgTimer)
    }
  }, [stage, view, playing, loadCatalog, loadEpg])

  useEffect(() => {
    // Boot adiado (microtask via timeout): evita setState síncrono no corpo
    // do effect e mantém 1º render igual no SSR e no cliente (hidratação)
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' })
        const json = (await res.json()) as { user: TvUser | null }
        if (json.user) {
          setUser(json.user)
          await loadAll()
        } else {
          setStage('login')
        }
      } catch {
        setStage('login')
      }
    }, 0)
    return () => window.clearTimeout(t)
  }, [loadAll])

  const handleLoggedIn = useCallback(
    (u: TvUser) => {
      setUser(u)
      void loadAll()
    },
    [loadAll]
  )

  const handleLogout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // sessão já encerrada
    }
    setUser(null)
    setCatalog(null)
    setEpg(null)
    setPlaying(null)
    streamUrlsRef.current = {}
    setView('browse')
    setInfoOpen(false)
    setAdminOpen(false)
    setStage('login')
  }, [])

  /* ================= dados derivados ================= */

  const categories = useMemo(() => catalog?.categories ?? [], [catalog])
  const allChannels = useMemo(() => catalog?.channels ?? [], [catalog])
  const allEvents = useMemo(() => catalog?.events ?? [], [catalog])
  const eventsCount = allEvents.length

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of allChannels) {
      for (const cid of c.categoryIds) {
        counts.set(cid, (counts.get(cid) ?? 0) + 1)
      }
    }
    return counts
  }, [allChannels])

  const filteredChannels = useMemo(() => {
    const q = normalizeText(query)
    const list = allChannels.filter(
      (c) =>
        (category === 'all' || category === EVENTS_CATEGORY_ID || c.categoryIds.includes(category)) &&
        (!q || normalizeText(c.name).includes(q))
    )
    // Regra permanente: canais COM EPG sempre acima dos sem EPG.
    // sort é estável → dentro de cada grupo a numeração original se mantém.
    const epgMap = epg?.epg
    if (!epgMap) return list
    const hasEpg = (c: TvChannel) => {
      const ps = epgMap[c.id]
      return Array.isArray(ps) && ps.length > 0
    }
    return [...list].sort((a, b) => Number(hasEpg(b)) - Number(hasEpg(a)))
  }, [allChannels, category, query, epg])

  const filteredEvents = useMemo(() => {
    if (category !== EVENTS_CATEGORY_ID) return []
    const q = normalizeText(query)
    if (!q) return allEvents
    return allEvents.filter((e) =>
      normalizeText(`${e.league} ${e.home?.name ?? ''} ${e.away?.name ?? ''} ${e.channelName}`).includes(q)
    )
  }, [allEvents, category, query])

  // Lista da sidebar: 0=Todas, demais categorias (a agenda esportiva vem do
  // servidor como categoria "ao-vivo"; a rail "Eventos" foi removida).
  const sidebarCategories = useMemo(
    () => [{ id: 'all', name: 'Todas as transmissões' }, ...categories],
    [categories]
  )

  // Snapshot sempre atualizado para o handler de teclado (sem re-bind)
  const stateRef = useRef({
    stage,
    view,
    browseMode,
    zone,
    categoryIdx,
    channelIdx,
    programIdx,
    sidebarCategories,
    category,
    filteredChannels,
    filteredEvents,
    allChannels,
    epgMap: epg?.epg ?? {},
    playingId: playing?.channel.id ?? null,
    mode,
    railFocus,
    railIdx,
    playingVod: playing?.vod === true,
  })
  useEffect(() => {
    stateRef.current = {
      stage,
      view,
      browseMode,
      zone,
      categoryIdx,
      channelIdx,
      programIdx,
      sidebarCategories,
      category,
      filteredChannels,
      filteredEvents,
      allChannels,
      epgMap: epg?.epg ?? {},
      playingId: playing?.channel.id ?? null,
      mode,
      railFocus,
      railIdx,
      playingVod: playing?.vod === true,
    }
  })

  /* ================= ações ================= */

  const playChannelInternal = useCallback(
    async (channel: TvChannel, event: TvEvent | null) => {
      if (resolving) return
      setResolving(true)
      try {
        let url = streamUrlsRef.current[channel.id] ?? null
        if (!url) {
          const res = await fetch(`/api/stream-url?channel=${encodeURIComponent(channel.id)}`)
          if (res.status === 401) throw new Error('unauthorized')
          const json = (await res.json()) as {
            live: boolean
            url: string | null
            error?: string
          }
          if (!res.ok) throw new Error(json.error ?? 'Falha ao abrir a transmissão.')
          if (!json.live || !json.url) {
            toast.error(json.error ??
              `${channel.name} está fora do ar agora. A fonte só transmite ao vivo — tente mais tarde ou escolha outra transmissão.`
            )
            setResolving(false)
            return
          }
          url = json.url
          streamUrlsRef.current[channel.id] = url
        }

        setPlaying({ channel, event, streamUrl: url })
        setView('player')
        setInfoOpen(false)
        if (!hintShownRef.current) {
          hintShownRef.current = true
          toast.info('Informações da transmissão', {
            description:
              'Pressione OK no controle ou clique/toque no meio da tela para ver as informações da transmissão. O botão Voltar abre o menu de transmissões.',
            duration: 5000,
          })
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'unauthorized') {
          setUser(null)
          setStage('login')
          return
        }
        toast.error(err instanceof Error ? err.message : 'Falha ao abrir a transmissão.')
      } finally {
        setResolving(false)
      }
    },
    [resolving]
  )

  const playChannel = useCallback(
    (channel: TvChannel) => void playChannelInternal(channel, null),
    [playChannelInternal]
  )

  const playEvent = useCallback(
    (event: TvEvent) => {
      const channel = stateRef.current.allChannels.find((c) => c.id === event.channelId)
      if (!channel) {
        toast.error('Transmissão do evento não encontrada.')
        return
      }
      void playChannelInternal(channel, event)
    },
    [playChannelInternal]
  )

  const handleCategoryChange = useCallback((id: string) => {
    setCategory(id)
    setChannelIdx(0)
    setProgramIdx(0)
    // Eventos não têm grade: se o foco estava na coluna de canais da Guia,
    // volta para a zona da lista (degrau intermediário não existe lá)
    if (id === EVENTS_CATEGORY_ID) {
      setZone((z) => (z === 'channel-cells' ? 'channels' : z))
    }
  }, [])

  /** Reabre o canal atual revalidando o stream no servidor (token novo). */
  const revalidateCurrent = useCallback(() => {
    const current = playingRef.current
    if (!current) return
    delete streamUrlsRef.current[current.channel.id]
    void playChannelInternal(current.channel, current.event)
  }, [playChannelInternal])

  /* ================= rail de seções + VOD ================= */

  /** Ativa uma seção da rail (TV, Filmes ou Séries). */
  const applyMode = useCallback((next: AppMode) => {
    setMode(next)
    setRailFocus(false)
    setRailIdx(RAIL_ITEMS.findIndex((r) => r.id === next))
  }, [])

  /** ← na primeira coluna entrega o foco para a rail de ícones. */
  const focusRail = useCallback(() => {
    setRailFocus(true)
    setRailIdx(Math.max(0, RAIL_ITEMS.findIndex((r) => r.id === stateRef.current.mode)))
  }, [])

  /** Reproduz filme ou episódio VOD (URL resolvida no servidor, mascarada). */
  const playVod = useCallback(
    async (sel: VodSelection) => {
      if (resolving) return
      setResolving(true)
      try {
        const params = new URLSearchParams({ type: sel.type, id: sel.id })
        if (sel.ext) params.set('ext', sel.ext)
        const res = await fetch(`/api/vod/play?${params.toString()}`, { cache: 'no-store' })
        if (res.status === 401) throw new Error('unauthorized')
        const json = (await res.json()) as { url?: string; error?: string }
        if (!res.ok || !json.url) throw new Error(json.error ?? 'Falha ao abrir o conteúdo.')
        setPlaying({
          channel: {
            id: sel.type === 'movie' ? `vod-movie-${sel.id}` : `vod-ep-${sel.id}`,
            num: 0,
            name: sel.name,
            categoryIds: [],
            logo: sel.poster,
          },
          event: null,
          streamUrl: json.url,
          vod: true,
          vodCategoryLabel: sel.categoryLabel,
        })
        setView('player')
        setInfoOpen(false)
      } catch (err) {
        if (err instanceof Error && err.message === 'unauthorized') {
          setUser(null)
          setStage('login')
          return
        }
        toast.error(err instanceof Error ? err.message : 'Falha ao abrir o conteúdo.')
      } finally {
        setResolving(false)
      }
    },
    [resolving]
  )

  const playMovie = useCallback(
    (movie: VodMovie) => {
      void playVod({
        type: 'movie',
        id: movie.id,
        name: movie.name,
        categoryLabel: 'Filmes',
        poster: movie.poster,
      })
    },
    [playVod]
  )

  /* Aquece os catálogos VOD no servidor em segundo plano (1ª abertura rápida) */
  useEffect(() => {
    if (stage !== 'ready') return
    const t = window.setTimeout(() => {
      void fetch('/api/vod/warm', { cache: 'no-store' }).catch(() => undefined)
    }, 1500)
    return () => window.clearTimeout(t)
  }, [stage])

  const moveCategoryFocus = useCallback((delta: number) => {
    const s = stateRef.current
    const len = s.sidebarCategories.length
    const next = Math.min(len - 1, Math.max(0, s.categoryIdx + delta))
    setCategoryIdx(next)
    // Aplica o filtro imediatamente (estilo TiviMate)
    const id = s.sidebarCategories[next]?.id ?? 'all'
    setCategory(id)
    setChannelIdx(0)
    setProgramIdx(0)
  }, [])

  /** Programa em foco da Guia: índice do programa em exibição na nova linha. */
  const focusRowProgram = useCallback((channel: TvChannel | undefined) => {
    if (!channel) return
    const blocks = guideBlocks(
      channel.id,
      stateRef.current.epgMap,
      guideWindow(),
      Date.now()
    )
    setProgramIdx(currentBlockIndex(blocks, Date.now()))
  }, [])

  const moveChannelFocus = useCallback(
    (delta: number) => {
      const s = stateRef.current
      const len =
        s.category === EVENTS_CATEGORY_ID ? s.filteredEvents.length : s.filteredChannels.length
      if (len === 0) return
      const next = Math.min(len - 1, Math.max(0, s.channelIdx + delta))
      setChannelIdx(next)
      if (s.browseMode === 'guide' && s.category !== EVENTS_CATEGORY_ID) {
        focusRowProgram(s.filteredChannels[next])
      }
    },
    [focusRowProgram]
  )

  /** Alternador Guia ↔ Canais (sidebar): normaliza a zona de foco.
   *  A coluna de canais ('channel-cells') só existe na Guia; na Lista o foco
   *  equivalente é a própria lista ('channels'). Ao entrar na Guia, o bloco
   *  em foco aponta para o programa ao vivo da linha atual. */
  const changeBrowseMode = useCallback(
    (mode: BrowseMode) => {
      setBrowseMode(mode)
      if (mode === 'list') {
        setZone((z) => (z === 'channel-cells' ? 'channels' : z))
      } else if (stateRef.current.category !== EVENTS_CATEGORY_ID) {
        const s = stateRef.current
        focusRowProgram(s.filteredChannels[Math.min(s.channelIdx, s.filteredChannels.length - 1)])
      }
    },
    [focusRowProgram]
  )

  /** ←→ dentro da linha da Guia (clampã no último programa da linha). */
  const moveGuideProgram = useCallback(
    (delta: number) => {
      const s = stateRef.current
      const ch = s.filteredChannels[Math.min(s.channelIdx, s.filteredChannels.length - 1)]
      if (!ch) return
      const blocks = guideBlocks(ch.id, s.epgMap, guideWindow(), Date.now())
      const max = Math.max(0, blocks.length - 1)
      setProgramIdx(Math.min(Math.max(0, s.programIdx + delta), max))
    },
    []
  )

  // Zapeia na lista GLOBAL de canais (↑↓ fora da lista)
  const zapRelative = useCallback(
    (delta: number) => {
      const s = stateRef.current
      if (s.allChannels.length === 0) return
      const curIdx = s.allChannels.findIndex((c) => c.id === s.playingId)
      const nextIdx = (curIdx + delta + s.allChannels.length) % s.allChannels.length
      const target = s.allChannels[nextIdx]
      if (target) void playChannelInternal(target, null)
    },
    [playChannelInternal]
  )

  const zapDebounced = useCallback(
    (delta: number) => {
      if (zapTimerRef.current) window.clearTimeout(zapTimerRef.current)
      zapTimerRef.current = window.setTimeout(() => zapRelative(delta), ZAP_DEBOUNCE_MS)
    },
    [zapRelative]
  )

  // Entrada numérica de canais (controle remoto) — busca na lista global
  const handleDigit = useCallback(
    (digit: string) => {
      const s = stateRef.current
      if (digitTimerRef.current) window.clearTimeout(digitTimerRef.current)

      const nextStr = (digitsRef.current + digit).slice(0, 4)
      digitsRef.current = nextStr
      setDigits(nextStr)

      const num = parseInt(nextStr, 10)
      const target = s.allChannels.find((c) => c.num === num)
      if (target && String(target.num) === nextStr) {
        pendingPlayRef.current = target
        digitTimerRef.current = window.setTimeout(() => {
          if (pendingPlayRef.current) {
            void playChannelInternal(pendingPlayRef.current, null)
            pendingPlayRef.current = null
          }
          digitsRef.current = ''
          setDigits('')
        }, DIGIT_COMMIT_MS)
      } else {
        pendingPlayRef.current = null
        digitTimerRef.current = window.setTimeout(() => {
          digitsRef.current = ''
          setDigits('')
        }, DIGIT_COMMIT_MS)
      }
    },
    [playChannelInternal]
  )

  const togglePlayback = useCallback(() => {
    const video = document.querySelector<HTMLVideoElement>('video[data-tv-video]')
    if (video) {
      if (video.paused) void video.play().catch(() => undefined)
      else video.pause()
    }
  }, [])

  const toggleFullscreen = useCallback(() => {
    const root = rootRef.current
    if (!root) return
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined)
    } else {
      void root.requestFullscreen().catch(() => undefined)
    }
  }, [])

  /* ================= navegação híbrida ================= */

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current

      // Tecla EXIT (412) do controle LG/webOS: encerra o aplicativo.
      // Dentro do wrapper (.ipk) pede para o wrapper fechar; no navegador
      // puro não há como fechar a aba — apenas ignora.
      if (e.keyCode === 412) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'p2ptv-exit' }, '*')
          } else {
            window.close()
          }
        } catch {
          /* ignore */
        }
        e.preventDefault()
        return
      }

      // Antes do login (tela inicial): Voltar encerra o app — requisito
      // de QA da LG Content Store (Voltar na primeira tela deve sair).
      if (s.stage !== 'ready') {
        const isBackLogin =
          e.key === 'Escape' ||
          e.key === 'BrowserBack' ||
          e.keyCode === 10009 ||
          e.keyCode === 461
        if (isBackLogin) {
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage({ type: 'p2ptv-exit' }, '*')
            } else {
              window.close()
            }
          } catch {
            /* ignore */
          }
          e.preventDefault()
        }
        return
      }

      // Campos de texto gerenciam as próprias teclas (Voltar do controle
      // desfaz o foco do campo antes de voltar na navegação)
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (
          e.key === 'Escape' ||
          e.key === 'BrowserBack' ||
          e.keyCode === 461 ||
          e.keyCode === 10009 ||
          e.keyCode === 412
        ) {
          target.blur()
          e.preventDefault()
        }
        return
      }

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

      /* ---------- rail de seções em foco (TV / Filmes / Séries) ---------- */
      if (s.view === 'browse' && s.railFocus) {
        if (isUp) {
          setRailIdx((i) => (i - 1 + RAIL_ITEMS.length) % RAIL_ITEMS.length)
          e.preventDefault()
        } else if (isDown) {
          setRailIdx((i) => (i + 1) % RAIL_ITEMS.length)
          e.preventDefault()
        } else if (isOk) {
          applyMode(RAIL_ITEMS[s.railIdx]?.id ?? 'tv')
          e.preventDefault()
        } else if (isRight) {
          setRailFocus(false)
          e.preventDefault()
        } else if (isBack || isLeft) {
          setRailFocus(false)
          e.preventDefault()
        }
        return
      }

      /* ---------- seções VOD (Filmes/Séries): delega para a view ---------- */
      if (s.view === 'browse' && s.mode !== 'tv') {
        const handle = s.mode === 'movies' ? moviesRef.current : seriesRef.current
        if (isBack) {
          if (handle?.back()) {
            e.preventDefault()
            return
          }
          applyMode('tv') // Voltar volta para a TV (transmissões)
          e.preventDefault()
          return
        }
        if (handle) handle.handleKey(e)
        return
      }

      // Dígitos do controle (direto + teclado numérico) — apenas na TV ao vivo
      if (/^[0-9]$/.test(e.key) && !s.playingVod && (s.view === 'player' || s.mode === 'tv')) {
        handleDigit(e.key)
        e.preventDefault()
        return
      }

      const currentListLen = () =>
        s.category === EVENTS_CATEGORY_ID ? s.filteredEvents.length : s.filteredChannels.length

      const playFocused = () => {
        if (s.category === EVENTS_CATEGORY_ID) {
          const event = s.filteredEvents[Math.min(s.channelIdx, s.filteredEvents.length - 1)]
          if (event) void playEvent(event)
        } else {
          const channel =
            s.filteredChannels[Math.min(s.channelIdx, s.filteredChannels.length - 1)]
          if (channel) void playChannelInternal(channel, null)
        }
      }

      const navigateLists = () => {
        // Grade da Guia ativa apenas quando ela está de fato renderizada
        // (tela cheia, modo guia, categoria com grade — Eventos usa lista)
        const guideGrid =
          s.view === 'browse' && s.browseMode === 'guide' && s.category !== EVENTS_CATEGORY_ID
        // No modo Guia há TRÊS degraus: categorias → lista de canais → grade
        // EPG. ←/→ caminham entre os degraus (← no primeiro programa da grade
        // volta para a lista de canais, não direto para categorias).
        if (isUp) {
          if (s.zone === 'categories') moveCategoryFocus(-1)
          else moveChannelFocus(-1)
          e.preventDefault()
        } else if (isDown) {
          if (s.zone === 'categories') moveCategoryFocus(1)
          else moveChannelFocus(1)
          e.preventDefault()
        } else if (isLeft) {
          if (s.zone === 'channels') {
            if (guideGrid && s.programIdx > 0) moveGuideProgram(-1)
            else setZone(guideGrid ? 'channel-cells' : 'categories')
            e.preventDefault()
          } else if (s.zone === 'channel-cells') {
            setZone('categories')
            e.preventDefault()
          } else if (s.zone === 'categories') {
            // Da sidebar de categorias, ← foca a rail de seções (TV/Filmes/Séries)
            focusRail()
            e.preventDefault()
          }
        } else if (isRight) {
          if (s.zone === 'categories') {
            // Da categoria, → abre a LISTA DE CANAIS (não pula para a grade)
            setZone(guideGrid ? 'channel-cells' : 'channels')
            e.preventDefault()
          } else if (s.zone === 'channel-cells') {
            // Da lista de canais, → entra na grade no programa ao vivo da linha
            if (guideGrid) {
              focusRowProgram(
                s.filteredChannels[Math.min(s.channelIdx, s.filteredChannels.length - 1)]
              )
            }
            setZone('channels')
            e.preventDefault()
          } else if (guideGrid) {
            moveGuideProgram(1)
            e.preventDefault()
          }
        } else if (
          isOk &&
          (s.zone === 'channels' || s.zone === 'channel-cells') &&
          currentListLen() > 0
        ) {
          playFocused()
          e.preventDefault()
        }
      }

      if (s.view === 'browse') {
        navigateLists()
        return
      }

      // Player em tela cheia (menu único = tela de browse via Voltar)
      if (s.playingVod) {
        // VOD (filme/episódio): ←→ procuram ±10s — sem zapear canais
        if (isBack) {
          setView('browse')
          e.preventDefault()
        } else if (isLeft) {
          playerRef.current?.seekBy(-10)
          e.preventDefault()
        } else if (isRight) {
          playerRef.current?.seekBy(10)
          e.preventDefault()
        } else if (isOk) {
          setInfoOpen((o) => !o)
          e.preventDefault()
        } else if (e.key === ' ' || e.keyCode === 10252 || e.key === 'MediaPlayPause') {
          playerRef.current?.togglePlay()
          e.preventDefault()
        }
        return
      }

      if (isBack) {
        setView('browse')
        e.preventDefault()
      } else if (isUp) {
        zapDebounced(-1)
        e.preventDefault()
      } else if (isDown) {
        zapDebounced(1)
        e.preventDefault()
      } else if (isOk) {
        setInfoOpen((o) => !o)
        e.preventDefault()
      } else if (e.key === ' ' || e.keyCode === 10252 || e.key === 'MediaPlayPause') {
        togglePlayback()
        e.preventDefault()
      }
    }

    /* Ponte com o wrapper webOS (.ipk): quando o iframe do app NÃO tem
     * foco, o wrapper repassa as teclas do controle via postMessage.
     * Reconstruímos um KeyboardEvent sintético para reusar exatamente a
     * mesma lógica de navegação acima. */
    const BRIDGE_KEYS: Record<number, string> = {
      8: 'Backspace',
      13: 'Enter',
      37: 'ArrowLeft',
      38: 'ArrowUp',
      39: 'ArrowRight',
      40: 'ArrowDown',
      413: 'MediaPlayPause',
      415: 'MediaPlayPause',
      461: 'Escape',
      10009: 'BrowserBack',
    }
    for (let d = 0; d <= 9; d++) {
      BRIDGE_KEYS[48 + d] = String(d) // teclado numérico superior
      BRIDGE_KEYS[96 + d] = String(d) // numpad
    }
    const onBridgeMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; keyCode?: number } | null
      if (!data || data.type !== 'p2ptv-key' || typeof data.keyCode !== 'number') return
      if (data.keyCode === 412) {
        try {
          window.close()
        } catch {
          /* ignore */
        }
        return
      }
      const key = BRIDGE_KEYS[data.keyCode]
      if (!key) return
      const synthetic = new KeyboardEvent('keydown', { key })
      Object.defineProperty(synthetic, 'keyCode', {
        get: () => data.keyCode as number,
      })
      onKeyDown(synthetic)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('message', onBridgeMessage)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('message', onBridgeMessage)
    }
  }, [
    handleDigit,
    focusRowProgram,
    moveCategoryFocus,
    moveChannelFocus,
    moveGuideProgram,
    playChannelInternal,
    playEvent,
    togglePlayback,
    zapDebounced,
    applyMode,
    focusRail,
  ])

  // Modo compacto (celulares / paisagem baixa)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px), (max-height: 500px)')
    const update = () => setCompact(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  const isAdmin = user?.role === 'admin'

  const sharedViewProps = {
    categories,
    categoryCounts,
    eventsCount,
    totalCount: allChannels.length,
    channels: filteredChannels,
    category,
    onCategoryChange: handleCategoryChange,
    query,
    onQueryChange: setQuery,
    zone,
    categoryIdx: Math.min(categoryIdx, sidebarCategories.length - 1),
    channelIdx: Math.min(
      channelIdx,
      Math.max(
        0,
        (category === EVENTS_CATEGORY_ID ? filteredEvents.length : filteredChannels.length) - 1
      )
    ),
    onPlayChannel: playChannel,
    playingId: playing?.channel.id ?? null,
    epg: epg?.epg ?? {},
    claroLogos: epg?.logos ?? {},
    userLabel: user?.name ?? user?.email ?? user?.phone ?? '',
    isAdmin,
    onLogout: () => void handleLogout(),
    onOpenAdmin: () => setAdminOpen(true),
  }

  const guideViewProps = {
    ...sharedViewProps,
    programIdx,
    onBrowseModeChange: changeBrowseMode,
    compact,
  }

  const channelsViewProps = {
    ...sharedViewProps,
    events: filteredEvents,
    onPlayEvent: playEvent,
    onBrowseModeChange: changeBrowseMode,
    compact,
    sourceOutage: !!catalog?.source.outageSince,
  }

  // EPG do canal em exibição: programa atual + próximo + logo oficial (Claro)
  const playingChannel = playing?.channel ?? null
  const playingEpgList = playingChannel ? (epg?.epg?.[playingChannel.id] ?? []) : []
  const nowMs = Date.now()
  const nowProgram: PlayerProgram | null = useMemo(() => {
    const p = playingEpgList.find(
      (prog) => Date.parse(prog.start) <= nowMs && Date.parse(prog.end) > nowMs
    )
    return p ? { title: p.title, start: p.start, end: p.end } : null
  }, [playingChannel?.id, playingEpgList.length, epg?.source.fetchedAt])
  const nextProgram: PlayerProgram | null = useMemo(() => {
    const future = playingEpgList
      .filter((prog) => Date.parse(prog.start) > nowMs)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    const p = future[0]
    return p ? { title: p.title, start: p.start, end: p.end } : null
  }, [playingChannel?.id, playingEpgList.length, epg?.source.fetchedAt])

  const playingLogoSet = playingChannel ? epg?.logos?.[playingChannel.id] : undefined
  const playingLogoUrl = playing?.vod
    ? playingChannel?.logo ?? null
    : playingLogoSet?.svg ?? playingLogoSet?.png ?? playingChannel?.logo ?? null

  const playingVodId = playing?.vod ? playing.channel.id : null

  const playerChannelInfo: PlayerChannelInfo | null = playingChannel
    ? {
        id: playingChannel.id,
        num: playingChannel.num,
        name: playingChannel.name,
        categoryLabel: playing?.vod
          ? playing.vodCategoryLabel ?? 'Conteúdo'
          : categories.find((c) => c.id === playingChannel.categoryIds[0])?.name ?? 'Ao vivo',
        event: playing?.event
          ? { league: playing.event.league, whenText: playing.event.whenText }
          : null,
        streamUrl: playing?.streamUrl ?? '',
        logoUrl: playingLogoUrl,
        vod: playing?.vod === true,
      }
    : null

  /* ================= render ================= */

  return (
    <div ref={rootRef} className="h-dvh w-full overflow-hidden bg-[#131028] text-zinc-100">
      <Toaster
        position="top-center"
        theme="dark"
        toastOptions={{ style: { background: '#1b1740', border: '1px solid rgba(255,255,255,0.1)' } }}
      />

      {stage === 'boot' && (
        <div className="grid h-full place-items-center">
          <div className="flex items-center gap-3 text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-violet-300" aria-hidden="true" />
            <span className="text-sm">Iniciando…</span>
          </div>
        </div>
      )}

      {stage === 'login' && <LoginView onLoggedIn={handleLoggedIn} />}

      {stage === 'loading-data' && (
        <div className="grid h-full place-items-center">
          <div className="flex items-center gap-3 text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-violet-300" aria-hidden="true" />
            <span className="text-sm">Carregando transmissões e eventos…</span>
          </div>
        </div>
      )}

      {stage === 'ready' && (
        <div className="flex h-full flex-col">
          {/* Browse PERMANECE MONTADO (oculto) durante o playback — preserva
           * o estado das páginas (ex.: série aberta, posição da grade) */}
          <div className={view === 'browse' ? 'flex min-h-0 flex-1' : 'hidden'}>
            {/* Rail de seções: TV · Filmes · Séries (à esquerda do menu de categorias) */}
            <IconRail
              mode={mode}
              focusIdx={railIdx}
              focused={railFocus}
              onActivate={applyMode}
            />
            <div
              className="min-h-0 min-w-0 flex-1"
              onPointerDown={() => setRailFocus(false)}
            >
              {mode === 'tv' && browseMode === 'guide' && <GuideView {...guideViewProps} />}
              {mode === 'tv' && browseMode === 'list' && (
                <ChannelsView {...channelsViewProps} />
              )}
              {mode === 'movies' && (
                <MoviesView
                  ref={moviesRef}
                  compact={compact}
                  userLabel={user?.name ?? user?.email ?? user?.phone ?? ''}
                  isAdmin={isAdmin}
                  onLogout={() => void handleLogout()}
                  onOpenAdmin={() => setAdminOpen(true)}
                  onRailFocus={focusRail}
                  onPlayMovie={playMovie}
                  playingVodId={playingVodId}
                />
              )}
              {mode === 'series' && (
                <SeriesView
                  ref={seriesRef}
                  compact={compact}
                  userLabel={user?.name ?? user?.email ?? user?.phone ?? ''}
                  isAdmin={isAdmin}
                  onLogout={() => void handleLogout()}
                  onOpenAdmin={() => setAdminOpen(true)}
                  onRailFocus={focusRail}
                  onPlayEpisode={(sel) => void playVod(sel)}
                  playingVodId={playingVodId}
                />
              )}
            </div>
          </div>
          {view === 'player' && playerChannelInfo && (
            <div className="min-h-0 flex-1">
              <PlayerView
                ref={playerRef}
                channel={playerChannelInfo}
                muted={muted}
                onMuteToggle={() => setMuted((m) => !m)}
                onToggleInfo={() => setInfoOpen((o) => !o)}
                infoOpen={infoOpen}
                onToggleFullscreen={toggleFullscreen}
                compact={compact}
                nowProgram={nowProgram}
                nextProgram={nextProgram}
                onRevalidate={revalidateCurrent}
              />
            </div>
          )}
        </div>
      )}

      {/* Exibição dos dígitos do controle (zapear por número) */}
      {digits && (
        <div className="pointer-events-none absolute right-6 top-6 z-40 rounded-xl border border-white/10 bg-black/80 px-5 py-3 text-3xl font-bold tabular-nums text-white backdrop-blur">
          {digits}
        </div>
      )}

      {isAdmin && (
        <AdminPanel open={adminOpen} onClose={() => setAdminOpen(false)} currentUserId={user?.id ?? ''} />
      )}
    </div>
  )
}
