'use client'

/**
 * PosterGrid — grade de pôsteres estilo Prime Video, VIRTUALIZADA
 * (suporta dezenas de milhares de itens) com foco navegável por
 * controle remoto/teclado (estado controlado pelo pai).
 *
 * O pai (CatalogView) cuida do teclado e chama os métodos imperativos:
 *  - moveByItems(±1)  → esquerda/direita (com wrap)
 *  - moveByColumns(±1)→ cima/baixo
 *  - getColumns()     → nº de colunas (para decidir "← sai da grade")
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Clapperboard, Star } from 'lucide-react'

export interface CatalogItem {
  key: string
  title: string
  imageUrl: string | null
  rating: string | null
  /** Categoria do item (para contagens/filtro do menu lateral). */
  categoryId: string
}

export interface PosterGridHandle {
  moveByItems: (delta: number) => void
  moveByColumns: (delta: number) => void
  getColumns: () => number
}

interface PosterGridProps {
  items: CatalogItem[]
  focusIdx: number
  onFocusedIndexChange: (idx: number) => void
  /** Zone em foco (grade vs. categorias) — controla o anel de foco. */
  focused: boolean
  onOpen: (item: CatalogItem, idx: number) => void
}

const GAP = 12
const MIN_CARD_W = 148
const META_H = 40 // título + nota sob o pôster

export const PosterGrid = forwardRef<PosterGridHandle, PosterGridProps>(function PosterGrid(
  { items, focusIdx, onFocusedIndexChange, focused, onOpen },
  ref
) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(960)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewH, setViewH] = useState(640)
  const [broken, setBroken] = useState<Record<string, true>>({})

  const cols = Math.max(2, Math.min(14, Math.floor((width + GAP) / (MIN_CARD_W + GAP))))
  const cardW = Math.floor((width - (cols - 1) * GAP) / cols)
  const cardH = Math.round(cardW * 1.5)
  const rowH = cardH + META_H + GAP

  const measure = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setWidth(el.clientWidth)
    setViewH(el.clientHeight)
  }, [])

  useEffect(() => {
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure])

  // Reset da rolagem quando a lista muda (categoria/busca) — o evento de
  // scroll disparado pela atribuição atualiza o estado da janela virtual
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = 0
  }, [items])

  // Mantém o card focado visível (quando a grade está em foco)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const row = Math.floor(focusIdx / cols)
    const top = row * rowH
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + rowH > el.scrollTop + el.clientHeight) {
      el.scrollTop = top + rowH - el.clientHeight
    }
  }, [focusIdx, cols, rowH])

  useEffect(() => {
    if (!focused) return
    const el = scrollRef.current
    if (!el) return
    // Garante que o card em foco está dentro da área visível
    const row = Math.floor(focusIdx / cols)
    const top = row * rowH
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + rowH > el.scrollTop + el.clientHeight) {
      el.scrollTop = top + rowH - el.clientHeight
    }
  }, [focused, focusIdx, cols, rowH])

  useImperativeHandle(
    ref,
    () => ({
      moveByItems: (delta: number) => {
        if (items.length === 0) return
        const idx = (focusIdx + delta + items.length) % items.length
        onFocusedIndexChange(idx)
      },
      moveByColumns: (delta: number) => {
        if (items.length === 0) return
        const next = focusIdx + delta * cols
        const idx = Math.min(items.length - 1, Math.max(0, next))
        onFocusedIndexChange(idx)
      },
      getColumns: () => cols,
    }),
    [cols, focusIdx, items.length, onFocusedIndexChange]
  )

  // Janela virtual de linhas (±2 de folga)
  const startRow = Math.max(0, Math.floor(scrollTop / rowH) - 2)
  const endRow = Math.min(Math.ceil(items.length / cols), Math.ceil((scrollTop + viewH) / rowH) + 2)
  const cells: Array<{ item: CatalogItem; idx: number }> = []
  for (let row = startRow; row < endRow; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col
      const item = items[idx]
      if (item) cells.push({ item, idx })
    }
  }

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-4 sm:px-6"
      role="listbox"
      aria-label="Catálogo"
    >
      <div style={{ height: Math.ceil(items.length / cols) * rowH, position: 'relative' }}>
        {cells.map(({ item, idx }) => {
          const isFocused = focused && idx === focusIdx
          return (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={isFocused}
              onClick={() => onOpen(item, idx)}
              style={{
                position: 'absolute',
                top: Math.floor(idx / cols) * rowH,
                left: (idx % cols) * (cardW + GAP),
                width: cardW,
              }}
              className={`group text-left transition-transform ${
                isFocused ? 'z-10 scale-[1.04]' : 'hover:scale-[1.02]'
              }`}
            >
              <span
                className={`relative block overflow-hidden rounded-xl border bg-[#1b1738] shadow-lg transition-colors ${
                  isFocused ? 'border-white ring-2 ring-white' : 'border-white/10'
                }`}
                style={{ height: cardH }}
              >
                {item.imageUrl && !broken[item.key] ? (
                  <img
                    src={item.imageUrl}
                    alt={`Capa de ${item.title}`}
                    loading="lazy"
                    className="h-full w-full object-cover"
                    onError={() => setBroken((prev) => ({ ...prev, [item.key]: true }))}
                  />
                ) : (
                  <span className="grid h-full w-full place-items-center">
                    <Clapperboard className="h-8 w-8 text-zinc-700" aria-hidden="true" />
                  </span>
                )}
                {item.rating && (
                  <span className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur">
                    <Star className="h-3 w-3 fill-amber-300" aria-hidden="true" />
                    {item.rating}
                  </span>
                )}
              </span>
              <span className="mt-1.5 block px-0.5">
                <span
                  className={`line-clamp-2 text-[12px] leading-4 ${
                    isFocused ? 'font-semibold text-white' : 'text-zinc-300'
                  }`}
                >
                  {item.title}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
})
