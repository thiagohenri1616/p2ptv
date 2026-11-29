/**
 * Tipos compartilhados do app de canais P2P (estilo TiviMate) — client-safe.
 * Os contratos refletem exatamente as respostas de /api/channels e /api/epg.
 */

export interface TvCategory {
  id: string
  name: string
}

export interface TvChannel {
  id: string
  num: number
  name: string
  /** Ids das categorias (rails da fonte). "events" nunca aparece aqui. */
  categoryIds: string[]
  /** URL do logo JÁ PROXIADA (`/api/stream/<token>`) ou null. */
  logo: string | null
}

export interface TvTeam {
  name: string
  /** Logo do time já proxiada ou null. */
  logo: string | null
}

export interface TvEvent {
  id: string
  /** Canal que transmite o evento. */
  channelId: string
  channelName: string
  league: string
  /** Rótulo curto: "AGORA" ou "Programado". */
  whenText: string
  /** ISO date quando o horário foi interpretável; senão null. */
  startsAt: string | null
  home: TvTeam
  away: TvTeam
}

export interface TvCatalogSource {
  ok: boolean
  fetchedAt: string
  error?: string
  /** ISO date do início de outage global da fonte (todos os canais mortos), se ativo. */
  outageSince?: string | null
  /** Quantos canais tinham stream vivo na última montagem do catálogo. */
  streamsAlive?: number
  streamsTotal?: number
}

export interface TvCatalog {
  categories: TvCategory[]
  channels: TvChannel[]
  events: TvEvent[]
  source: TvCatalogSource
}

export interface EpgProgram {
  title: string
  description?: string
  /** ISO datetime. */
  start: string
  /** ISO datetime. */
  end: string
}

/** Mapa channelId → programação. */
export type EpgMap = Record<string, EpgProgram[]>

export interface EpgLogoSet {
  /** Logo Mondrian SVG (Claro) já proxiada, se houver. */
  svg: string | null
  /** Logo PNG (Claro) já proxiada, se houver. */
  png: string | null
}

export interface EpgResponse {
  epg: EpgMap
  logos: Record<string, EpgLogoSet>
  source: {
    ok: boolean
    fetchedAt: string
    channels: number
    error?: string
  }
}

export interface TvUser {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  role: string
}

/** Normaliza para comparação flexível (case/acentos/pontuação). */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** "2026-10-21T03:30:00.000Z" → "03:30" no fuso local. */
export function formatHour(iso: string | number | Date): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '--:--'
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unit]}`
}

export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}
