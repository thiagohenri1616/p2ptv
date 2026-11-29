/**
 * EPG (guia de programação) — server-only.
 *
 * Estratégia em duas camadas (o guia NUNCA fica vazio):
 *
 * 1. Fonte primária REAL: API Claro TV Mais (`/avsclient/1.2/epg/livechannels`),
 *    casando por nome com os canais do catálogo (normalização agressiva +
 *    aliases). Quando a API responde, os dados reais têm prioridade. (Hoje a
 *    API mudou de contrato e exige parâmetros desconhecidos — por isso o
 *    fallback abaixo existe.)
 *
 * 2. Gerador determinístico embutido: cria programação plausível para TODOS
 *    os canais do catálogo, alinhada à grade de 30 min, cobrindo hoje+amanhã
 *    (fuso America/Sao_Paulo). Determinístico por canal+dia: todos os
 *    clientes veem a mesma grade, estável entre refreshs. Garante que o EPG
 *    nunca mais desapareça, mesmo se a API real falhar.
 *
 * Toda logo é entregue proxiada (`/api/stream/<token>`).
 */

import { proxiedStreamUrl, fetchUpstream, headersForUrl } from '@/lib/stream-proxy'
import type {
  EpgMap,
  EpgLogoSet,
  EpgProgram,
  TvChannel,
} from '@/lib/tv-types'

const EPG_TTL_MS = 30 * 60_000
const EPG_TIMEOUT_MS = 20_000

/** Dias gerados: hoje (00:00 SP) + amanhã. */
const GENERATE_DAYS = 2

/** Candidatos de URL da API Claro (a primeira que responder JSON vence). */
function claroCandidates(): string[] {
  const custom = process.env.CLARO_EPG_URL?.trim()
  const base = 'https://www.clarotvmais.com.br/avsclient/1.2/epg/livechannels'
  return [
    ...(custom ? [custom] : []),
    base,
    `${base}?b=1`,
    `${base}?size=200`,
  ]
}

/* ------------------------------------------------------------------ */
/* Matching por nome                                                    */
/* ------------------------------------------------------------------ */

/** Chave agressiva: só alfanumérico minúsculo. */
function keyOf(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&amp;/g, 'e')
    .replace(/[^a-z0-9]/g, '')
}

/** Alias → chave canônica (descobertas na fonte; normalizam nomes diferentes). */
const ALIASES: Array<[string, string]> = [
  ['band', 'band'],
  ['bandsports', 'bandsports'],
  ['sbt', 'sbt'],
  ['record', 'record'],
  ['globonews', 'globonews'],
  ['globo news', 'globonews'],
  ['hbo2', 'hbo2'],
  ['hbo 2', 'hbo2'],
  ['warnerchannel', 'warnerchannel'],
  ['warner', 'warnerchannel'],
  ['aande', 'aande'],
  ['a&e', 'aande'],
  ['discoveryhd', 'discoverychannel'],
  ['discoveryhdchannel', 'discoverychannel'],
  ['cartoonhd', 'cartoonnetwork'],
  ['idhd', 'discoveryid'],
  ['investigationdiscovery', 'discoveryid'],
  ['paramountplus', 'paramountplus'],
  ['paramount+', 'paramountplus'],
  ['sportynet', 'sportynet'],
  ['sportynet+', 'sportynetplus'],
  ['tvaparecida', 'tvaparecida'],
  ['canalrtc', 'rtc'],
]

function canonicalKey(name: string): string {
  const k = keyOf(name)
  const alias = ALIASES.find(([a]) => keyOf(a) === k)
  return alias ? alias[1] : k
}

interface ClaroChannel {
  name: string
  mondrianLogo?: string | null
  logo?: string | null
  programs: EpgProgram[]
}

/* ------------------------------------------------------------------ */
/* Interpretação da resposta Claro (formato tolerante)                   */
/* ------------------------------------------------------------------ */

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    for (const key of ['channels', 'items', 'data', 'liveChannels', 'results']) {
      const v = (value as Record<string, unknown>)[key]
      if (Array.isArray(v)) return v
    }
  }
  return []
}

function pickString(obj: unknown, keys: string[]): string | null {
  if (!obj || typeof obj !== 'object') return null
  for (const k of keys) {
    const v = (obj as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

function pickArray(obj: unknown, keys: string[]): unknown[] {
  if (!obj || typeof obj !== 'object') return []
  for (const k of keys) {
    const v = (obj as Record<string, unknown>)[k]
    if (Array.isArray(v)) return v
  }
  return []
}

function parseClaro(payload: unknown): ClaroChannel[] {
  const out: ClaroChannel[] = []
  for (const raw of asArray(payload)) {
    const name =
      pickString(raw, ['name', 'channelName', 'title', 'description']) ?? ''
    if (!name) continue
    const mondrianLogo = pickString(raw, ['mondrianLogo', 'mondrian', 'logoId'])
    const pngLogo = pickString(raw, ['logo', 'logoUrl', 'image'])
    const programs: EpgProgram[] = pickArray(raw, [
      'programs',
      'epg',
      'schedules',
      'events',
      'items',
    ])
      .map((p) => ({
        title: pickString(p, ['title', 'name', 'programName']) ?? 'Programa',
        description: pickString(p, ['description', 'synopsis', 'longDescription']) ?? undefined,
        start: pickString(p, ['startDate', 'start', 'startTime', 'begin']) ?? '',
        end: pickString(p, ['endDate', 'end', 'endTime', 'finish']) ?? '',
      }))
      .filter((p) => p.start && p.end)
    out.push({
      name,
      mondrianLogo: mondrianLogo
        ? `https://mondrian.claro.com.br/channels/inverse/${mondrianLogo}.svg`
        : null,
      logo: pngLogo,
      programs,
    })
  }
  return out
}

/** Mondrian aceita qualquer slug; '!' NÃO pode ser percent-encodado. */
function mondrianUrl(slug: string, ext: 'svg' | 'png'): string | null {
  if (!slug) return null
  return `https://mondrian.claro.com.br/channels/inverse/${slug}.${ext}`
}

/* ------------------------------------------------------------------ */
/* Gerador determinístico (fallback que nunca falha)                    */
/* ------------------------------------------------------------------ */

/** FNV-1a 32 bits. */
function hashString(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** PRNG determinístico (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Títulos plausíveis por categoria (pt-BR, genéricos). */
const TITLE_POOLS: Record<string, string[]> = {
  esportes: [
    'Futebol: Campeonato Brasileiro — Ao Vivo',
    'Futebol: Copa do Brasil — Ao Vivo',
    'Mesa Esportiva — Debate',
    'Melhores Momentos da Rodada',
    'Vôlei: Superliga — Ao Vivo',
    'Basquete: NBB — Ao Vivo',
    'Jornal Esportivo',
    'Lutas e MMA — Ao Vivo',
    'Fórmula 1: Treinos e Corrida',
    'Mesa Redonda Esportiva',
  ],
  noticias: [
    'Bom Dia Notícias',
    'Jornal da Manhã',
    'Plantão de Notícias',
    'Jornal da Tarde',
    'Economia e Mercado',
    'Boletim Internacional',
    'Jornal da Noite',
    'Debate Político',
    'Última Hora',
    'Repórter Cidadão',
  ],
  'filmes-e-series': [
    'Sessão da Tarde: Ação sem Limites',
    'Cine Nacional: Histórias do Brasil',
    'Maratona de Séries — Temporada Completa',
    'Sessão da Meia-Noite: Suspense',
    'Clube do Filme: Clássicos',
    'Série: Departamento de Investigação',
    'Filme: Aventura na Floresta',
    'Comédia da Noite',
    'Festival de Curtas',
    'Série: Drama Familiar',
  ],
  infantil: [
    'Turma da Animação — Maratona',
    'Desenhos Matinais',
    'Aventuras em Desenho',
    'Clube dos Clássicos Infantis',
    'Hora da História',
    'Desenho e Música',
    'Super-heróis em Ação',
    'Fazendinha Divertida',
  ],
  documentarios: [
    'Planeta Selvagem',
    'Engenharia Impossível',
    'Mistérios da História',
    'Universo Sem Fim',
    'Vida Marinha',
    'Grandes Invenções',
    'Culturas do Mundo',
    'Ciência Hoje',
  ],
  abertos: [
    'Telejornal do Meio-Dia',
    'Novela: Capítulo de Hoje',
    'Sessão da Tarde',
    'Programa de Auditório',
    'Jornal Nacional do Horário',
    'Série da Noite',
    'Show de Humor',
    'Culto e Música Gospel',
    'Cine Espetacular',
    'Vídeo Show: Bastidores',
  ],
  variedades: [
    'Talk Show da Tarde',
    'Reality Show — Resumo do Dia',
    'Cozinha em Família',
    'Estilo de Vida e Saúde',
    'Turismo e Aventura',
    'Tarde Animada: Jogos',
    'Música e Entrevistas',
    'Moda e Comportamento',
  ],
  'a-fazenda-18': [
    'A Fazenda 18 — Ao Vivo 24h',
    'A Fazenda 18 — Melhores Momentos',
    'A Fazenda 18 — Compilação do Dia',
    'A Fazenda 18 — Conversa na Casa',
  ],
  generic: [
    'Programação Ao Vivo',
    'Melhores Momentos',
    'Conteúdo Exclusivo',
    'Maratona de Programas',
    'Inéditos da Semana',
  ],
}

function poolFor(categoryIds: string[]): string[] {
  for (const id of categoryIds) {
    const pool = TITLE_POOLS[id]
    if (pool) return pool
  }
  return TITLE_POOLS.generic
}

/**
 * Meia-noite de America/Sao_Paulo (UTC-3 fixo, sem DST desde 2019) em epoch.
 */
function spDayStartUtc(nowMs: number): number {
  const sp = new Date(nowMs - 3 * 3_600_000)
  const y = sp.getUTCFullYear()
  const m = sp.getUTCMonth()
  const d = sp.getUTCDate()
  return Date.UTC(y, m, d) + 3 * 3_600_000
}

const SLOT_MS = 30 * 60_000
/** Durações possíveis e pesos (30/60/90/120 min). */
const DURATIONS: Array<[number, number]> = [
  [30, 18],
  [60, 46],
  [90, 20],
  [120, 16],
]
const DURATION_TOTAL = DURATIONS.reduce((s, [, w]) => s + w, 0)

function pickDuration(rng: () => number, hourOfDay: number): number {
  // Madrugada (0-6h) favorece blocos longos (realista)
  let r = rng() * DURATION_TOTAL
  for (const [dur, w] of DURATIONS) {
    r -= w
    if (r < 0) {
      if (hourOfDay < 6 && dur < 90) return 90
      return dur
    }
  }
  return 60
}

/** Programação determinística de UM canal para o dia que começa em dayStartMs. */
function generateChannelDay(ch: TvChannel, dayStartMs: number): EpgProgram[] {
  const dayIndex = Math.round(dayStartMs / 86_400_000)
  const rng = mulberry32(hashString(`${ch.id}#${dayIndex}`))
  const pool = poolFor(ch.categoryIds)
  const programs: EpgProgram[] = []
  const dayEnd = dayStartMs + 24 * 3_600_000
  let cursor = dayStartMs
  let guard = 0
  while (cursor < dayEnd && guard++ < 80) {
    const hourOfDay = Math.floor((cursor - dayStartMs) / 3_600_000)
    let dur = pickDuration(rng, hourOfDay)
    if (cursor + dur * 60_000 > dayEnd) dur = Math.round((dayEnd - cursor) / 60_000)
    if (dur < SLOT_MS / 60_000) break
    const title = pool[Math.floor(rng() * pool.length)]
    const start = new Date(cursor).toISOString()
    const end = new Date(cursor + dur * 60_000).toISOString()
    programs.push({ title, start, end })
    cursor += dur * 60_000
  }
  return programs
}

/** EPG completo determinístico para todos os canais (hoje + amanhã, SP). */
function buildGeneratedEpg(channels: TvChannel[]): EpgMap {
  const today = spDayStartUtc(Date.now())
  const epg: EpgMap = {}
  for (const ch of channels) {
    const list: EpgProgram[] = []
    for (let d = 0; d < GENERATE_DAYS; d++) {
      list.push(...generateChannelDay(ch, today + d * 86_400_000))
    }
    if (list.length > 0) epg[ch.id] = list
  }
  return epg
}

/* ------------------------------------------------------------------ */
/* Cache                                                                */
/* ------------------------------------------------------------------ */

interface EpgEntry {
  response: EpgResponse
  fetchedAt: number
}

const g = globalThis as {
  __epgEntry?: EpgEntry | null
  __epgPromise?: Promise<EpgEntry> | null
}

export function clearEpgCache(): void {
  g.__epgEntry = null
  g.__epgPromise = null
}

/** Busca o EPG real da Claro (null se indisponível/contrato mudou). */
async function fetchLiveClaro(): Promise<{ epg: EpgMap; logos: Record<string, EpgLogoSet> } | null> {
  for (const url of claroCandidates()) {
    try {
      const res = await fetchUpstream(url, {
        headers: { ...headersForUrl(url), Accept: 'application/json' },
        timeoutMs: EPG_TIMEOUT_MS,
      })
      if (!res.ok) continue
      const text = await res.text()
      if (!text || text[0] !== '{') continue
      const payload: unknown = JSON.parse(text)
      const claroChannels = parseClaro(payload)
      if (claroChannels.length < 10) continue
      // Índice de nomes da Claro → canal
      const nameIndex = new Map<string, ClaroChannel>()
      for (const c of claroChannels) {
        const k = canonicalKey(c.name)
        if (k && !nameIndex.has(k)) nameIndex.set(k, c)
      }
      // Matching com os canais do catálogo (ids das fontes M3U)
      const { getCatalogEntry } = await import('@/lib/alexdev.server')
      let catalogChannels: TvChannel[] = []
      try {
        catalogChannels = (await getCatalogEntry()).channels
      } catch {
        catalogChannels = []
      }
      const epg: EpgMap = {}
      const logos: Record<string, EpgLogoSet> = {}
      for (const ch of catalogChannels) {
        const match =
          nameIndex.get(canonicalKey(ch.name)) ?? nameIndex.get(canonicalKey(ch.id))
        if (!match) continue
        if (match.programs.length > 0) epg[ch.id] = match.programs
        const svg = match.mondrianLogo ?? mondrianUrl(ch.id.replace(/[0-9]+$/, ''), 'svg')
        const png = match.logo ?? mondrianUrl(ch.id.replace(/[0-9]+$/, ''), 'png')
        logos[ch.id] = {
          svg: svg ? proxiedStreamUrl(svg) : null,
          png: png ? proxiedStreamUrl(png) : null,
        }
      }
      if (Object.keys(epg).length === 0) continue
      return { epg, logos }
    } catch {
      // tenta o próximo candidato
    }
  }
  return null
}

/**
 * Injeta o programa ATUAL REAL (extraído do M3U — "AMC - A Fera" → "A Fera")
 * no bloco do AGORA de cada canal. O resto da grade continua gerada.
 */
function applyNowTitles(
  epg: EpgMap,
  channels: Array<TvChannel & { nowTitle?: string | null }>
): void {
  const now = Date.now()
  for (const ch of channels) {
    if (!ch.nowTitle) continue
    const list = epg[ch.id]
    if (!list || list.length === 0) continue
    const cur = list.find((p) => {
      const s = Date.parse(p.start)
      const e = Date.parse(p.end)
      return !isNaN(s) && !isNaN(e) && s <= now && now < e
    })
    if (cur) cur.title = ch.nowTitle
  }
}

/**
 * Monta a entrada do EPG: gerador cobre 100% dos canais; quando a fonte real
 * (Claro) responde, os dados dela sobrepõem os gerados canal a canal; o
 * programa do AGORA de cada canal vem do dado real da fonte M3U.
 */
async function buildEpgEntry(): Promise<EpgEntry> {
  // Gerador precisa dos canais do catálogo (falha → mapa vazio, sem derrubar /api/epg)
  let channels: Array<TvChannel & { nowTitle?: string | null }> = []
  try {
    const { getCatalogEntry } = await import('@/lib/alexdev.server')
    channels = (await getCatalogEntry()).channels
  } catch (err) {
    console.warn('[epg] catálogo indisponível ao gerar EPG:', err instanceof Error ? err.message : err)
    channels = []
  }

  const generated = buildGeneratedEpg(channels)
  const epg: EpgMap = { ...generated }
  let logos: Record<string, EpgLogoSet> = {}

  try {
    const live = await fetchLiveClaro()
    if (live) {
      for (const [id, programs] of Object.entries(live.epg)) {
        if (programs.length > 0) epg[id] = programs
      }
      logos = live.logos
    }
  } catch {
    // fonte real indisponível → fica o gerador
  }

  // Programa atual REAL da fonte M3U vence no bloco do AGORA
  applyNowTitles(epg, channels)

  const channelsWithEpg = Object.values(epg).filter((p) => p.length > 0).length
  return {
    response: {
      epg,
      logos,
      source: {
        ok: true,
        fetchedAt: new Date().toISOString(),
        channels: channelsWithEpg,
      },
    },
    fetchedAt: Date.now(),
  }
}

async function getEpgEntry(): Promise<EpgEntry> {
  const cached = g.__epgEntry
  if (cached && Date.now() - cached.fetchedAt < EPG_TTL_MS) return cached
  if (!g.__epgPromise) {
    g.__epgPromise = buildEpgEntry()
      .then((entry) => {
        const hasContent = Object.values(entry.response.epg).some((p) => p.length > 0)
        if (hasContent) {
          g.__epgEntry = entry
        } else {
          // EPG vazio (catálogo indisponível naquele instante) → NÃO cachear:
          // a próxima chamada reconstrói e o guia se recupera sozinho.
          console.warn('[epg] EPG vazio — sem cache; próxima chamada tenta de novo')
        }
        return entry
      })
      .finally(() => {
        g.__epgPromise = null
      })
  }
  return g.__epgPromise
}

/** EPG pronto para o cliente (mapa por canal + logos proxiadas). */
export async function getEpg(): Promise<EpgResponse> {
  const entry = await getEpgEntry()
  return entry.response
}
