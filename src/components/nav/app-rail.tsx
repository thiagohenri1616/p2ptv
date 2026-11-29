'use client'

/**
 * Menu de SEÇÕES com ícones (TV / Filmes / Séries) no canto esquerdo da
 * página — presente em todas as telas principais do app.
 *
 *  - AppRail: trilha vertical de ícones (desktop/TV, ≥ md);
 *  - MobileSectionNav: pílulas horizontais equivalentes (< md).
 *
 * Navegação híbrida: clique/toque direto; via controle remoto o foco é
 * controlado pela tela pai (zona "rail"): ↑↓ navega, OK abre, → volta.
 */

import { Clapperboard, ListVideo, LogOut, Play, Tv } from 'lucide-react'
import { useRouter } from 'next/navigation'

export type RailSection = 'tv' | 'movies' | 'series'

interface RailItem {
  id: RailSection
  label: string
  href: string
}

export const RAIL_ITEMS: RailItem[] = [
  { id: 'tv', label: 'TV', href: '/' },
  { id: 'movies', label: 'Filmes', href: '/filmes' },
  { id: 'series', label: 'Séries', href: '/series' },
]

const SECTION_ICONS: Record<RailSection, typeof Tv> = {
  tv: Tv,
  movies: Clapperboard,
  series: ListVideo,
}

interface AppRailProps {
  /** Seção atual (destaque do item ativo). */
  active: RailSection
  /** Foco via controle remoto (zona "rail" da tela pai). */
  focused?: boolean
  focusIdx?: number
  /** OK no controle/click — pai decide navegar. */
  onNavigate?: (item: RailItem) => void
  /** Botão de sair no pé da trilha (opcional). */
  onLogout?: () => void
  /** Sobre o vídeo (overlay) → fundo translúcido. */
  overlay?: boolean
}

export function AppRail({
  active,
  focused = false,
  focusIdx = 0,
  onNavigate,
  onLogout,
  overlay = false,
}: AppRailProps) {
  const router = useRouter()

  const open = (item: RailItem) => {
    if (onNavigate) onNavigate(item)
    else router.push(item.href)
  }

  return (
    <nav
      aria-label="Seções do aplicativo"
      className={`hidden h-full w-16 shrink-0 select-none flex-col items-center border-r border-white/10 py-3 md:flex ${
        overlay ? 'bg-[#0f0d22]/95 backdrop-blur-md' : 'bg-[#0f0d22]'
      }`}
    >
      {/* Marca */}
      <span
        className="mb-3 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-violet-400/30 bg-violet-500/15"
        aria-hidden="true"
      >
        <Play className="h-4 w-4 fill-violet-300 text-violet-300" />
      </span>

      <ul className="flex min-h-0 flex-1 flex-col items-center gap-1.5" role="list">
        {RAIL_ITEMS.map((item, idx) => {
          const Icon = SECTION_ICONS[item.id]
          const isActive = active === item.id
          const isFocused = focused && focusIdx === idx
          return (
            <li key={item.id}>
              <button
                type="button"
                title={item.label}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => open(item)}
                className={`relative grid h-14 w-14 place-items-center gap-0.5 rounded-xl outline-offset-[-2px] transition-colors ${
                  isFocused
                    ? 'bg-white/15 outline outline-2 outline-white'
                    : isActive
                      ? 'text-violet-300 hover:bg-white/5'
                      : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-300'
                }`}
              >
                {isActive && (
                  <span
                    className="absolute -left-3 h-7 w-0.5 rounded-r bg-violet-400"
                    aria-hidden="true"
                  />
                )}
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="text-[9px] font-semibold leading-none">{item.label}</span>
              </button>
            </li>
          )
        })}
      </ul>

      {onLogout && (
        <button
          type="button"
          title="Sair da conta"
          aria-label="Sair da conta"
          onClick={onLogout}
          className="mt-1 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-300"
        >
          <LogOut className="h-4.5 w-4.5" aria-hidden="true" />
        </button>
      )}
    </nav>
  )
}

/* ------------------------------------------------------------------ */
/* Mobile: pílulas horizontais (< md)                                    */
/* ------------------------------------------------------------------ */

export function MobileSectionNav({
  active,
  className = '',
}: {
  active: RailSection
  className?: string
}) {
  const router = useRouter()

  return (
    <nav
      aria-label="Seções do aplicativo"
      className={`flex gap-1.5 border-b border-white/10 bg-[#0f0d22] p-2 md:hidden ${className}`}
    >
      {RAIL_ITEMS.map((item) => {
        const Icon = SECTION_ICONS[item.id]
        const isActive = active === item.id
        return (
          <button
            key={item.id}
            type="button"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => router.push(item.href)}
            className={`flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border text-[12px] font-semibold transition-colors ${
              isActive
                ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                : 'border-white/10 bg-white/5 text-zinc-300'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {item.label}
          </button>
        )
      })}
    </nav>
  )
}
