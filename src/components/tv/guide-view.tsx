'use client'

/**
 * GuideView — Guia de programação em GRADE (EPG), idêntica à referência
 * visual do usuário: coluna de canais à esquerda (número + logo colorida +
 * nome + categoria) e blocos de programas em linha do tempo de 30 em 30 min,
 * com marcador do "agora". Categorias ficam na sidebar esquerda.
 *
 * Híbrido: setas navegam em três degraus — categorias ↔ lista de canais ↔
 * grade EPG (↑↓ percorre itens, ←→ troca de coluna, Enter assiste), clique/
 * touch funciona igual. Logos oficiais da API Claro (Mondrian).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  CalendarClock,
  List,
  LogOut,
  Search,
  Settings,
  Shield,
  Tv,
} from 'lucide-react'

import { Input } from '@/components/ui/input'
import type { ChannelsZone } from '@/components/tv/channels-view'
import type { EpgMap, EpgLogoSet, TvCategory, TvChannel } from '@/lib/tv-types'
import { formatHour } from '@/lib/tv-types'
import {
  categoryAccent,
  currentBlockIndex,
  GUIDE_SLOT_MIN,
  guideBlocks,
  guideWindow,
  type GuideWindow,
} from '@/lib/guide'

const HEADER_H = 44
const ROW_H = 64
const ROW_H_COMPACT = 56
const COL_W = 264
const COL_W_COMPACT = 172
const PX_PER_MIN = 6 // 30 min = 180 px (desktop)
const PX_PER_MIN_COMPACT = 3.4 // 30 min ≈ 102 px (mobile)

export type BrowseMode = 'guide' | 'list'

interface GuideViewProps {
  categories: TvCategory[]
  categoryCounts: Map<string, number>
  eventsCount: number
  totalCount: number
  /** Canais já filtrados por categoria + busca. */
  channels: TvChannel[]
  category: string
  onCategoryChange: (id: string) => void
  query: string
  onQueryChange: (query: string) => void
  zone: ChannelsZone
  categoryIdx: number
  channelIdx: number
  /** Índice do programa em foco na linha (visual; a vista clampã). */
  programIdx: number
  onPlayChannel: (channel: TvChannel) => void
  playingId: string | null
  epg: EpgMap
  claroLogos: Record<string, EpgLogoSet>
  userLabel: string
  isAdmin: boolean
  onLogout: () => void
  onOpenAdmin: () => void
  browseMode: BrowseMode
  onBrowseModeChange: (mode: BrowseMode) => void
  compact: boolean
}

/* ------------------------------------------------------------------ */
/* Logo com cadeia de fallback: Mondrian → PNG Claro → fonte → iniciais */
/* ------------------------------------------------------------------ */

function initialsFor(name: string): string {
  const parts = name
    .replace(/\b(hd|fhd|sd|4k)\b/gi, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  const letters = parts.slice(0, 2).map((p) => p[0] ?? '')
  return (letters.join('') || 'UNI').toUpperCase().slice(0, 3)
}

function LogoBadge({
  channelId,
  channelLogo,
  channelName,
  claro,
  accent,
  size,
}: {
  channelId: string
  channelLogo: string | null
  channelName: string
  claro?: EpgLogoSet
  accent: string
  size: number
}) {
  // Cadeia de fallback: Mondrian SVG → PNG Claro → logo da fonte → iniciais.
  const candidates: string[] = []
  if (claro?.svg) candidates.push(claro.svg)
  if (claro?.png) candidates.push(claro.png)
  if (channelLogo) candidates.push(channelLogo)

  const [idx, setIdx] = useState(0)
  // idx além do fim da cadeia → sem src → exibe iniciais
  const src = candidates[idx]
  if (!src) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden rounded-md font-extrabold tracking-wide text-white"
        style={{ width: size, height: size, background: accent, fontSize: size * 0.34 }}
        aria-hidden="true"
      >
        {initialsFor(channelName)}
      </span>
    )
  }
  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-md border border-white/10"
      style={{ width: size, height: size, background: `${accent}26` }}
    >
      <img
        // Remonta (zerando o fallback) quando a origem do logo muda
        key={`${channelId}:${src}`}
        src={src}
        alt=""
        loading="lazy"
        className="h-full w-full object-contain p-0.5"
        onError={() => setIdx((i) => i + 1)}
      />
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Célula do canal (coluna fixa à esquerda)                            */
/* ------------------------------------------------------------------ */

function ChannelCell({
  channel,
  categoryLabel,
  accent,
  claro,
  playing,
  focused,
  active,
  compact,
  rowH,
  colW,
  onPlay,
}: {
  channel: TvChannel
  categoryLabel: string
  accent: string
  claro?: EpgLogoSet
  playing: boolean
  /** Foco direto na célula (zona 'channel-cells' — lista de canais da Guia). */
  focused: boolean
  /** Linha ativa na grade (zona 'channels' — foco em algum programa da linha). */
  active: boolean
  compact: boolean
  rowH: number
  colW: number
  onPlay: (ch: TvChannel) => void
}) {
  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`Assistir ${channel.name}`}
      onClick={() => onPlay(channel)}
      className={`sticky left-0 z-30 flex shrink-0 cursor-pointer items-center gap-2 border-r border-white/10 px-3 transition-colors ${
        focused
          ? 'bg-[#2e2765] outline outline-2 outline-offset-[-2px] outline-white'
          : active
            ? 'bg-[#241f4a]'
            : 'bg-[#191536] hover:bg-white/5'
      }`}
      style={{ width: colW, height: rowH }}
    >
      <span
        className={`shrink-0 text-right text-[11px] font-semibold tabular-nums ${
          playing ? 'text-violet-300' : 'text-zinc-500'
        } ${compact ? 'w-5' : 'w-6'}`}
      >
        {channel.num}
      </span>
      <LogoBadge
        key={channel.id}
        channelId={channel.id}
        channelLogo={channel.logo}
        channelName={channel.name}
        claro={claro}
        accent={accent}
        size={compact ? 30 : 36}
      />
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate font-semibold text-zinc-100 ${
            compact ? 'text-[12px]' : 'text-[13.5px]'
          }`}
        >
          {channel.name}
        </span>
        {!compact && (
          <span className="block truncate text-[10.5px] leading-4 text-zinc-500">
            {categoryLabel}
          </span>
        )}
      </span>
      {playing && (
        <AudioLines
          className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-400"
          aria-label="Reproduzindo"
        />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* GuideView                                                           */
/* ------------------------------------------------------------------ */

export function GuideView({
  categories,
  categoryCounts,
  eventsCount,
  totalCount,
  channels,
  category,
  onCategoryChange,
  query,
  onQueryChange,
  zone,
  categoryIdx,
  channelIdx,
  programIdx,
  onPlayChannel,
  playingId,
  epg,
  claroLogos,
  userLabel,
  isAdmin,
  onLogout,
  onOpenAdmin,
  browseMode,
  onBrowseModeChange,
  compact,
}: GuideViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const catRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [win, setWin] = useState<GuideWindow>(() => guideWindow())
  /* Primeira passada do efeito de foco (abertura do menu): só vertical */
  const firstFocusRef = useRef(true)

  const rowH = compact ? ROW_H_COMPACT : ROW_H
  const colW = compact ? COL_W_COMPACT : COL_W
  const pxPerMin = compact ? PX_PER_MIN_COMPACT : PX_PER_MIN
  const pxPerMs = pxPerMin / 60_000
  const timelineW = Math.round((win.endMs - win.startMs) * pxPerMs)
  const nowX = (nowMs - win.startMs) * pxPerMs

  /* Relógio + deslize da janela quando o "agora" encosta no fim */
  useEffect(() => {
    const t = window.setInterval(() => {
      const n = Date.now()
      setNowMs(n)
      if (n > win.endMs - 10 * 60_000) setWin(guideWindow(n))
    }, 30_000)
    return () => window.clearInterval(t)
  }, [win.endMs])

  /* Mantém o foco visível (controle remoto / teclado).
   * Na abertura do menu rola APENAS na vertical (linha em foco), sem tocar
   * no scroll horizontal — os nomes aparecem inteiros. Nas navegações
   * seguintes (←→/↑↓) acompanha o foco nos dois eixos. Na zona
   * 'channel-cells' (lista de canais) rola somente na vertical também. */
  useEffect(() => {
    if (zone !== 'channels' && zone !== 'channel-cells') return
    const el = scrollRef.current
    if (!el) return
    if (zone === 'channel-cells') {
      // Coluna de canais: scroll estritamente vertical (não mexe no horizontal)
      const rowTop = HEADER_H + channelIdx * rowH
      if (rowTop < el.scrollTop) el.scrollTop = Math.max(0, rowTop - HEADER_H)
      else if (rowTop + rowH > el.scrollTop + el.clientHeight) {
        el.scrollTop = rowTop + rowH - el.clientHeight
      }
      return
    }
    if (firstFocusRef.current) {
      firstFocusRef.current = false
      const rowTop = HEADER_H + channelIdx * rowH
      if (rowTop < el.scrollTop) el.scrollTop = Math.max(0, rowTop - HEADER_H)
      else if (rowTop + rowH > el.scrollTop + el.clientHeight) {
        el.scrollTop = rowTop + rowH - el.clientHeight
      }
      return
    }
    const cell = el.querySelector(
      `[data-row="${channelIdx}"][data-prog="${programIdx}"]`
    )
    cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [channelIdx, programIdx, zone, rowH])

  useEffect(() => {
    catRefs.current[categoryIdx]?.scrollIntoView({ block: 'nearest' })
  }, [categoryIdx])

  const catItems = useMemo(
    () => [
      { id: 'all', name: 'Todas as transmissões', count: totalCount, event: false },
      ...categories.map((c) => ({
        id: c.id,
        name: c.name,
        count: categoryCounts.get(c.id) ?? 0,
        event: false,
      })),
    ],
    [categories, categoryCounts, totalCount]
  )

  const categoryLabel =
    category === 'all'
      ? 'Todos'
      : (catItems.find((c) => c.id === category)?.name ?? 'Transmissões').toUpperCase()

  /* Labels dos slots de 30 min */
  const slots = useMemo(() => {
    const out: { x: number; label: string }[] = []
    const slotMs = GUIDE_SLOT_MIN * 60_000
    for (let i = 0; i < win.slotCount; i++) {
      const t = win.startMs + i * slotMs
      out.push({ x: i * GUIDE_SLOT_MIN * pxPerMin, label: formatHour(new Date(t).toISOString()) })
    }
    return out
  }, [win, pxPerMin])

  /* Pré-cálculo dos blocos por linha + rótulo de categoria */
  const rows = useMemo(() => {
    const catName = new Map(categories.map((c) => [c.id, c.name]))
    return channels.map((ch) => {
      const accent = categoryAccent(ch.categoryIds.map((id) => catName.get(id) ?? '').join(' '))
      const blocks = guideBlocks(ch.id, epg, win, nowMs)
      return { ch, accent, blocks, categoryLabel: catName.get(ch.categoryIds[0] ?? '') ?? '' }
    })
  }, [channels, categories, epg, win, nowMs])

  return (
    <div className="flex h-full w-full">
      {/* ── Categorias (sidebar esquerda) ──────────────────────────── */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-white/10 bg-[#14112b] md:flex">
        <div className="flex items-center gap-2 border-b border-white/10 px-3 py-3">
          { }
          <img src="/unip2-logo.png" alt="UNIP2" className="h-8 w-8 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-bold text-white">UNIP2</p>
            <p className="truncate text-[10px] text-zinc-500">{userLabel}</p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              title="Painel administrativo"
              aria-label="Painel administrativo"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-violet-300"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            title="Sair da conta"
            aria-label="Sair da conta"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="border-b border-white/10 p-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Buscar transmissão…"
              aria-label="Buscar transmissão"
              className="h-8 border-white/10 bg-black/30 pl-8 text-[13px] text-zinc-100 placeholder:text-zinc-600"
            />
          </div>
          {/* Alternador Guia / Transmissões */}
          <div className="mt-2 flex rounded-lg border border-white/10 bg-black/30 p-0.5" role="tablist" aria-label="Modo de visualização">
            <button
              type="button"
              role="tab"
              aria-selected={browseMode === 'guide'}
              onClick={() => onBrowseModeChange('guide')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition-colors ${
                browseMode === 'guide'
                  ? 'bg-violet-500/25 text-violet-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Tv className="h-3.5 w-3.5" aria-hidden="true" />
              Guia
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={browseMode === 'list'}
              onClick={() => onBrowseModeChange('list')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition-colors ${
                browseMode === 'list'
                  ? 'bg-violet-500/25 text-violet-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              Transmissões
            </button>
          </div>
        </div>

        <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Categorias
        </p>
        <ul
          className="min-h-0 flex-1 overflow-y-auto pb-3"
          role="listbox"
          aria-label="Categorias de transmissões"
        >
          {catItems.map((item, idx) => {
            const active = category === item.id
            const focused = zone === 'categories' && categoryIdx === idx
            return (
              <li key={item.id}>
                <button
                  ref={(el) => {
                    catRefs.current[idx] = el
                  }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => onCategoryChange(item.id)}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors ${
                    focused
                      ? 'bg-white/15 outline outline-2 outline-offset-[-2px] outline-white'
                      : active
                        ? 'bg-white/5'
                        : 'hover:bg-white/5'
                  }`}
                >
                  {item.event ? (
                    <CalendarClock
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? 'text-violet-300' : 'text-red-400/80'
                      }`}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      active ? 'font-semibold text-violet-300' : 'text-zinc-300'
                    }`}
                  >
                    {item.name}
                  </span>
                  <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-400">
                    {item.count}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>

        <p className="flex items-center gap-1.5 border-t border-white/10 px-3 py-2 text-[10px] leading-4 text-zinc-600">
          <Shield className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />
          Fonte: transmissões + esportes · programação sempre disponível
        </p>
      </aside>

      {/* ── Grade EPG ─────────────────────────────────────────────── */}
      <section className="flex min-w-0 flex-1 flex-col bg-[#131028]">
        {/* Mobile: busca + alternador + chips */}
        <div className="flex items-center gap-2 border-b border-white/10 p-2 md:hidden">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Buscar transmissão…"
              aria-label="Buscar transmissão"
              className="h-8 border-white/10 bg-black/30 pl-8 text-[13px] text-zinc-100 placeholder:text-zinc-600"
            />
          </div>
          <button
            type="button"
            onClick={() => onBrowseModeChange('list')}
            aria-label="Ver em lista"
            title="Ver em lista"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-white/10 bg-white/5 text-zinc-300"
          >
            <List className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sair da conta"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div
          className="flex gap-1.5 overflow-x-auto border-b border-white/10 p-2 md:hidden"
          role="tablist"
          aria-label="Categorias de transmissões"
        >
          {catItems.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={category === item.id}
              onClick={() => onCategoryChange(item.id)}
              className={`shrink-0 rounded-full border px-3 py-1 text-[11px] ${
                category === item.id
                  ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                  : 'border-white/10 bg-white/5 text-zinc-300'
              }`}
            >
              {item.name} <span className="tabular-nums opacity-60">({item.count})</span>
            </button>
          ))}
        </div>

        {/* Scroll 2D: header sticky topo + coluna de canais sticky esquerda */}
        <div ref={scrollRef} className="guide-scroll min-h-0 flex-1 overflow-auto">
          <div className="relative" style={{ width: colW + timelineW, minHeight: '100%' }}>
            {/* Cabeçalho (sticky topo): pill da categoria + timeline */}
            <div className="sticky top-0 z-40 flex" style={{ height: HEADER_H }}>
              <div
                className="sticky left-0 z-50 flex shrink-0 items-center gap-2 border-r border-b border-white/10 px-3"
                style={{ width: colW, background: '#1b1740' }}
              >
                <span className="truncate rounded-md border border-violet-400/30 bg-violet-500/20 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wider text-violet-200">
                  {categoryLabel}
                </span>
              </div>
              <div
                className="relative shrink-0 border-b border-white/10"
                style={{ width: timelineW, background: '#1b1740' }}
              >
                {slots.map((s) => (
                  <span
                    key={s.label}
                    className="absolute top-0 flex h-full items-center border-l border-white/10 pl-2 text-[11px] font-semibold tabular-nums text-zinc-300"
                    style={{ left: s.x, width: GUIDE_SLOT_MIN * pxPerMin }}
                  >
                    {s.label}
                  </span>
                ))}
                {/* Marcador do agora no cabeçalho */}
                <span
                  className="absolute top-0 z-10 flex h-full items-center"
                  style={{ left: nowX - 5 }}
                  aria-hidden="true"
                >
                  <span className="block h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-cyan-300" />
                </span>
              </div>
            </div>

            {/* Linhas */}
            {rows.map(({ ch, accent, blocks, categoryLabel: chCat }, rowIdx) => {
              const gridActive = zone === 'channels' && rowIdx === channelIdx
              const cellFocused = zone === 'channel-cells' && rowIdx === channelIdx
              return (
                <div
                  key={ch.id}
                  data-chrow={rowIdx}
                  className={`flex border-t border-white/5 ${rowIdx % 2 === 1 ? 'bg-white/[0.015]' : ''}`}
                  style={{ height: rowH }}
                >
                  <ChannelCell
                    channel={ch}
                    categoryLabel={chCat}
                    accent={accent}
                    claro={claroLogos[ch.id]}
                    playing={playingId === ch.id}
                    focused={cellFocused}
                    active={gridActive}
                    compact={compact}
                    rowH={rowH}
                    colW={colW}
                    onPlay={onPlayChannel}
                  />
                  <div
                    className="relative shrink-0"
                    style={{
                      width: timelineW,
                      backgroundImage: `repeating-linear-gradient(to right, rgba(255,255,255,0.045) 0 1px, transparent 1px ${GUIDE_SLOT_MIN * pxPerMin}px)`,
                    }}
                  >
                    {blocks.length === 0 ? (
                      <div
                        className="absolute inset-y-1 rounded-md bg-white/[0.03] px-2 text-[11px] leading-[1.7] text-zinc-600"
                        style={{ left: 2, width: timelineW - 6 }}
                      >
                        Programação não disponível
                      </div>
                    ) : (
                      blocks.map((b, bIdx) => {
                        const focused =
                          gridActive && bIdx === Math.min(programIdx, blocks.length - 1)
                        const widthPx = Math.max((b.widthMs * pxPerMs) | 0, 10)
                        return (
                          <button
                            key={`${b.program.start}-${bIdx}`}
                            type="button"
                            data-row={rowIdx}
                            data-prog={bIdx}
                            tabIndex={-1}
                            onClick={() => onPlayChannel(ch)}
                            title={`${b.program.title} · ${formatHour(b.program.start)} - ${formatHour(b.program.end)}`}
                            className={`absolute inset-y-1 overflow-hidden rounded-md border px-2 py-1 text-left transition-colors ${
                              b.isPast
                                ? 'border-white/5 bg-white/[0.03] hover:bg-white/[0.06]'
                                : b.isNow
                                  ? 'border-violet-400/40 bg-[#3a2f75] hover:bg-[#443887]'
                                  : 'border-violet-500/20 bg-[#2b2452] hover:bg-[#332b61]'
                            } ${focused ? 'z-10 outline outline-2 outline-offset-[-1px] outline-white' : ''}`}
                            style={{
                              left: Math.round(b.leftMs * pxPerMs) + 2,
                              width: widthPx - 4,
                              opacity: b.isPast ? 0.55 : 1,
                            }}
                          >
                            <span
                              className={`block truncate font-semibold ${
                                compact ? 'text-[11px]' : 'text-[12.5px]'
                              } ${b.isPast ? 'text-zinc-400' : 'text-zinc-50'}`}
                            >
                              {b.isNow && (
                                <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-red-500 align-middle" aria-hidden="true" />
                              )}
                              {b.program.title}
                            </span>
                            {widthPx > 96 && !compact && (
                              <span className="mt-0.5 block truncate text-[10.5px] leading-4 text-zinc-400">
                                {formatHour(b.program.start)} - {formatHour(b.program.end)}
                              </span>
                            )}
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )
            })}

            {/* Linha vertical do "agora" */}
            <div
              className="pointer-events-none absolute bottom-0 z-20 w-[2px] bg-cyan-300/90 shadow-[0_0_6px_rgba(103,232,249,0.8)]"
              style={{ left: colW + nowX - 1, top: HEADER_H }}
              aria-hidden="true"
            />
          </div>
        </div>
      </section>
    </div>
  )
}
