'use client'

/**
 * MoviesView — página de FILMES estilo Prime Video: categorias na sidebar
 * (desktop) e grade de pôsteres "um ao lado do outro", com busca, contador
 * e "Carregar mais". Enter/click abre o player VOD (mp4 via /api/vod).
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Clapperboard } from 'lucide-react'

import type { VodMovie } from '@/lib/vod-types'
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

interface MoviesViewProps {
  compact: boolean
  userLabel: string
  isAdmin: boolean
  onLogout: () => void
  onOpenAdmin: () => void
  /** ← na sidebar entrega o foco para a rail de ícones. */
  onRailFocus: () => void
  onPlayMovie: (movie: VodMovie) => void
  /** Id do filme em reprodução ('vod-movie-<id>') para o selo ASSISTINDO. */
  playingVodId: string | null
}

export const MoviesView = forwardRef<VodViewHandle, MoviesViewProps>(function MoviesView(
  { compact, userLabel, isAdmin, onLogout, onOpenAdmin, onRailFocus, onPlayMovie, playingVodId },
  ref
) {
  const { categories, total: catalogTotal, error: catsError } = useVodCategories('movies')
  const [category, setCategory] = useState('all')
  const [queryInput, setQueryInput] = useState('')
  const query = useDebounced(queryInput, 400)
  const list = useVodList('movies', category, query)
  const cols = useGridCols()

  /* foco */
  const [zone, setZone] = useState<VodZone>('grid')
  const [catIdx, setCatIdx] = useState(0)
  const [gridIdx, setGridIdx] = useState(0)

  const gridRef = useRef<HTMLDivElement | null>(null)
  const moreRef = useRef<HTMLButtonElement | null>(null)

  /* Mantém o card em foco visível */
  useEffect(() => {
    if (zone !== 'grid') return
    gridRef.current?.children[gridIdx]?.scrollIntoView({ block: 'nearest' })
  }, [zone, gridIdx])
  useEffect(() => {
    if (zone === 'more') moreRef.current?.scrollIntoView({ block: 'nearest' })
  }, [zone])

  const changeCategory = useCallback((id: string, idx?: number) => {
    setCategory(id)
    setGridIdx(0)
    if (typeof idx === 'number') setCatIdx(idx)
  }, [])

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
          setZone(len > 0 ? 'grid' : 'categories')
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
        if (next < 0) {
          setZone('categories')
        } else if (next >= len) {
          if (hasMore) setZone('more')
        } else {
          setGridIdx(next)
        }
        e.preventDefault()
        return true
      }
      if (ok) {
        const item = list.items[Math.min(gridIdx, len - 1)]
        if (item && item.kind === 'movie') onPlayMovie(item)
        e.preventDefault()
        return true
      }
      return true
    },
    [zone, catIdx, categories, gridIdx, cols, len, hasMore, list, onPlayMovie, onRailFocus]
  )

  useImperativeHandle(
    ref,
    () => ({
      handleKey,
      back: () => false, // filmes não têm página interna — Voltar troca de seção no tv-app
    }),
    [handleKey]
  )

  /* ---------------- render ---------------- */
  const items = list.items

  return (
    <div className="flex h-full min-h-0 w-full">
      <VodSidebar
        title="Filmes"
        icon={Clapperboard}
        mode="movies"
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
          <input
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Buscar filmes…"
            aria-label="Buscar filmes"
            className="h-8 min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-3 text-[13px] text-zinc-100 placeholder:text-zinc-600"
          />
        </div>
        {(catsError || list.source && !list.source.ok) && (
          <SourceWarning error={catsError ?? list.source?.error ?? 'Fonte temporariamente indisponível.'} />
        )}
        <VodChips
          categories={categories}
          totalCount={catalogTotal}
          category={category}
          onCategoryChange={(id) => changeCategory(id)}
        />

        <header className="flex items-baseline gap-2 px-4 pb-2 pt-3">
          <h2 className="text-[15px] font-bold text-white">Filmes</h2>
          <p className="truncate text-[11.5px] text-zinc-500">
            {list.loading
              ? 'Carregando…'
              : `${list.total.toLocaleString('pt-BR')} títulos${
                  query ? ` · busca “${query}”` : ''
                }`}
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
            <EmptyState query={query} label="Filmes" />
          ) : (
            <>
              <div
                ref={gridRef}
                className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
              >
                {items.map((item, idx) =>
                  item.kind === 'movie' ? (
                    <PosterCard
                      key={item.id}
                      item={item}
                      focused={zone === 'grid' && gridIdx === idx}
                      onSelect={onPlayMovie}
                      nowPlaying={playingVodId === `vod-movie-${item.id}`}
                    />
                  ) : null
                )}
              </div>
              {hasMore && (
                <div className="mt-6 flex justify-center">
                  <button
                    ref={moreRef}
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
                {list.total.toLocaleString('pt-BR')} filmes
              </p>
            </>
          )}
        </div>
      </section>
    </div>
  )
})
