'use client'

/**
 * CatalogView — página de catálogo VOD (Filmes ou Séries) no estilo
 * Prime Video: menu de CATEGORIAS à esquerda + grade de pôsteres ao lado.
 *
 * Navegação híbrida: controle remoto/teclado (zonas categorias ↔ grade),
 * mouse e touch. A tecla Voltar (Esc/Backspace/controle) sai para o hub
 * quando estiver nas categorias, ou volta o foco para elas quando estiver
 * na grade.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Clapperboard, Film, Loader2, LogOut, RefreshCw, Search, Tv } from 'lucide-react'
import { useRouter } from 'next/navigation'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AppRail,
  MobileSectionNav,
  RAIL_ITEMS,
  type RailItem,
  type RailSection,
} from '@/components/nav/app-rail'
import {
  PosterGrid,
  type CatalogItem,
  type PosterGridHandle,
} from '@/components/vod/poster-grid'

type Zone = 'rail' | 'categories' | 'grid'

export interface CatalogViewProps {
  title: string
  icon: 'movies' | 'series'
  categories: Array<{ id: string; name: string }>
  /** Lista COMPLETA (não filtrada) de itens do catálogo. */
  items: CatalogItem[]
  loading: boolean
  error: string | null
  onOpen: (item: CatalogItem) => void
  onLogout: () => void
  onRetry: () => void
  /** Conta do painel próprio (e-mail/nome) exibida no menu. */
  accountLabel: string
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

export function CatalogView({
  title,
  icon,
  categories,
  items,
  loading,
  error,
  onOpen,
  onLogout,
  onRetry,
  accountLabel,
}: CatalogViewProps) {
  const router = useRouter()
  const gridRef = useRef<PosterGridHandle | null>(null)
  const [category, setCategory] = useState('all')
  const [categoryIdx, setCategoryIdx] = useState(0)
  const [query, setQuery] = useState('')
  const [zone, setZone] = useState<Zone>('grid')
  const [focusIdx, setFocusIdx] = useState(0)
  const [railIdx, setRailIdx] = useState(0)

  const section: RailSection = icon === 'movies' ? 'movies' : 'series'
  const activeRailIdx = Math.max(
    0,
    RAIL_ITEMS.findIndex((i) => i.id === section)
  )

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of items) {
      map.set(item.categoryId, (map.get(item.categoryId) ?? 0) + 1)
    }
    return map
  }, [items])

  const catItems = useMemo(
    () => [
      { id: 'all', name: 'Todos', count: items.length },
      ...categories.map((c) => ({
        id: c.id,
        name: c.name,
        count: counts.get(c.id) ?? 0,
      })),
    ],
    [categories, counts, items.length]
  )

  const filtered = useMemo(() => {
    const q = normalizeText(query)
    return items.filter(
      (it) => (category === 'all' || it.categoryId === category) && (!q || normalizeText(it.title).includes(q))
    )
  }, [category, items, query])

  const applyCategory = useCallback(
    (idx: number) => {
      const item = catItems[Math.min(idx, catItems.length - 1)]
      if (!item) return
      setCategoryIdx(idx)
      setCategory(item.id)
      setFocusIdx(0)
    },
    [catItems]
  )

  // Foco não pode passar do fim da lista filtrada (clamp em render — sem efeito)
  const clampedFocus = Math.min(focusIdx, Math.max(0, filtered.length - 1))

  /* ---------------- navegação por teclado/controle ---------------- */

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        if (e.key === 'Escape') target.blur()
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

      if (isBack) {
        e.preventDefault()
        if (zone === 'grid') setZone('categories')
        else router.push('/')
        return
      }

      // Trilha de seções (TV / Filmes / Séries) — canto esquerdo
      if (zone === 'rail') {
        if (isUp) {
          setRailIdx((i) => Math.max(0, i - 1))
          e.preventDefault()
        } else if (isDown) {
          setRailIdx((i) => Math.min(RAIL_ITEMS.length - 1, i + 1))
          e.preventDefault()
        } else if (isRight) {
          setZone('categories')
          e.preventDefault()
        } else if (isOk) {
          const item: RailItem | undefined = RAIL_ITEMS[railIdx]
          if (item) router.push(item.href)
          e.preventDefault()
        }
        return
      }

      if (zone === 'categories') {
        if (isUp) {
          applyCategory(Math.max(0, categoryIdx - 1))
          e.preventDefault()
        } else if (isDown) {
          applyCategory(Math.min(catItems.length - 1, categoryIdx + 1))
          e.preventDefault()
        } else if (isLeft) {
          setRailIdx(activeRailIdx)
          setZone('rail')
          e.preventDefault()
        } else if (isRight) {
          setZone('grid')
          e.preventDefault()
        } else if (isOk) {
          setZone('grid')
          e.preventDefault()
        }
        return
      }

      // zone === 'grid'
      if (isLeft) {
        const cols = gridRef.current?.getColumns() ?? 6
        const col = clampedFocus % cols
        if (col === 0) setZone('categories')
        else gridRef.current?.moveByItems(-1)
        e.preventDefault()
      } else if (isRight) {
        gridRef.current?.moveByItems(1)
        e.preventDefault()
      } else if (isUp) {
        gridRef.current?.moveByColumns(-1)
        e.preventDefault()
      } else if (isDown) {
        gridRef.current?.moveByColumns(1)
        e.preventDefault()
      } else if (isOk) {
        const item = filtered[clampedFocus]
        if (item) onOpen(item)
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeRailIdx, applyCategory, catItems.length, categoryIdx, filtered, clampedFocus, onOpen, railIdx, router, zone])

  const Icon = icon === 'movies' ? Clapperboard : Film

  return (
    <div className="fixed inset-0 flex select-none overflow-hidden bg-[#131028] text-zinc-100">
      {/* ── Trilha de seções: TV / Filmes / Séries ───────────────────── */}
      <AppRail
        active={section}
        focused={zone === 'rail'}
        focusIdx={railIdx}
        onNavigate={(item) => router.push(item.href)}
        onLogout={onLogout}
      />

      {/* ── Categorias (menu lateral esquerdo) ─────────────────────── */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-white/10 bg-[#14112b] md:flex">
        <div className="flex items-center gap-2 border-b border-white/10 px-3 py-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-violet-400/30 bg-violet-500/15">
            <Icon className="h-4 w-4 text-violet-300" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-bold text-white">P2P TV</p>
            <p className="truncate text-[10px] text-zinc-500">{accountLabel}</p>
          </div>
        </div>

        <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Categorias
        </p>
        <ul
          className="min-h-0 flex-1 overflow-y-auto pb-3"
          role="listbox"
          aria-label={`Categorias de ${title.toLowerCase()}`}
        >
          {catItems.map((item, idx) => {
            const active = category === item.id
            const focusedCat = zone === 'categories' && categoryIdx === idx
            return (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    applyCategory(idx)
                    setZone('grid')
                  }}
                  className={`flex w-full items-center px-3 py-2 text-left text-[13px] transition-colors ${
                    focusedCat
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
      </aside>

      {/* ── Catálogo ─────────────────────────────────────────────── */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-white/10 bg-[#181433] px-3 py-2.5 sm:px-4">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-violet-400/30 bg-violet-500/15">
            <Icon className="h-4 w-4 text-violet-300" aria-hidden="true" />
          </span>
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-bold text-white sm:text-base">
            {title}
          </h1>
          <div className="relative w-40 sm:w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Buscar ${title.toLowerCase()}…`}
              aria-label={`Buscar ${title.toLowerCase()}`}
              className="h-8 border-white/10 bg-black/30 pl-8 text-[13px] text-zinc-100 placeholder:text-zinc-600"
            />
          </div>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sair da conta"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10 md:hidden"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {/* Pílulas de seções TV / Filmes / Séries (mobile) */}
        <MobileSectionNav active={section} />

        {/* Chips de categorias (mobile) */}
        <div
          className="flex gap-1.5 overflow-x-auto border-b border-white/10 bg-[#181433] p-2 md:hidden"
          role="tablist"
          aria-label={`Categorias de ${title.toLowerCase()}`}
        >
          {catItems.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={category === item.id}
              onClick={() => applyCategory(catItems.indexOf(item))}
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

        <div className="flex items-center justify-between px-4 pt-2 text-[11px] text-zinc-500 sm:px-6">
          <span>
            {filtered.length.toLocaleString('pt-BR')} {filtered.length === 1 ? 'item' : 'itens'}
          </span>
          <span className="hidden md:inline" aria-hidden="true">
            {zone === 'grid'
              ? 'Enter: abrir · ←: categorias'
              : zone === 'rail'
                ? '↑↓: seções · OK: abrir · →: voltar'
                : '↑↓: navegar · →: catálogo'}
          </span>
        </div>

        {loading ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-violet-400" aria-hidden="true" />
            <p className="text-sm text-zinc-400">
              Carregando {title.toLowerCase()} do servidor…
            </p>
          </div>
        ) : error ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="max-w-md text-sm text-red-300">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="border-white/20 bg-white/10 text-zinc-100 hover:bg-white/20"
              onClick={onRetry}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Tentar novamente
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <Tv className="h-8 w-8 text-zinc-700" aria-hidden="true" />
            <p className="text-sm text-zinc-400">Nenhum item encontrado.</p>
          </div>
        ) : (
          <PosterGrid
            ref={gridRef}
            items={filtered}
            focusIdx={clampedFocus}
            onFocusedIndexChange={setFocusIdx}
            focused={zone === 'grid'}
            onOpen={(item) => onOpen(item)}
          />
        )}
      </section>
    </div>
  )
}
