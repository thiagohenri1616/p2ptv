'use client'

/**
 * SeriesView — página de SÉRIES no mesmo padrão da de filmes (categorias +
 * grade de capas lado a lado). Ao selecionar uma série, abre a PÁGINA DA
 * SÉRIE: capa/backdrop, metadados, abas de TEMPORADAS e lista de EPISÓDIOS
 * (thumb, número, título, duração) — Enter/click reproduz o episódio.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { ArrowLeft, Loader2, MonitorPlay, Play } from 'lucide-react'

import type { VodSelection, VodSeriesInfo, VodSeriesItem } from '@/lib/vod-types'
import {
  EmptyState,
  GridSkeleton,
  PosterCard,
  SourceWarning,
  VodChips,
  VodSidebar,
  useDebounced,
  useGridCols,
  useVodCategories,
  useVodList,
  type VodViewHandle,
  type VodZone,
} from '@/components/tv/vod-shared'
import { initialsFor } from '@/components/tv/vod-shared'

type SeriesZone = VodZone | 'seasons' | 'episodes'

interface SeriesViewProps {
  compact: boolean
  userLabel: string
  isAdmin: boolean
  onLogout: () => void
  onOpenAdmin: () => void
  onRailFocus: () => void
  onPlayEpisode: (selection: VodSelection) => void
  /** Id do episódio em reprodução ('vod-ep-<id>'). */
  playingVodId: string | null
}

interface DetailState {
  series: VodSeriesItem
  loading: boolean
  error: string | null
  info: VodSeriesInfo | null
}

export const SeriesView = forwardRef<VodViewHandle, SeriesViewProps>(function SeriesView(
  { compact, userLabel, isAdmin, onLogout, onOpenAdmin, onRailFocus, onPlayEpisode, playingVodId },
  ref
) {
  const { categories, total: catalogTotal, error: catsError } = useVodCategories('series')
  const [category, setCategory] = useState('all')
  const [queryInput, setQueryInput] = useState('')
  const query = useDebounced(queryInput, 400)
  const list = useVodList('series', category, query)
  const cols = useGridCols()

  /* foco da grade (mesma mecânica dos filmes) */
  const [zone, setZone] = useState<SeriesZone>('grid')
  const [catIdx, setCatIdx] = useState(0)
  const [gridIdx, setGridIdx] = useState(0)

  /* página da série (temporadas/episódios) */
  const [detail, setDetail] = useState<DetailState | null>(null)
  const [seasonIdx, setSeasonIdx] = useState(0)
  const [epIdx, setEpIdx] = useState(0)

  const gridRef = useRef<HTMLDivElement | null>(null)
  const epsRef = useRef<HTMLUListElement | null>(null)
  const seasonsRef = useRef<HTMLDivElement | null>(null)

  const changeCategory = useCallback((id: string, idx?: number) => {
    setCategory(id)
    setGridIdx(0)
    if (typeof idx === 'number') setCatIdx(idx)
  }, [])

  const openSeries = useCallback((series: VodSeriesItem) => {
    setDetail({ series, loading: true, error: null, info: null })
    setSeasonIdx(0)
    setEpIdx(0)
    setZone('episodes')
    let alive = true
    fetch(`/api/vod/series-info?id=${encodeURIComponent(series.id)}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json()) as VodSeriesInfo & { error?: string }
        if (!alive) return
        if (!res.ok) {
          setDetail((d) =>
            d && d.series.id === series.id
              ? { ...d, loading: false, error: json.error ?? 'Falha ao carregar a série.' }
              : d
          )
          return
        }
        setDetail((d) => (d && d.series.id === series.id ? { ...d, loading: false, info: json } : d))
      })
      .catch(() => {
        if (!alive) return
        setDetail((d) =>
          d && d.series.id === series.id
            ? { ...d, loading: false, error: 'Falha ao carregar a série.' }
            : d
        )
      })
    return () => {
      alive = false
    }
  }, [])

  /* Manter episódio/temporada em foco visíveis */
  useEffect(() => {
    if (zone !== 'episodes' || !detail?.info) return
    epsRef.current?.children[epIdx]?.scrollIntoView({ block: 'nearest' })
  }, [zone, epIdx, detail])
  useEffect(() => {
    if (zone === 'seasons') seasonsRef.current?.scrollIntoView({ block: 'nearest' })
  }, [zone, seasonIdx])
  useEffect(() => {
    if (zone !== 'grid') return
    gridRef.current?.children[gridIdx]?.scrollIntoView({ block: 'nearest' })
  }, [zone, gridIdx])

  const detailSeasons = detail?.info?.seasons ?? []
  const season = detailSeasons[Math.min(seasonIdx, Math.max(0, detailSeasons.length - 1))] ?? []
  const seasonLabel = (idx: number): string => {
    const n = detailSeasons[idx]?.[0]?.season ?? idx + 1
    return n === 0 ? 'Especiais' : `Temporada ${n}`
  }

  const playEpisodeAt = useCallback(
    (idx: number) => {
      const d = detail
      const eps = detailSeasons[Math.min(seasonIdx, detailSeasons.length - 1)]
      const ep = eps?.[Math.min(idx, eps.length - 1)]
      if (!d || !ep) return
      onPlayEpisode({
        type: 'episode',
        id: ep.id,
        name: `${d.series.name} — T${String(ep.season).padStart(2, '0')}E${String(ep.num).padStart(2, '0')}`,
        categoryLabel: 'Séries',
        poster: ep.image ?? d.series.poster,
        ext: ep.ext,
      })
    },
    [detail, detailSeasons, seasonIdx, onPlayEpisode]
  )

  const hasMore = list.items.length < list.total
  const len = list.items.length

  /* ---------------- navegação por teclado (D-pad) ---------------- */
  const handleKey = useCallback(
    (e: KeyboardEvent): boolean => {
      const key = e.key
      const up = key === 'ArrowUp' || e.keyCode === 38
      const down = key === 'ArrowDown' || e.keyCode === 40
      const left = key === 'ArrowLeft' || e.keyCode === 37
      const right = key === 'ArrowRight' || e.keyCode === 39
      const ok = key === 'Enter' || e.keyCode === 13
      if (!up && !down && !left && !right && !ok) return false

      /* ------- página da série aberta ------- */
      if (detail) {
        if (!detail.info) return true // carregando/erro: só mouse
        const epsLen = season.length
        if (zone === 'seasons') {
          if (left || right) {
            const next = Math.min(detailSeasons.length - 1, Math.max(0, seasonIdx + (right ? 1 : -1)))
            setSeasonIdx(next)
            setEpIdx(0)
            e.preventDefault()
            return true
          }
          if (down) {
            setZone('episodes')
            e.preventDefault()
            return true
          }
          if (up) {
            setZone('categories')
            e.preventDefault()
            return true
          }
          return true
        }
        if (zone === 'episodes') {
          if (up || down) {
            setEpIdx((i) => Math.min(Math.max(0, epsLen - 1), Math.max(0, i + (down ? 1 : -1))))
            e.preventDefault()
            return true
          }
          if (ok) {
            playEpisodeAt(epIdx)
            e.preventDefault()
            return true
          }
          if (left) {
            setZone('seasons')
            e.preventDefault()
            return true
          }
          if (right) {
            setZone('categories')
            e.preventDefault()
            return true
          }
          return true
        }
        // detail + zone categories: navega categorias; → volta para episódios
        const totalCats = 1 + categories.length
        if (up || down) {
          const next = Math.min(totalCats - 1, Math.max(0, catIdx + (down ? 1 : -1)))
          setCatIdx(next)
          setCategory(next === 0 ? 'all' : categories[next - 1]?.id ?? 'all')
          setGridIdx(0)
          e.preventDefault()
          return true
        }
        if (right) {
          setZone('episodes')
          e.preventDefault()
          return true
        }
        if (left) {
          onRailFocus()
          e.preventDefault()
          return true
        }
        return true
      }

      /* ------- grade de séries (idêntica aos filmes) ------- */
      if (zone === 'categories') {
        const totalCats = 1 + categories.length
        if (up || down) {
          const next = Math.min(totalCats - 1, Math.max(0, catIdx + (down ? 1 : -1)))
          setCatIdx(next)
          setCategory(next === 0 ? 'all' : categories[next - 1]?.id ?? 'all')
          setGridIdx(0)
          e.preventDefault()
          return true
        }
        if (right) {
          setZone('grid')
          e.preventDefault()
          return true
        }
        if (left) {
          onRailFocus()
          e.preventDefault()
          return true
        }
        return true
      }

      if (zone === 'more') {
        if (up) {
          setZone('grid')
          setGridIdx(Math.max(0, len - 1))
          e.preventDefault()
          return true
        }
        if (ok) {
          list.loadMore()
          e.preventDefault()
          return true
        }
        if (left) {
          setZone('categories')
          e.preventDefault()
          return true
        }
        return true
      }

      // zone === 'grid'
      if (len === 0) return true
      if (left) {
        if (gridIdx > 0) setGridIdx((i) => Math.max(0, i - 1))
        else setZone('categories')
        e.preventDefault()
        return true
      }
      if (right) {
        setGridIdx((i) => Math.min(len - 1, i + 1))
        e.preventDefault()
        return true
      }
      if (up || down) {
        const next = gridIdx + (down ? 1 : -1) * cols
        if (next < 0) setZone('categories')
        else if (next >= len) {
          if (hasMore) setZone('more')
        } else setGridIdx(next)
        e.preventDefault()
        return true
      }
      if (ok) {
        const item = list.items[Math.min(gridIdx, len - 1)]
        if (item && item.kind === 'series') openSeries(item)
        e.preventDefault()
        return true
      }
      return true
    },
    [
      detail,
      zone,
      catIdx,
      categories,
      gridIdx,
      cols,
      len,
      hasMore,
      list,
      season.length,
      seasonIdx,
      detailSeasons.length,
      epIdx,
      playEpisodeAt,
      openSeries,
      onRailFocus,
    ]
  )

  useImperativeHandle(
    ref,
    () => ({
      handleKey,
      back: () => {
        if (detail) {
          setDetail(null)
          setZone('grid')
          return true
        }
        return false
      },
    }),
    [handleKey, detail]
  )

  /* ---------------- render ---------------- */
  const items = list.items

  return (
    <div className="flex h-full min-h-0 w-full">
      <VodSidebar
        title="Séries"
        icon={MonitorPlay}
        mode="series"
        categories={categories}
        totalCount={catalogTotal}
        category={category}
        onCategoryChange={changeCategory}
        query={queryInput}
        onQueryChange={setQueryInput}
        focusIdx={catIdx}
        focused={zone === 'categories'}
        userLabel={userLabel}
        isAdmin={isAdmin}
        onLogout={onLogout}
        onOpenAdmin={onOpenAdmin}
        sourceError={catsError}
      />

      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#181433]">
        {/* Mobile: busca */}
        <div className="flex items-center gap-2 border-b border-white/10 p-2 md:hidden">
          {detail && (
            <button
              type="button"
              onClick={() => {
                setDetail(null)
                setZone('grid')
              }}
              aria-label="Voltar para as séries"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-white/10 bg-white/5 text-zinc-300"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <input
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Buscar séries…"
            aria-label="Buscar séries"
            className="h-8 min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-3 text-[13px] text-zinc-100 placeholder:text-zinc-600"
          />
        </div>
        {(catsError || (list.source && !list.source.ok)) && (
          <SourceWarning error={catsError ?? list.source?.error ?? 'Fonte temporariamente indisponível.'} />
        )}
        {!detail && (
          <VodChips
            categories={categories}
            totalCount={catalogTotal}
            category={category}
            onCategoryChange={(id) => changeCategory(id)}
          />
        )}

        {/* ---------- PÁGINA DA SÉRIE (temporadas/episódios) ---------- */}
        {detail ? (
          <div className="guide-scroll min-h-0 flex-1 overflow-y-auto">
            <div className="relative">
              {detail.info?.backdrop && (
                <div
                  className="absolute inset-x-0 top-0 h-40 bg-cover bg-center opacity-30"
                  style={{ backgroundImage: `url(${detail.info.backdrop})` }}
                  aria-hidden="true"
                />
              )}
              <div className="relative flex gap-4 bg-gradient-to-b from-transparent to-[#181433] p-4">
                <span className="hidden h-40 w-27 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#1b1740] sm:block" style={{ aspectRatio: '2 / 3' }}>
                  {detail.series.poster ? (
                    <img src={detail.series.poster} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="grid h-full w-full place-items-center text-xl font-extrabold text-violet-300/70">
                      {initialsFor(detail.series.name)}
                    </span>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-bold leading-tight text-white">{detail.series.name}</h2>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-zinc-400">
                    {detail.info?.releaseDate && <span>{detail.info.releaseDate.slice(0, 4)}</span>}
                    {detail.info?.genre && <span className="truncate">{detail.info.genre}</span>}
                    {detail.info?.rating != null && <span>★ {detail.info.rating.toFixed(1)}</span>}
                    <span>
                      {detailSeasons.length} temporada{detailSeasons.length === 1 ? '' : 's'}
                    </span>
                  </p>
                  {detail.info?.plot && (
                    <p className="mt-2 line-clamp-3 max-w-2xl text-[12.5px] leading-5 text-zinc-400">
                      {detail.info.plot}
                    </p>
                  )}
                  {detail.loading && (
                    <p className="mt-2 flex items-center gap-2 text-[12px] text-zinc-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Carregando episódios…
                    </p>
                  )}
                  {detail.error && (
                    <p className="mt-2 text-[12.5px] text-amber-300/90">{detail.error}</p>
                  )}
                </div>
              </div>
            </div>

            {/* Abas de temporadas */}
            {detail.info && detailSeasons.length > 0 && (
              <>
                <div
                  ref={seasonsRef}
                  className="flex gap-1.5 overflow-x-auto border-b border-white/10 px-4 pb-2"
                  role="tablist"
                  aria-label="Temporadas"
                >
                  {detailSeasons.map((_, idx) => {
                    const active = idx === seasonIdx
                    const isFocused = zone === 'seasons' && idx === seasonIdx
                    return (
                      <button
                        key={idx}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setSeasonIdx(idx)
                          setEpIdx(0)
                          setZone('episodes')
                        }}
                        className={`shrink-0 rounded-full border px-3 py-1 text-[12px] font-medium ${
                          isFocused
                            ? 'border-white bg-white/15 text-white outline outline-2 outline-offset-[-2px] outline-white'
                            : active
                              ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                              : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        {seasonLabel(idx)}
                      </button>
                    )
                  })}
                </div>

                {/* Episódios */}
                <ul
                  ref={epsRef}
                  className="min-h-0 flex-1 overflow-y-auto guide-scroll pb-8"
                  role="listbox"
                  aria-label="Episódios"
                >
                  {season.map((ep, idx) => {
                    const isFocused = zone === 'episodes' && idx === epIdx
                    const playing = playingVodId === `vod-ep-${ep.id}`
                    return (
                      <li key={ep.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={isFocused}
                          onClick={() => playEpisodeAt(idx)}
                          className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                            isFocused
                              ? 'bg-white/10 outline outline-2 outline-offset-[-2px] outline-white'
                              : 'hover:bg-white/5'
                          }`}
                        >
                          <span className="w-9 shrink-0 text-center text-[13px] font-bold tabular-nums text-zinc-500">
                            {ep.num}
                          </span>
                          <span
                            className="relative w-28 shrink-0 overflow-hidden rounded-md border border-white/10 bg-black/40"
                            style={{ aspectRatio: '16 / 9' }}
                          >
                            {ep.image ? (
                              <img src={ep.image} alt="" loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              <span className="grid h-full w-full place-items-center text-zinc-600">
                                <Play className="h-4 w-4" aria-hidden="true" />
                              </span>
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block truncate text-[13.5px] font-semibold ${
                                playing ? 'text-violet-300' : 'text-zinc-100'
                              }`}
                            >
                              T{String(ep.season).padStart(2, '0')}E{String(ep.num).padStart(2, '0')} ·{' '}
                              {ep.title}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-zinc-500">
                              {[ep.duration, ep.plot].filter(Boolean).join(' · ') || 'Episódio'}
                            </span>
                          </span>
                          {playing && (
                            <span className="shrink-0 rounded bg-violet-500/20 px-1.5 py-0.5 text-[9px] font-bold text-violet-300">
                              ASSISTINDO
                            </span>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </div>
        ) : (
          /* ---------- GRADE DE SÉRIES ---------- */
          <>
            <header className="flex items-baseline gap-2 px-4 pb-2 pt-3">
              <h2 className="text-[15px] font-bold text-white">Séries</h2>
              <p className="truncate text-[11.5px] text-zinc-500">
                {list.loading
                  ? 'Carregando…'
                  : `${list.total.toLocaleString('pt-BR')} títulos${query ? ` · busca “${query}”` : ''}`}
              </p>
            </header>

            <div className="guide-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-6">
              {list.loading && items.length === 0 ? (
                <GridSkeleton count={compact ? 8 : 18} />
              ) : list.error && items.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
                  <p className="text-sm text-zinc-400">{list.error}</p>
                  <button
                    type="button"
                    onClick={list.reload}
                    className="rounded-lg border border-violet-400/40 bg-violet-500/20 px-4 py-2 text-[13px] font-semibold text-violet-100 hover:bg-violet-500/30"
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : items.length === 0 ? (
                <EmptyState query={query} label="Séries" />
              ) : (
                <>
                  <div
                    ref={gridRef}
                    className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
                  >
                    {items.map((item, idx) =>
                      item.kind === 'series' ? (
                        <PosterCard
                          key={item.id}
                          item={item}
                          focused={zone === 'grid' && gridIdx === idx}
                          onSelect={openSeries}
                          nowPlaying={false}
                        />
                      ) : null
                    )}
                  </div>
                  {hasMore && (
                    <div className="mt-6 flex justify-center">
                      <button
                        type="button"
                        onClick={list.loadMore}
                        disabled={list.loadingMore}
                        className={`rounded-full border px-5 py-2 text-[13px] font-semibold transition-colors ${
                          zone === 'more'
                            ? 'border-white bg-white/20 text-white outline outline-2 outline-offset-[-2px] outline-white'
                            : 'border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10'
                        } disabled:opacity-60`}
                      >
                        {list.loadingMore ? 'Carregando…' : 'Carregar mais'}
                      </button>
                    </div>
                  )}
                  <p className="mt-4 text-center text-[10.5px] text-zinc-600">
                    Exibindo {items.length.toLocaleString('pt-BR')} de{' '}
                    {list.total.toLocaleString('pt-BR')} séries
                  </p>
                </>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
})
