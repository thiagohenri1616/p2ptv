'use client'

/**
 * IconRail — menu de ícones à ESQUERDA do menu de categorias.
 * Somente ícones: TV (transmissões ao vivo), Filmes e Séries.
 *
 * Presentacional: foco/ativação controlados pelo tv-app (D-pad + mouse).
 */

import { Clapperboard, MonitorPlay, Tv } from 'lucide-react'

export type AppMode = 'tv' | 'movies' | 'series'

export interface RailItem {
  id: AppMode
  label: string
  icon: typeof Tv
}

export const RAIL_ITEMS: RailItem[] = [
  { id: 'tv', label: 'TV', icon: Tv },
  { id: 'movies', label: 'Filmes', icon: Clapperboard },
  { id: 'series', label: 'Séries', icon: MonitorPlay },
]

interface IconRailProps {
  mode: AppMode
  /** Índice em foco (navegação por D-pad). */
  focusIdx: number
  focused: boolean
  onActivate: (mode: AppMode) => void
}

export function IconRail({ mode, focusIdx, focused, onActivate }: IconRailProps) {
  return (
    <nav
      aria-label="Seções"
      className="flex h-full w-12 shrink-0 flex-col items-center gap-1 border-r border-white/10 bg-[#0e0b20] py-2 md:w-16 md:py-3"
    >
      {RAIL_ITEMS.map((item, idx) => {
        const Icon = item.icon
        const active = mode === item.id
        const isFocused = focused && focusIdx === idx
        return (
          <button
            key={item.id}
            type="button"
            title={item.label}
            aria-label={item.label}
            aria-current={active ? 'page' : undefined}
            onClick={() => onActivate(item.id)}
            className={`group relative grid h-10 w-10 place-items-center rounded-xl transition-colors md:h-12 md:w-12 ${
              isFocused
                ? 'bg-white/15 outline outline-2 outline-offset-[-2px] outline-white'
                : active
                  ? 'bg-violet-500/25 text-violet-200'
                  : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-300'
            }`}
          >
            <Icon className="h-5 w-5 md:h-6 md:w-6" aria-hidden="true" />
            {active && !isFocused && (
              <span
                className="absolute -left-2 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-violet-400"
                aria-hidden="true"
              />
            )}
            <span className="pointer-events-none absolute left-full z-40 ml-2 hidden whitespace-nowrap rounded-md border border-white/10 bg-black/90 px-2 py-1 text-[11px] text-zinc-200 group-hover:block">
              {item.label}
            </span>
          </button>
        )
      })}
    </nav>
  )
}
