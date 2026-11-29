'use client'

/**
 * ChannelsView — menu único de canais (modo Lista), estilo TiviMate:
 * categorias na sidebar esquerda + lista de canais com logo oficial
 * (Mondrian → PNG Claro → fonte) + seção de Eventos esportivos.
 *
 * Híbrido: setas navegam (↑↓ canais/eventos, ←→ categorias ↔ lista),
 * Enter assiste, clique/touch funciona igual. Este componente NUNCA
 * renderiza sobre o player (o menu único é a tela de browse inteira).
 */

import { useMemo, useRef, useEffect, useState } from 'react'
import {
  AlertTriangle,
  AudioLines,
  CalendarClock,
  Clock,
  List,
  LogOut,
  MapPin,
  Search,
  Settings,
  Shield,
  Tv,
} from 'lucide-react'

import { Input } from '@/components/ui/input'
import type { EpgLogoSet, EpgMap, TvCategory, TvChannel, TvEvent } from '@/lib/tv-types'
import { formatHour, normalizeText } from '@/lib/tv-types'

export const ROW_H = 64

/**
 * Zonas de foco do menu:
 * - 'categories': sidebar de categorias
 * - 'channels': lista de canais (modo Lista) OU grade EPG (modo Guia)
 * - 'channel-cells': coluna de canais da Guia (só existe no modo Guia;
 *   é o degrau intermediário entre categorias e a grade EPG)
 */
export type ChannelsZone = 'categories' | 'channels' | 'channel-cells'
export const EVENTS_CATEGORY_ID = 'events'

function SourceOutageBanner({ compact }: { compact?: boolean }) {
  return (
    <div
      role="status"
      className={`flex items-start gap-2 border-b border-amber-500/20 bg-amber-500/10 ${compact ? 'px-2.5 py-1.5' : 'px-3 py-2'}`}
    >
      <AlertTriangle
        className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} mt-0.5 shrink-0 text-amber-400`}
        aria-hidden="true"
      />
      <p className={`leading-4 text-amber-200/90 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
        <span className="font-semibold">Fonte das transmissões fora do ar.</span>{' '}
        <span className="text-amber-200/70">
          Todas as transmissões estão indisponíveis no provedor — a reconexão é automática.
        </span>
      </p>
    </div>
  )
}

interface ChannelsViewProps {
  categories: TvCategory[]
  categoryCounts: Map<string, number>
  eventsCount: number
  totalCount: number
  /** Canais já filtrados por categoria + busca. */
  channels: TvChannel[]
  /** Eventos já filtrados pela busca. */
  events: TvEvent[]
  category: string
  onCategoryChange: (id: string) => void
  query: string
  onQueryChange: (query: string) => void
  zone: ChannelsZone
  categoryIdx: number
  channelIdx: number
  onPlayChannel: (channel: TvChannel) => void
  onPlayEvent: (event: TvEvent) => void
  playingId: string | null
  epg: EpgMap
  claroLogos: Record<string, EpgLogoSet>
  userLabel: string
  isAdmin: boolean
  onLogout: () => void
  onOpenAdmin: () => void
  onBrowseModeChange: (mode: 'guide') => void
  compact: boolean
  /** Fonte globalmente fora do ar (todos os canais mortos) — mostra aviso. */
  sourceOutage?: boolean
}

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
  const candidates: string[] = []
  if (claro?.svg) candidates.push(claro.svg)
  if (claro?.png) candidates.push(claro.png)
  if (channelLogo) candidates.push(channelLogo)

  const [idx, setIdx] = useState(0)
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

/** Paleta de accent por categoria (hash estável do id). */
const ACCENTS = [
  '#7c3aed',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#d946ef',
  '#14b8a6',
  '#3b82f6',
  '#a855f7',
]

function accentFor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return ACCENTS[Math.abs(h) % ACCENTS.length]
}

export function ChannelsView({
  categories,
  categoryCounts,
  eventsCount,
  totalCount,
  channels,
  events,
  category,
  onCategoryChange,
  query,
  onQueryChange,
  zone,
  categoryIdx,
  channelIdx,
  onPlayChannel,
  onPlayEvent,
  playingId,
  claroLogos,
  userLabel,
  isAdmin,
  onLogout,
  onOpenAdmin,
  onBrowseModeChange,
  compact,
  sourceOutage = false,
}: ChannelsViewProps) {
  const listRef = useRef<HTMLUListElement | null>(null)
  const catRefs = useRef<Array<HTMLButtonElement | null>>([])
  const isEvents = category === EVENTS_CATEGORY_ID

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

  /* Mantém o item em foco visível (vertical apenas) */
  useEffect(() => {
    if (zone !== 'channels') return
    const el = listRef.current
    if (!el) return
    const item = el.children[channelIdx] as HTMLElement | undefined
    item?.scrollIntoView({ block: 'nearest' })
  }, [zone, channelIdx])

  useEffect(() => {
    catRefs.current[categoryIdx]?.scrollIntoView({ block: 'nearest' })
  }, [categoryIdx])

  const rows: Array<
    | { kind: 'channel'; channel: TvChannel }
    | { kind: 'event'; event: TvEvent }
  > = isEvents
    ? events.map((event) => ({ kind: 'event' as const, event }))
    : channels.map((channel) => ({ kind: 'channel' as const, channel }))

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

        {sourceOutage && <SourceOutageBanner />}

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
          <div className="mt-2 flex rounded-lg border border-white/10 bg-black/30 p-0.5" role="tablist" aria-label="Modo de visualização">
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => onBrowseModeChange('guide')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium text-zinc-400 transition-colors hover:text-zinc-200"
            >
              <Tv className="h-3.5 w-3.5" aria-hidden="true" />
              Guia
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={true}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-violet-500/25 py-1.5 text-[12px] font-medium text-violet-100"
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

      {/* ── Lista de canais / eventos ──────────────────────────────── */}
      <section className="flex min-h-0 w-full flex-col border-white/10 bg-[#181433] md:w-[26rem] md:shrink-0 md:border-r">
        {/* Mobile: busca + alternador */}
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
            onClick={() => onBrowseModeChange('guide')}
            aria-label="Ver na grade"
            title="Ver na grade"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-white/10 bg-white/5 text-zinc-300"
          >
            <Tv className="h-4 w-4" aria-hidden="true" />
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
        {sourceOutage && <SourceOutageBanner compact />}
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

        {rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <Search className="h-6 w-6 text-zinc-600" aria-hidden="true" />
            <p className="text-sm text-zinc-400">
              {isEvents ? 'Nenhum evento agora.' : 'Nenhuma transmissão encontrada.'}
            </p>
            <p className="text-[11px] text-zinc-600">
              {query ? `Busca: “${query}”` : 'Tente outra categoria.'}
            </p>
          </div>
        ) : (
          <ul ref={listRef} className="guide-scroll min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={isEvents ? 'Eventos ao vivo' : 'Transmissões'}>
            {rows.map((row, idx) => {
              const focused = zone === 'channels' && idx === channelIdx
              if (row.kind === 'channel') {
                const ch = row.channel
                const playing = playingId === ch.id
                const accent = accentFor(ch.categoryIds.join(' ') || ch.id)
                return (
                  <li key={ch.id}>
                    <div
                      role="option"
                      aria-selected={focused}
                      tabIndex={-1}
                      onClick={() => onPlayChannel(ch)}
                      className={`flex cursor-pointer items-center gap-3 px-4 transition-colors ${
                        focused
                          ? 'bg-white/10 outline outline-2 outline-offset-[-2px] outline-white'
                          : 'hover:bg-white/5'
                      }`}
                      style={{ height: ROW_H }}
                    >
                      <span
                        className={`w-7 shrink-0 text-right text-[13px] font-semibold tabular-nums ${
                          playing ? 'text-violet-300' : 'text-zinc-500'
                        }`}
                      >
                        {ch.num}
                      </span>
                      <LogoBadge
                        key={ch.id}
                        channelId={ch.id}
                        channelLogo={ch.logo}
                        channelName={ch.name}
                        claro={claroLogos[ch.id]}
                        accent={accent}
                        size={compact ? 34 : 40}
                      />
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate font-semibold text-zinc-100 ${
                            compact ? 'text-[13px]' : 'text-[14.5px]'
                          }`}
                        >
                          {ch.name}
                        </span>
                        {!compact && (
                          <span className="block truncate text-[11px] leading-4 text-zinc-500">
                            {normalizeText(ch.name).includes('radio') ? 'Rádio' : 'Ao vivo'}
                          </span>
                        )}
                      </span>
                      {playing && (
                        <AudioLines
                          className="h-4 w-4 shrink-0 animate-pulse text-violet-400"
                          aria-label="Reproduzindo"
                        />
                      )}
                    </div>
                  </li>
                )
              }

              const ev = row.event
              const accent = accentFor(ev.channelId)
              return (
                <li key={ev.id}>
                  <div
                    role="option"
                    aria-selected={focused}
                    tabIndex={-1}
                    onClick={() => onPlayEvent(ev)}
                    className={`flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors ${
                      focused
                        ? 'bg-white/10 outline outline-2 outline-offset-[-2px] outline-white'
                        : 'hover:bg-white/5'
                    }`}
                  >
                    <span
                      className={`grid size-11 shrink-0 place-items-center rounded-md border ${
                        ev.whenText === 'AGORA'
                          ? 'border-red-500/40 bg-red-500/10'
                          : 'border-white/10 bg-black/30'
                      }`}
                    >
                      {ev.whenText === 'AGORA' ? (
                        <span className="flex items-center gap-1 text-[9px] font-bold text-red-400">
                          <span className="size-1.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
                          AGORA
                        </span>
                      ) : (
                        <Clock className="h-4 w-4 text-zinc-500" aria-hidden="true" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-semibold text-zinc-100">
                        {ev.home.name} <span className="text-zinc-500">vs</span> {ev.away.name}
                      </span>
                      <span className="flex items-center gap-1.5 text-[11px] leading-4 text-zinc-500">
                        <MapPin className="h-3 w-3 shrink-0" style={{ color: accent }} aria-hidden="true" />
                        <span className="truncate">
                          {ev.league} · {ev.channelName}
                          {ev.startsAt ? ` · ${formatHour(ev.startsAt)}` : ''}
                        </span>
                      </span>
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
