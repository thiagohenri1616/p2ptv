'use client'

/**
 * VOD shared — peças comuns das páginas de Filmes e Séries (estilo Prime
 * Video): sidebar de categorias (desktop) + chips (mobile), grade de
 * pôsteres "um ao lado do outro", paginação "Carregar mais", busca com
 * debounce e hooks de dados (/api/vod/*).
 *
 * Navegação: as views expõem `handleKey` (chamado pelo tv-app) — setas
 * navegam categorias ↔ grade, Enter reproduz, ← na grade volta para as
 * categorias e ← nas categorias entrega o foco para a rail de ícones.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, LogOut, Search, Settings } from 'lucide-react'

import { Input } from '@/components/ui/input'
import type {
  VodCategory,
  VodItem,
  VodListResponse,
  VodSource,
} from '@/lib/vod-types'
import type { AppMode } from '@/components/tv/icon-rail'

/** API imperativa usada pelo tv-app para navegação por D-pad. */
export interface VodViewHandle {
  /** Consome a tecla e devolve true se tratada. */
  handleKey(e: KeyboardEvent): boolean
  /** Voltar: fecha página interna aberta (detalhe de série). true se fechou. */
  back(): boolean
}

export type VodZone = 'categories' | 'grid' | 'more'

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return debounced
}

/** Colunas da grade (espelha as classes responsivas do container). */
export function useGridCols(): number {
  const [cols, setCols] = useState(4)
  useEffect(() => {
    const mqs: Array<[MediaQueryList, number]> = [
      [window.matchMedia('(min-width: 1536px)'), 6],
      [window.matchMedia('(min-width: 1280px)'), 5],
      [window.matchMedia('(min-width: 1024px)'), 4],
      [window.matchMedia('(min-width: 640px)'), 3],
    ]
    const update = () => {
      let next = 2
      for (const [mq, n] of mqs) {
        if (mq.matches) {
          next = n
          break
        }
      }
      setCols(next)
    }
    update()
    for (const [mq] of mqs) mq.addEventListener('change', update)
    return () => {
      for (const [mq] of mqs) mq.removeEventListener('change', update)
    }
  }, [])
  return cols
}

export function useVodCategories(type: 'movies' | 'series'): {
  categories: VodCategory[]
  total: number
  error: string | null
} {
  const [categories, setCategories] = useState<VodCategory[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetch(`/api/vod/categories?type=${type}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json()) as {
          categories?: VodCategory[]
          total?: number
          error?: string
        }
        if (!alive) return
        if (!res.ok) {
          setError(json.error ?? 'Falha ao carregar categorias.')
          return
        }
        setCategories(json.categories ?? [])
        setTotal(json.total ?? 0)
      })
      .catch(() => {
        if (alive) setError('Falha ao carregar categorias.')
      })
    return () => {
      alive = false
    }
  }, [type])
  return { categories, total, error }
}

export interface VodListState {
  items: VodItem[]
  total: number
  page: number
  loading: boolean
  loadingMore: boolean
  error: string | null
  source: VodSource | null
  loadMore: () => void
  reload: () => void
}

export function useVodList(
  type: 'movies' | 'series',
  category: string,
  search: string
): VodListState {
  const [items, setItems] = useState<VodItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState<VodSource | null>(null)

  const seqRef = useRef(0)
  const fetchPageRef = useRef<(p: number, append: boolean) => Promise<void>>(async () => {})

  const fetchPage = useCallback(
    async (p: number, append: boolean) => {
      const seq = ++seqRef.current
      if (append) setLoadingMore(true)
      else setLoading(true)
      try {
        const res = await fetch(
          `/api/vod/list?type=${type}&category=${encodeURIComponent(category)}` +
            `&search=${encodeURIComponent(search)}&page=${p}&pageSize=60`,
          { cache: 'no-store' }
        )
        const json = (await res.json()) as VodListResponse & { error?: string }
        if (seq !== seqRef.current) return
        if (!res.ok) {
          setError(json.error ?? 'Falha ao carregar o catálogo.')
          return
        }
        setError(null)
        setSource(json.source)
        setTotal(json.total)
        setPage(json.page)
        setItems((prev) => (append ? [...prev, ...json.items] : json.items))
      } catch {
        if (seq === seqRef.current) setError('Falha ao carregar o catálogo.')
      } finally {
        if (seq === seqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [type, category, search]
  )
  fetchPageRef.current = fetchPage

  useEffect(() => {
    void fetchPage(1, false)
  }, [fetchPage])

  const loadMore = useCallback(() => {
    if (loading || loadingMore) return
    if (items.length >= total) return
    void fetchPageRef.current(page + 1, true)
  }, [loading, loadingMore, items.length, total, page])

  const reload = useCallback(() => {
    void fetchPageRef.current(1, false)
  }, [])

  return { items, total, page, loading, loadingMore, error, source, loadMore, reload }
}

/* ------------------------------------------------------------------ */
/* Apresentação                                                        */
/* ------------------------------------------------------------------ */

export function initialsFor(name: string): string {
  const parts = name
    .replace(/\b(hd|fhd|4k|dublado|legendado)\b/gi, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  const letters = parts.slice(0, 2).map((p) => p[0] ?? '')
  return (letters.join('') || 'UNI').toUpperCase().slice(0, 3)
}

export function SourceWarning({ error }: { error: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b border-amber-500/20 bg-amber-500/10 px-3 py-2"
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
      <p className="text-[11px] leading-4 text-amber-200/90">
        <span className="font-semibold">Catálogo de conteúdo indisponível agora.</span>{' '}
        <span className="text-amber-200/70">
          {error} A atualização é automática — tente de novo em instantes.
        </span>
      </p>
    </div>
  )
}

/** Sidebar de categorias (desktop) — espelha o estilo do menu de canais. */
export function VodSidebar({
  title,
  icon: Icon,
  categories,
  totalCount,
  category,
  onCategoryChange,
  query,
  onQueryChange,
  focusIdx,
  focused,
  userLabel,
  isAdmin,
  onLogout,
  onOpenAdmin,
  sourceError,
  mode,
}: {
  title: string
  icon: typeof Search
  categories: VodCategory[]
  totalCount: number
  category: string
  onCategoryChange: (id: string, idx: number) => void
  query: string
  onQueryChange: (q: string) => void
  focusIdx: number
  focused: boolean
  userLabel: string
  isAdmin: boolean
  onLogout: () => void
  onOpenAdmin: () => void
  sourceError?: string | null
  mode: AppMode
}) {
  const listRef = useRef<HTMLUListElement | null>(null)
  useEffect(() => {
    listRef.current?.children[focusIdx]?.scrollIntoView({ block: 'nearest' })
  }, [focusIdx])

  const items = [{ id: 'all', name: `Todos`, count: totalCount }, ...categories]

  return (
    <aside className="hidden w-56 shrink-0 flex-col border-r border-white/10 bg-[#14112b] md:flex">
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-3">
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

      {sourceError && <SourceWarning error={sourceError} />}

      <div className="border-b border-white/10 p-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
            aria-hidden="true"
          />
          <Input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={`Buscar em ${title.toLowerCase()}…`}
            aria-label={`Buscar em ${title}`}
            className="h-8 border-white/10 bg-black/30 pl-8 text-[13px] text-zinc-100 placeholder:text-zinc-600"
          />
        </div>
      </div>

      <p className="flex items-center gap-1.5 px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
        <Icon className="h-3 w-3" aria-hidden="true" />
        {title} · Categorias
      </p>
      <ul
        ref={listRef}
        className="guide-scroll min-h-0 flex-1 overflow-y-auto pb-3"
        role="listbox"
        aria-label={`Categorias de ${title.toLowerCase()}`}
        data-mode={mode}
      >
        {items.map((item, idx) => {
          const active = category === item.id
          const isFocused = focused && focusIdx === idx
          return (
            <li key={item.id}>
              <button
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onCategoryChange(item.id, idx)}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors ${
                  isFocused
                    ? 'bg-white/15 outline outline-2 outline-offset-[-2px] outline-white'
                    : active
                      ? 'bg-white/5'
                      : 'hover:bg-white/5'
                }`}
              >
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

      <p className="border-t border-white/10 px-3 py-2 text-[10px] leading-4 text-zinc-600">
        Catálogo sob demanda · atualização automática
      </p>
    </aside>
  )
}

/** Chips de categorias (mobile). */
export function VodChips({
  categories,
  totalCount,
  category,
  onCategoryChange,
}: {
  categories: VodCategory[]
  totalCount: number
  category: string
  onCategoryChange: (id: string) => void
}) {
  const items = [{ id: 'all', name: 'Todos', count: totalCount }, ...categories]
  return (
    <div
      className="flex gap-1.5 overflow-x-auto border-b border-white/10 p-2 md:hidden"
      role="tablist"
      aria-label="Categorias"
    >
      {items.map((item) => (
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
  )
}

/** Card de pôster (filme/série) da grade. */
export function PosterCard({
  item,
  focused,
  onSelect,
  nowPlaying,
}: {
  item: VodItem
  focused: boolean
  onSelect: (item: VodItem) => void
  nowPlaying: boolean
}) {
  const [broken, setBroken] = useState(false)
  const meta =
    item.kind === 'movie'
      ? [item.year, item.rating != null ? `★ ${item.rating.toFixed(1)}` : null]
      : [item.genre?.split(',')[0]?.trim() ?? null, item.rating != null ? `★ ${item.rating.toFixed(1)}` : null]

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-label={item.name}
      tabIndex={-1}
      className={`group relative flex w-full flex-col rounded-xl text-left transition-transform ${
        focused
          ? 'z-10 scale-[1.03] outline outline-2 outline-offset-2 outline-white'
          : 'hover:scale-[1.02]'
      }`}
    >
      <span
        className={`relative block w-full overflow-hidden rounded-xl border bg-[#1b1740] ${
          nowPlaying ? 'border-violet-400/60' : 'border-white/10'
        }`}
        style={{ aspectRatio: '2 / 3' }}
      >
        {item.poster && !broken ? (
          <img
            src={item.poster}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover transition-opacity group-hover:opacity-90"
            onError={() => setBroken(true)}
          />
        ) : (
          <span className="grid h-full w-full place-items-center bg-gradient-to-br from-[#262150] to-[#14112b] text-2xl font-extrabold text-violet-300/70">
            {initialsFor(item.name)}
          </span>
        )}
        {nowPlaying && (
          <span className="absolute left-1.5 top-1.5 rounded bg-violet-600/90 px-1.5 py-0.5 text-[9px] font-bold text-white">
            ASSISTINDO
          </span>
        )}
        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center bg-gradient-to-t from-black/80 to-transparent pb-2 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
            ▶ Assistir
          </span>
        </span>
      </span>
      <span className="mt-1.5 line-clamp-2 px-0.5 text-[12.5px] font-semibold leading-4 text-zinc-100">
        {item.name}
      </span>
      <span className="mt-0.5 flex gap-1.5 px-0.5 text-[10.5px] leading-3.5 text-zinc-500">
        {meta
          .filter(Boolean)
          .slice(0, 2)
          .map((m, i) => (
            <span key={i} className="truncate">
              {m}
            </span>
          ))}
      </span>
    </button>
  )
}

export function GridSkeleton({ count = 18 }: { count?: number }) {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i}>
          <div className="w-full animate-pulse rounded-xl bg-white/5" style={{ aspectRatio: '2 / 3' }} />
          <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-white/5" />
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ query, label }: { query: string; label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
      <Search className="h-6 w-6 text-zinc-600" aria-hidden="true" />
      <p className="text-sm text-zinc-400">Nenhum título encontrado.</p>
      <p className="text-[11px] text-zinc-600">
        {query ? `Busca: “${query}”` : `Tente outra categoria de ${label.toLowerCase()}.`}
      </p>
    </div>
  )
}
