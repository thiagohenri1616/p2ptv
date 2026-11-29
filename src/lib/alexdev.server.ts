/**
 * Catálogo de canais e eventos — fonte M3U EBC Mundial alexdev (server-only).
 *
 * Lista única (painel EBC Mundial, auth por user/pass na URL):
 *   - grupos sem "ao vivo" → canais (nome do canal + programa atual);
 *   - grupos "…Ao Vivo"   → eventos esportivos (transmissões dedicadas).
 *
 * Regras do catálogo:
 *  - as URLs M3U (com token pessoal) ficam SÓ aqui no servidor;
 *  - as URLs reais dos streams jamais chegam ao cliente: tudo sai como
 *    `/api/stream/<token>` (tokens cifrados do stream-proxy);
 *  - ROTAÇÃO: os painéis trocam os hashes das URLs a cada fetch do M3U —
 *    o resolve de play revalida as listas quando estão velhas (>60s) e o
 *    cliente pode pedir refresh=1 após falha do player (força re-download);
 *  - FONTE INSTÁVEL: cada lista tem a própria cópia "última boa" (6h) — se
 *    um painel sair do ar, o catálogo mantém os canais dele com os dados
 *    conhecidos (play falha com mensagem clara até o painel voltar);
 *  - o rail Portugal não existe aqui; nada de Portugal entra (regra do app);
 *  - categorias atribuídas por palavras-chave do nome do canal (mesma
 *    taxonomia do app: Agenda esportiva, Esportes, Notícias, Infantil,
 *    Documentarios, Filmes e Séries, Abertos, Variedades);
 *  - AGENDA ESPORTIVA (grupo "…Ao Vivo"): eventos do painel sem NBA e sem
 *    encerrados ([FINALIZADO]); lista sempre atualizada a cada rebuild;
 *  - `nowTitle` interno por canal (programa atual extraído do nome) é usado
 *    pelo EPG para o bloco do AGORA mostrar o programa REAL;
 *  - sonda mínima de vida (1 canal por fonte, rotativo, a cada 10min): as
 *    fontes são ON-DEMAND — cada GET na URL do stream faz o painel levantar
 *    o stream — então NUNCA validar todos os canais em massa (isso derruba
 *    a fonte e trava os canais; era o bug do "app requisita tudo junto").
 */

import fs from 'node:fs'
import path from 'node:path'

import { proxiedStreamUrl, fetchUpstream, headersForUrl } from '@/lib/stream-proxy'
import type { TvCatalog, TvCategory, TvChannel, TvEvent } from '@/lib/tv-types'

/* ------------------------------------------------------------------ */
/* Configuração das fontes (SERVER-ONLY — tokens nunca vão ao cliente)  */
/* ------------------------------------------------------------------ */

interface M3uSource {
  key: string
  label: string
  m3u: string
}

const SOURCES: M3uSource[] = [
  {
    key: 'ebc',
    label: 'EBC Mundial',
    m3u:
      process.env.ALEXDEV_M3U_EBC?.trim() ||
      'https://ebc.alexdev.vip/playlist.m3u?user=admin&pass=Alex@88731035',
  },
]

/** Tempo máximo que uma lista por fonte é reutilizada sem re-download.
 *  URLs antigas sobrevivem à rotação (testado: >25min), então 10min é seguro
 *  e reduz muito o tráfego nos painéis (e na VPS) sem prejuízo. */
const SOURCE_FRESH_LISTING_MS = 10 * 60_000
const SOURCE_FRESH_PLAY_MS = 5 * 60_000
/** Timeout do download do M3U (play usa timeout curto para não travar o zap). */
const M3U_TIMEOUT_LISTING_MS = 8_000
const M3U_TIMEOUT_PLAY_MS = 5_000
/** Idade máxima da "última boa cópia" de uma fonte (painel fora do ar). */
const LASTGOOD_TTL_MS = 6 * 3_600_000
/** Persistência da última boa cópia (sobrevive a restart/deploy). */
const SOURCE_CACHE_DIR = path.join(process.cwd(), 'db', 'alexdev-cache')
/** Circuit breaker: após N falhas seguidas, a fonte é evitada por este período. */
const BREAKER_FAILS = 2
const BREAKER_COOLDOWN_MS = 3 * 60_000
/** TTL do catálogo para LISTAGEM (/api/channels). */
const CATALOG_TTL_MS = 10 * 60_000
/** Idade máxima do catálogo para servir um PLAY direto do cache (sem refetch). */
const PLAY_FRESH_MS = 45_000
/** SONDA DE VIDA MÍNIMA: as fontes são ON-DEMAND (cada GET na URL do stream
 *  faz o painel levantar o stream), então NUNCA validar todos os canais —
 *  a validação em massa (pool 12, todos os canais, a cada 3min) sobrecarregava
 *  painel e VPS e travava os canais. Agora: 1 canal POR FONTE por rodada,
 *  rotativo, intervalo longo; 2 rodadas sem resposta = outage da fonte. */
const PROBE_INTERVAL_MS = 10 * 60_000
const PROBE_TIMEOUT_MS = 8_000
const PROBE_FAILS_FOR_OUTAGE = 2

export const OUTAGE_MESSAGE =
  'A fonte das transmissões está temporariamente fora do ar. A reconexão é automática — tente de novo em alguns minutos.'
export const DEAD_CHANNEL_MESSAGE =
  'Transmissão fora do ar agora. Pode ter encerrado — tente outra transmissão ou evento.'

/* ------------------------------------------------------------------ */
/* Categorias por palavra-chave (nome normalizado, sem acento)          */
/* ------------------------------------------------------------------ */

const CATEGORY_RULES: Array<{ id: string; name: string; re: RegExp }> = [
  { id: 'esportes', name: 'Esportes', re: /espn|sports?|sportv|premiere|combate|arena|caz ?e ?tv|cazetv|futebol|ufl|nba|esporte|paulist|libertad|brasileir|copa|gol tv|netsports/i },
  { id: 'noticias', name: 'Notícias', re: /news|cnn|gazeta|jornal|noticia/i },
  { id: 'infantil', name: 'Infantil', re: /cartoon|nick|disney|boomerang|gloob|discovery kids|baby ?tv|kids|junior|cbeebies|tiwi|infant/i },
  { id: 'documentarios', name: 'Documentarios', re: /discovery|national ?geo|nat ?geo|history|animal planet|investiga|curta|docu/i },
  { id: 'filmes-e-series', name: 'Filmes e Séries', re: /hbo|telecine|megapix|paramount|studio universal|universal|warner|sony|cinemax|space|axn|tcm|amc|tnt|cinema|filme|serie|adult swim|comedy/i },
  { id: 'abertos', name: 'Abertos', re: /globo|band|record|sbt|bandeirantes|rede ?tv|tv brasil|cultura|futura|aparecida|cancao nova|rtc|rede brasileira|aberto/i },
]

function categoryFor(baseName: string): { id: string; name: string } {
  const n = baseName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(n)) return { id: rule.id, name: rule.name }
  }
  return { id: 'variedades', name: 'Variedades' }
}

/* ------------------------------------------------------------------ */
/* Parsing do M3U                                                       */
/* ------------------------------------------------------------------ */

interface M3uEntry {
  tvgId: string
  title: string
  group: string
  logo: string | null
  url: string
}

function parseExtInf(line: string): { attrs: Record<string, string>; title: string } {
  const attrs: Record<string, string> = {}
  const attrRe = /([\w-]+)="([^"]*)"/g
  let m: RegExpExecArray | null
  let lastEnd = -1
  while ((m = attrRe.exec(line))) {
    attrs[m[1].toLowerCase()] = m[2]
    lastEnd = attrRe.lastIndex
  }
  let title = ''
  if (lastEnd >= 0) {
    const comma = line.indexOf(',', lastEnd)
    if (comma >= 0) title = line.slice(comma + 1).trim()
  } else {
    const comma = line.indexOf(',')
    if (comma >= 0) title = line.slice(comma + 1).trim()
  }
  return { attrs, title }
}

function parseM3u(text: string): M3uEntry[] {
  const out: M3uEntry[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line.startsWith('#EXTINF')) continue
    const { attrs, title } = parseExtInf(line)
    // URL = próxima linha não vazia que não começa com "#"
    let url = ''
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j].trim()
      if (!l) continue
      if (l.startsWith('#')) continue
      url = l
      i = j
      break
    }
    if (!title || !/^https?:\/\//i.test(url)) continue
    out.push({
      tvgId: attrs['tvg-id'] || '',
      title,
      group: attrs['group-title'] || '',
      logo: attrs['tvg-logo'] || null,
      url,
    })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Nomes de canal: "AMC - A Fera" → canal "AMC" + programa "A Fera"      */
/* ------------------------------------------------------------------ */

function splitChannelName(raw: string): { base: string; program: string } {
  const idx = raw.indexOf(' - ')
  if (idx > 0 && idx < raw.length - 3) {
    return { base: raw.slice(0, idx).trim(), program: raw.slice(idx + 3).trim() }
  }
  return { base: raw.trim(), program: '' }
}

function normKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/* ------------------------------------------------------------------ */
/* Eventos: "Liga: Time A x Time B (ESPN 5)"                            */
/* ------------------------------------------------------------------ */

/** Eventos NBA fora da agenda (pedido do usuário). Cobre o prefixo "NBA:..."
 *  e confrontos "Time A x Time B" cujo time seja da liga. */
const NBA_TEAM_RE =
  /\b(warriors|lakers|celtics|knicks|bulls|heat|bucks|nuggets|timberwolves|pelicans|spurs|rockets|mavericks|grizzlies|hornets|hawks|pistons|pacers|cavaliers|cavs|raptors|76ers|sixers|nets|magic|wizards|jazz|thunder|suns|kings|clippers|trail blazers|blazers)\b/i

function isNbaEvent(title: string): boolean {
  if (/\bnba\b/i.test(title)) return true
  const m = title.match(/^(.+?)\s+(?:vs\.?|[xX])\s+(.+)$/)
  if (!m) return false
  return NBA_TEAM_RE.test(m[1]) || NBA_TEAM_RE.test(m[2])
}

/** Estado do evento no sufixo "[...]" do painel (ex.: "[FINALIZADO]",
 *  "[HOJE 21:30]"). null quando não há sufixo. */
function splitEventStatus(title: string): { base: string; status: string } {
  const m = title.match(/\s*\[([^\[\]]{2,40})\]\s*$/)
  if (!m) return { base: title.trim(), status: '' }
  return { base: title.slice(0, m.index).trim(), status: m[1].trim() }
}

function parseEventTitle(title: string): {
  league: string
  home: string
  away: string
  channelHint: string
} {
  let rest = title.trim()
  let channelHint = ''
  const hint = rest.match(/\s*\(([^()]{2,40})\)\s*$/)
  if (hint) {
    channelHint = hint[1].trim()
    rest = rest.slice(0, hint.index).trim()
  }
  let league = ''
  // Prefixo "Liga:" ou "Liga - " quando o resto contém o confronto
  const sep = rest.match(/^([^:\u2013-]{3,60}?)\s*[:\u2013-]\s*(.+)$/)
  if (sep && /\s(?:vs\.?|[xX])\s/.test(sep[2])) {
    league = sep[1].trim()
    rest = sep[2].trim()
  }
  const m = rest.match(/^(.+?)\s+(?:vs\.?|[xX])\s+(.+)$/)
  let home = m ? m[1].trim() : rest
  let away = m ? m[2].trim() : ''
  // Away pode carregar sufixo " - 3ª Rodada"
  const awayDash = away.match(/^(.+?)\s+[-\u2013]\s+\S.*$/)
  if (awayDash && awayDash[1].trim().length >= 3) away = awayDash[1].trim()
  return { league, home, away, channelHint }
}

/* ------------------------------------------------------------------ */
/* Cache em memória                                                     */
/* ------------------------------------------------------------------ */

interface CatalogEntry {
  categories: TvCategory[]
  /** Canais com a URL REAL do stream + nowTitle + fonte (nunca saem do servidor). */
  channels: Array<
    TvChannel & { streamUrl: string | null; nowTitle: string | null; source: string }
  >
  events: TvEvent[]
  fetchedAt: number
  streamsAlive: number
  streamsTotal: number
  /** Qtde de canais por fonte (outage por fonte degrada o indicador). */
  countBySource: Record<string, number>
}

interface SourceData {
  entries: M3uEntry[]
  at: number
}

const g = globalThis as {
  __alexdevCatalog?: CatalogEntry | null
  __alexdevCatalogPromise?: Promise<CatalogEntry> | null
  /** Última boa cópia de cada fonte (painel fora do ar → reutiliza até 6h). */
  __alexdevSourceData?: Record<string, SourceData | undefined>
  /** Sonda de vida em andamento (uma por entrada de catálogo). */
  __alexdevProbingFor?: number | null
  __alexdevLastProbeAt?: number
  /** Rodada da sonda (rotaciona qual canal é sondado por fonte). */
  __alexdevProbeRound?: number
  /** Circuit breaker por fonte: falhas seguidas + janela bloqueada. */
  __alexdevBreaker?: Record<string, { fails: number; blockedUntil: number } | undefined>
  /** Outage POR FONTE (sonda sem resposta em rodadas seguidas). */
  __alexdevSourceOutage?: Record<string, { since: number; fails: number } | undefined>
  /** Build de play em andamento (dedup de rebuilds concorrentes). */
  __alexdevPlayRebuild?: Promise<CatalogEntry> | null
}

export function clearCatalogCache(): void {
  g.__alexdevCatalog = null
  g.__alexdevCatalogPromise = null
}

/** Outage GLOBAL = todas as fontes (com canais) estão em outage pela sonda. */
export function getSourceStatus(): { outage: boolean; outageSince: string | null } {
  const map = g.__alexdevSourceOutage ?? {}
  const counts = g.__alexdevCatalog?.countBySource ?? {}
  const keys = Object.keys(counts).filter((k) => counts[k] > 0)
  if (keys.length === 0) return { outage: false, outageSince: null }
  let downCount = 0
  let since = 0
  for (const k of keys) {
    const o = map[k]?.since ?? 0
    if (o > 0) {
      downCount++
      if (o > since) since = o
    }
  }
  if (downCount < keys.length) return { outage: false, outageSince: null }
  return { outage: true, outageSince: since ? new Date(since).toISOString() : null }
}

/* ------------------------------------------------------------------ */
/* Download das listas (com cópia de segurança por fonte)               */
/* ------------------------------------------------------------------ */

/** Último erro por fonte — entra na mensagem do catálogo quando ele fica vazio
 *  (ex.: credenciais recusadas pela fonte), para diagnóstico no painel. */
const lastSourceError: Record<string, string> = {}

async function fetchM3u(source: M3uSource, timeoutMs: number): Promise<M3uEntry[]> {
  try {
    const res = await fetchUpstream(source.m3u, {
      headers: { ...headersForUrl(source.m3u), Accept: 'audio/x-mpegurl, */*' },
      timeoutMs,
    })
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      if (res.status === 401 || res.status === 403) {
        detail =
          `HTTP ${res.status} — a fonte recusou o acesso ` +
          '(usuário/senha inválidos ou expirados na playlist)'
      }
      throw new Error(detail)
    }
    const text = await res.text()
    if (!text.includes('#EXTINF')) throw new Error('resposta sem #EXTINF')
    return parseM3u(text)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    lastSourceError[source.key] = msg
    console.warn(`[alexdev] fonte ${source.key} falhou:`, msg)
    return []
  }
}

function sourceCacheFile(key: string): string {
  return path.join(SOURCE_CACHE_DIR, `${key}.json`)
}

/** Salva a última boa cópia da fonte em disco (best-effort, fire-and-forget). */
function persistSourceCache(key: string, data: SourceData): void {
  try {
    fs.mkdirSync(SOURCE_CACHE_DIR, { recursive: true })
    fs.writeFile(sourceCacheFile(key), JSON.stringify(data), () => undefined)
  } catch {
    // sem acesso a disco — segue só com a cópia em memória
  }
}

/** Carrega a última boa cópia do disco (boot após restart/deploy). */
function loadSourceCache(key: string): SourceData | null {
  try {
    const raw = fs.readFileSync(sourceCacheFile(key), 'utf8')
    const data = JSON.parse(raw) as SourceData
    if (!data || !Array.isArray(data.entries) || typeof data.at !== 'number') return null
    return data
  } catch {
    return null
  }
}

async function fetchSourcesFresh(
  maxAgeMs: number,
  timeoutMs: number,
  force: boolean
): Promise<Array<{ source: M3uSource; entries: M3uEntry[] }>> {
  if (!g.__alexdevSourceData) g.__alexdevSourceData = {}
  if (!g.__alexdevBreaker) g.__alexdevBreaker = {}
  const store = g.__alexdevSourceData
  const breaker = g.__alexdevBreaker
  await Promise.all(
    SOURCES.map(async (source) => {
      const current = store[source.key]
      const age = current ? Date.now() - current.at : Infinity
      // Circuit breaker: fonte falhando seguido é evitada por um tempo
      // (não atrasa o play); refresh=1 (força) ignora o bloqueio.
      const b = breaker[source.key]
      const blocked = !force && b && b.fails >= BREAKER_FAILS && Date.now() < b.blockedUntil
      if (!force && current && age < maxAgeMs) return
      if (blocked) return
      const entries = await fetchM3u(source, timeoutMs)
      if (entries.length > 0) {
        breaker[source.key] = { fails: 0, blockedUntil: 0 }
        const fresh: SourceData = { entries, at: Date.now() }
        store[source.key] = fresh
        persistSourceCache(source.key, fresh)
      } else {
        const nb = breaker[source.key] ?? { fails: 0, blockedUntil: 0 }
        nb.fails += 1
        if (nb.fails >= BREAKER_FAILS) {
          nb.blockedUntil = Date.now() + BREAKER_COOLDOWN_MS
          console.warn(
            `[alexdev] fonte ${source.key} em cooldown (${Math.round(BREAKER_COOLDOWN_MS / 60_000)}min) após ${nb.fails} falhas.`
          )
        }
        breaker[source.key] = nb
        if (current && Date.now() - current.at < LASTGOOD_TTL_MS) {
          console.warn(
            `[alexdev] fonte ${source.key} indisponível — usando última boa cópia (${Math.round((Date.now() - current.at) / 60_000)}min).`
          )
        } else {
          // Sem cópia em memória: tenta a persistida em disco (restart/deploy)
          const disk = loadSourceCache(source.key)
          if (disk && Date.now() - disk.at < LASTGOOD_TTL_MS && disk.entries.length > 0) {
            store[source.key] = disk
            console.warn(
              `[alexdev] fonte ${source.key} indisponível — usando cópia persistida em disco (${Math.round((Date.now() - disk.at) / 60_000)}min).`
            )
          } else {
            store[source.key] = undefined
          }
        }
      }
    })
  )
  return SOURCES.map((source) => ({ source, entries: store[source.key]?.entries ?? [] }))
}

/* ------------------------------------------------------------------ */
/* Sonda mínima de vida (fontes ON-DEMAND — nunca validar em massa)     */
/* ------------------------------------------------------------------ */

/** GET leve: lê o primeiro chunk e cancela. Vivo = 200 + `#EXTM3U`.
 *  ON-DEMAND: este GET FAZ O PAINEL LEVANTAR O STREAM — usar SÓ na sonda
 *  rotativa (1 canal por fonte por rodada), nunca em loop pelo catálogo. */
async function probeStreamUrl(url: string): Promise<boolean> {
  try {
    const res = await fetchUpstream(url, {
      headers: headersForUrl(url),
      timeoutMs: PROBE_TIMEOUT_MS,
    })
    if (!res.ok) return false
    const reader = res.body?.getReader()
    if (!reader) return true
    try {
      const { value } = await reader.read()
      const head = value ? Buffer.from(value).toString('utf8') : ''
      return head.includes('#EXTM3U')
    } finally {
      reader.cancel().catch(() => undefined)
    }
  } catch {
    return false
  }
}

function sourceOutageMap(): Record<string, { since: number; fails: number } | undefined> {
  if (!g.__alexdevSourceOutage) g.__alexdevSourceOutage = {}
  return g.__alexdevSourceOutage
}

/** Canais "vivos" estimados: total menos canais de fontes em outage. */
function computeAlive(total: number, countBySource: Record<string, number>): number {
  const map = g.__alexdevSourceOutage ?? {}
  let dead = 0
  for (const k of Object.keys(countBySource)) if (map[k]?.since) dead += countBySource[k]
  return Math.max(0, total - dead)
}

/**
 * Sonda mínima de vida: 1 canal 24h POR FONTE por rodada (rotativa), com
 * intervalo longo. 2 rodadas sem resposta declaram outage DA FONTE; qualquer
 * sucesso remove. As fontes são on-demand — validar todos os canais em massa
 * (pool 12 a cada 3min, como antes) levanta todos os streams no painel ao
 * mesmo tempo, sobrecarrega VPS e fonte e trava os canais para todo mundo.
 */
function startLifeProbe(entry: CatalogEntry): void {
  const last = g.__alexdevLastProbeAt ?? 0
  if (Date.now() - last < PROBE_INTERVAL_MS) return
  if (g.__alexdevProbingFor === entry.fetchedAt) return

  // Só canais 24h (não eventos — eles encerram e dariam falso negativo).
  const bySource: Record<string, string[]> = {}
  for (const ch of entry.channels) {
    if (!ch.streamUrl || ch.categoryIds.includes('ao-vivo')) continue
    const list = bySource[ch.source] ?? (bySource[ch.source] = [])
    list.push(ch.streamUrl)
  }
  const keys = Object.keys(bySource)
  if (keys.length === 0) return

  g.__alexdevLastProbeAt = Date.now()
  g.__alexdevProbingFor = entry.fetchedAt
  const round = g.__alexdevProbeRound ?? 0
  g.__alexdevProbeRound = round + 1

  void (async () => {
    await Promise.all(
      keys.map(async (key) => {
        const urls = bySource[key]
        const ok = await probeStreamUrl(urls[round % urls.length])
        const map = sourceOutageMap()
        if (ok) {
          if (map[key]?.since) {
            console.warn(`[alexdev] fonte ${key} voltou — outage removido (sonda OK).`)
          }
          map[key] = undefined
        } else {
          const fails = (map[key]?.fails ?? 0) + 1
          const already = !!map[key]?.since
          const since = fails >= PROBE_FAILS_FOR_OUTAGE ? map[key]?.since || Date.now() : 0
          map[key] = { since, fails }
          if (since && !already) {
            console.warn(
              `[alexdev] fonte ${key} em OUTAGE (sonda sem resposta em ${fails} rodadas).`
            )
          }
        }
      })
    )
    // Reflete o estado novo no catálogo corrente (indicador x/y)
    const cur = g.__alexdevCatalog
    if (cur) cur.streamsAlive = computeAlive(cur.streamsTotal, cur.countBySource)
    if (g.__alexdevProbingFor === entry.fetchedAt) g.__alexdevProbingFor = null
  })().catch(() => {
    if (g.__alexdevProbingFor === entry.fetchedAt) g.__alexdevProbingFor = null
  })
}

/* ------------------------------------------------------------------ */
/* Montagem do catálogo                                                 */
/* ------------------------------------------------------------------ */

async function buildCatalog(opts: {
  maxAgeMs: number
  timeoutMs: number
  force?: boolean
}): Promise<CatalogEntry> {
  const perSource = await fetchSourcesFresh(opts.maxAgeMs, opts.timeoutMs, !!opts.force)
  const entries: Array<M3uEntry & { source: string; sourceLabel: string }> = []
  for (const { source, entries: list } of perSource) {
    for (const e of list) entries.push({ ...e, source: source.key, sourceLabel: source.label })
  }
  if (entries.length === 0) {
    const detail = SOURCES.map((s) => lastSourceError[s.key])
      .filter(Boolean)
      .join(' | ')
    throw new Error(
      detail
        ? `Fonte M3U indisponível no momento — ${detail}.`
        : 'Fonte M3U indisponível no momento.'
    )
  }

  const categoriesById = new Map<string, TvCategory>()
  const channels: CatalogEntry['channels'] = []
  const events: TvEvent[] = []
  const seenName = new Set<string>() // nome de canal 24h já usado
  const seenId = new Set<string>()

  // Canais "24h" primeiro (grupos "Canais 24h"), depois a agenda esportiva
  // (grupos "Ao Vivo").
  const channelEntries = entries.filter((e) => !/ao vivo/i.test(e.group))
  const liveEntries = entries.filter((e) => /ao vivo/i.test(e.group))

  for (const e of channelEntries) {
    const { base, program } = splitChannelName(e.title)
    const key = normKey(base)
    if (!base || !key || seenName.has(key)) continue
    seenName.add(key)
    let id = e.tvgId || `ch-${key.replace(/\s+/g, '-')}`
    while (seenId.has(id)) id = `${id}-x`
    seenId.add(id)
    const cat = categoryFor(base)
    if (!categoriesById.has(cat.id)) categoriesById.set(cat.id, cat)
    channels.push({
      id,
      num: 0,
      name: base,
      categoryIds: [cat.id],
      logo: e.logo ? proxiedStreamUrl(e.logo) : null,
      streamUrl: e.url,
      nowTitle: program || null,
      source: e.source,
    })
  }

  // Agenda esportiva ("Ao Vivo"): entram no catálogo (para dar play/zap)
  // E na lista de eventos (com times parseados do título).
  // Sempre atualizada: eventos encerrados ([FINALIZADO]) e NBA nunca entram;
  // o catálogo é revalidado a cada rebuild (TTL 10min) e no play.
  const nowIso = new Date().toISOString()
  for (const e of liveEntries) {
    const { base: baseTitle, status } = splitEventStatus(e.title)
    if (/finalizado|encerrad/i.test(status)) continue
    if (isNbaEvent(baseTitle)) continue
    const cleanTitle = baseTitle.replace(/\s*\([^()]{2,40}\)\s*$/, '').trim() || baseTitle
    const evKey = `ev-${normKey(cleanTitle).slice(0, 60)}-${e.source}`
    let id = e.tvgId ? `${e.tvgId}-ev` : evKey
    while (seenId.has(id)) id = `${id}-x`
    seenId.add(id)
    if (!categoriesById.has('ao-vivo')) {
      categoriesById.set('ao-vivo', { id: 'ao-vivo', name: 'Agenda esportiva' })
    }
    channels.push({
      id,
      num: 0,
      name: cleanTitle,
      categoryIds: ['ao-vivo', 'esportes'],
      logo: e.logo ? proxiedStreamUrl(e.logo) : null,
      streamUrl: e.url,
      nowTitle: e.title,
      source: e.source,
    })
    const p = parseEventTitle(baseTitle)
    /* Sufixo com horário ("[HOJE 21:30]") vira o "quando" do evento agendado. */
    const timeMatch = status.match(/(\d{1,2})[h:](\d{2})?/)
    let startsAt = nowIso
    if (timeMatch) {
      const d = new Date()
      d.setHours(parseInt(timeMatch[1], 10), timeMatch[2] ? parseInt(timeMatch[2], 10) : 0, 0, 0)
      startsAt = d.toISOString()
    }
    const whenText = timeMatch ? status.toUpperCase() : 'AGORA'
    events.push({
      id: `${id}#0`,
      channelId: id,
      channelName: p.channelHint || e.sourceLabel,
      league: p.league || 'Evento ao vivo',
      whenText,
      startsAt,
      home: { name: p.home || cleanTitle, logo: null },
      away: { name: p.away || '—', logo: null },
    })
  }

  // Numeração estável: ordem alfabética por nome normalizado.
  channels.sort((a, b) => {
    const ka = normKey(a.name)
    const kb = normKey(b.name)
    if (ka < kb) return -1
    if (ka > kb) return 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  channels.forEach((ch, idx) => {
    ch.num = idx + 1
  })

  // Ordem das categorias: Agenda esportiva, Esportes, Filmes e Séries,
  // Infantil, Documentarios, Notícias, Abertos, Variedades (só as não vazias).
  const ORDER = ['ao-vivo', 'esportes', 'filmes-e-series', 'infantil', 'documentarios', 'noticias', 'abertos', 'variedades']
  const categories = ORDER.filter((id) => categoriesById.has(id)).map(
    (id) => categoriesById.get(id) as TvCategory
  )

  const countBySource: Record<string, number> = {}
  for (const ch of channels) countBySource[ch.source] = (countBySource[ch.source] ?? 0) + 1

  const entry: CatalogEntry = {
    categories,
    channels,
    events,
    fetchedAt: Date.now(),
    streamsAlive: channels.length,
    streamsTotal: channels.length,
    countBySource,
  }
  startLifeProbe(entry)
  return entry
}

/** Build dedicado ao PLAY: fontes revalidadas se velhas (>60s), timeout curto.
 *  Builds concorrentes (zapeio/vários clientes) compartilham a MESMA promise —
 *  nunca disparam downloads duplicados das listas nos painéis. */
async function rebuildForPlay(force: boolean): Promise<CatalogEntry> {
  if (g.__alexdevPlayRebuild) return g.__alexdevPlayRebuild
  const p = buildCatalog({
    maxAgeMs: SOURCE_FRESH_PLAY_MS,
    timeoutMs: M3U_TIMEOUT_PLAY_MS,
    force,
  })
    .then((entry) => {
      g.__alexdevCatalog = entry
      return entry
    })
    .finally(() => {
      g.__alexdevPlayRebuild = null
    })
  g.__alexdevPlayRebuild = p
  return p
}

export async function getCatalogEntry(): Promise<CatalogEntry> {
  const cached = g.__alexdevCatalog
  if (cached && Date.now() - cached.fetchedAt < CATALOG_TTL_MS) return cached
  if (!g.__alexdevCatalogPromise) {
    g.__alexdevCatalogPromise = buildCatalog({
      maxAgeMs: SOURCE_FRESH_LISTING_MS,
      timeoutMs: M3U_TIMEOUT_LISTING_MS,
    })
      .then((entry) => {
        g.__alexdevCatalog = entry
        return entry
      })
      .finally(() => {
        g.__alexdevCatalogPromise = null
      })
  }
  return g.__alexdevCatalogPromise
}

/* ------------------------------------------------------------------ */
/* API pública (mesma interface da fonte anterior)                      */
/* ------------------------------------------------------------------ */

/** Catálogo pronto para o cliente (tudo proxiado, sem URLs reais). */
export async function getCatalog(): Promise<TvCatalog> {
  try {
    const entry = await getCatalogEntry()
    return {
      categories: entry.categories,
      channels: entry.channels.map((c) => ({
        id: c.id,
        num: c.num,
        name: c.name,
        categoryIds: c.categoryIds,
        logo: c.logo,
      })),
      events: entry.events,
      source: {
        ok: true,
        fetchedAt: new Date(entry.fetchedAt).toISOString(),
        outageSince: getSourceStatus().outageSince,
        streamsAlive: entry.streamsAlive,
        streamsTotal: entry.streamsTotal,
      },
    }
  } catch (err) {
    return {
      categories: [],
      channels: [],
      events: [],
      source: {
        ok: false,
        fetchedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : 'Falha ao montar o catálogo.',
      },
    }
  }
}

export interface ResolvedStream {
  live: boolean
  url: string | null
  error?: string
}

function findChannel(entry: CatalogEntry, idOrNum: string) {
  const byId = entry.channels.find((c) => c.id === idOrNum)
  const byNum = /^\d+$/.test(idOrNum)
    ? entry.channels.find((c) => c.num === Number(idOrNum))
    : undefined
  return byId ?? byNum
}

/**
 * Resolve a URL real (proxiada) para PLAY.
 *
 * Estratégia anti-rotação: os painéis trocam os hashes das URLs a cada novo
 * M3U. Servimos play direto do cache só se ele for recente (PLAY_FRESH_MS);
 * senão revalidamos as fontes (cada lista re-baixada se velha >60s, timeout
 * curto para não travar o zap). `refresh=1` (falha do player) força o
 * re-download das listas. Canal ausente → um rebuild extra (evento novo).
 */
export async function resolveStream(
  channelIdOrNum: string,
  opts?: { refresh?: boolean }
): Promise<ResolvedStream> {
  try {
    // 1. Cache fresco (zapear rápido não deve re-baixar listas)
    const cached = g.__alexdevCatalog
    if (cached && !opts?.refresh && Date.now() - cached.fetchedAt < PLAY_FRESH_MS) {
      const fast = findChannel(cached, channelIdOrNum)
      if (fast && fast.streamUrl) {
        const so = (g.__alexdevSourceOutage ?? {})[fast.source]
        if (!so?.since && !getSourceStatus().outage) {
          return { live: true, url: proxiedStreamUrl(fast.streamUrl) }
        }
        return { live: false, url: null, error: OUTAGE_MESSAGE }
      }
    }

    // 2. Revalida fontes (refresh=1 força re-download mesmo de listas novas)
    let entry = await rebuildForPlay(!!opts?.refresh)
    let ch = findChannel(entry, channelIdOrNum)

    // 3. Canal não existe na lista atual → pode ser evento recém-criado
    if (!ch && !opts?.refresh) {
      entry = await rebuildForPlay(true)
      ch = findChannel(entry, channelIdOrNum)
    }

    if (!ch || !ch.streamUrl) {
      if (getSourceStatus().outage) return { live: false, url: null, error: OUTAGE_MESSAGE }
      return { live: false, url: null, error: DEAD_CHANNEL_MESSAGE }
    }

    // Fonte deste canal em outage (sonda) ou outage global → erro imediato:
    // não pendura o player 20s nem dispara retry com re-download em cadeia
    // (que martelava os painéis justamente quando estavam sobrecarregados).
    const srcOutage = (g.__alexdevSourceOutage ?? {})[ch.source]
    if (srcOutage?.since || getSourceStatus().outage) {
      return { live: false, url: null, error: OUTAGE_MESSAGE }
    }

    return { live: true, url: proxiedStreamUrl(ch.streamUrl) }
  } catch (err) {
    return {
      live: false,
      url: null,
      error: err instanceof Error ? err.message : 'Fonte offline no momento.',
    }
  }
}
