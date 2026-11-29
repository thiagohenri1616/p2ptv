/**
 * Lógica da Guia de programação (grade EPG estilo TiviMate) — client-safe.
 * Janela temporal em slots de 30 min, posicionamento de blocos de programas
 * e cor de destaque por categoria (paleta da imagem de referência).
 */

import type { EpgMap, EpgProgram } from '@/lib/tv-types'
import { normalizeText } from '@/lib/tv-types'

export const GUIDE_SLOT_MIN = 30
/** Horas visíveis na grade. */
export const GUIDE_HOURS = 6

export interface GuideWindow {
  startMs: number
  endMs: number
  slotMin: number
  slotCount: number
}

function floorToSlot(ms: number, slotMs: number): number {
  return Math.floor(ms / slotMs) * slotMs
}

/**
 * Janela da grade: começa no slot de 30 min atual (programa em andamento
 * aparece grampado ao início da grade, com o nome inteiro) e cobre
 * GUIDE_HOURS horas de programação futura.
 */
export function guideWindow(nowMs = Date.now(), hours = GUIDE_HOURS): GuideWindow {
  const slotMs = GUIDE_SLOT_MIN * 60_000
  const startMs = floorToSlot(nowMs, slotMs)
  return {
    startMs,
    endMs: startMs + hours * 3_600_000,
    slotMin: GUIDE_SLOT_MIN,
    slotCount: (hours * 60) / GUIDE_SLOT_MIN,
  }
}

export interface GuideBlock {
  program: EpgProgram
  /** Início clampado (ms desde o início da janela). */
  leftMs: number
  /** Duração clampada (ms). */
  widthMs: number
  isNow: boolean
  isPast: boolean
}

/** Blocos de programas do canal que intersectam a janela (ordenados). */
export function guideBlocks(
  channelId: string,
  epg: EpgMap,
  win: GuideWindow,
  nowMs: number
): GuideBlock[] {
  const programs = epg[channelId]
  if (!programs || programs.length === 0) return []
  const blocks: GuideBlock[] = []
  for (const p of programs) {
    const start = Date.parse(p.start)
    const end = Date.parse(p.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    if (end <= win.startMs || start >= win.endMs) continue
    const left = Math.max(0, start - win.startMs)
    const right = Math.min(win.endMs, end) - win.startMs
    blocks.push({
      program: p,
      leftMs: left,
      widthMs: Math.max(right - left, 60_000),
      isNow: start <= nowMs && end > nowMs,
      isPast: end <= nowMs,
    })
  }
  return blocks
}

/** Índice do programa em exibição (ou primeiro futuro, senão 0). */
export function currentBlockIndex(blocks: GuideBlock[], nowMs: number): number {
  const idx = blocks.findIndex((b) => b.isNow)
  if (idx >= 0) return idx
  const future = blocks.findIndex((b) => !b.isPast)
  return future >= 0 ? future : 0
}

/**
 * Cor de destaque do canal conforme a categoria (paleta da imagem de
 * referência: azul notícias/esportes, roxo filmes, verde lifestyle…).
 */
export function categoryAccent(categoryNames: string): string {
  const n = normalizeText(categoryNames)
  if (/esport|futebol|ufc|luta/.test(n)) return '#0ea5e9'
  if (/notic|jornal|news/.test(n)) return '#3b82f6'
  if (/film|cinem|movie/.test(n)) return '#a855f7'
  if (/infantil|crian|kids|cartoon/.test(n)) return '#d946ef'
  if (/document|doc\b/.test(n)) return '#14b8a6'
  if (/music/.test(n)) return '#c084fc'
  if (/relig|gospel|igreja/.test(n)) return '#f59e0b'
  if (/variedad|entreten|realit|lifest|estilo|moda/.test(n)) return '#10b981'
  if (/serie|novela|drama/.test(n)) return '#8b5cf6'
  return '#7c3aed'
}
