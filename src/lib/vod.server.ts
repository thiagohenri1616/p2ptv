/**
 * BIBLIOTECA VOD (filmes e séries) — SERVER-ONLY.
 *
 * Fonte: Xtream Codes do usuário (player_api.php). Apenas o conteúdo
 * sob demanda é usado aqui (VOD/Séries) — o catálogo ao vivo continua
 * vindo das M3U alexdev (alexdev.server.ts).
 *
 * Privacidade: credenciais XC e URLs reais (`/movie/{u}/{p}/{id}.mp4`)
 * ficam APENAS neste módulo e nas rotas. O cliente recebe metadados
 * (nome/pôster/categoria) e streams como `/api/vod/<token>` cifrado.
 *
 * Volume: ~32 mil filmes + ~9 mil séries → índices slim em memória
 * (alguns MB) com paginação/busca no servidor. Atualização contínua:
 * cache SWR — responde com o cache fresco e revalida em segundo plano
 * quando expira (nunca bloqueia a UI depois da 1ª carga).
 */

import {
  fetchUpstream,
  UPSTREAM_HEADERS,
  encryptStreamUrl,
  opaqueVodId,
} from '@/lib/stream-proxy'
import type {
  VodCategory,
  VodEpisode,
  VodMovie,
  VodSeriesInfo,
  VodSeriesItem,
  VodSource,
} from '@/lib/vod-types'
import { normalizeText } from '@/lib/tv-types'

/* ------------------------------------------------------------------ */
/* Configuração (env sobrepõe; defaults = conta XC do usuário)         */
/* ------------------------------------------------------------------ */

const XC_SERVER = (
  process.env.VOD_XC_SERVER ?? 'http://iptvperfeito.ddns.net:25461'
).replace(/\/+$/, '')
const XC_USERNAME = (process.env.VOD_XC_USERNAME ?? '848393773').trim()
const XC_PASSWORD = (process.env.VOD_XC_PASSWORD ?? '848393773').trim()

const CATALOG_TTL_MS = 30 * 60_000
const SERIES_INFO_TTL_MS = 30 * 60_000

/* ------------------------------------------------------------------ */
/* Chamada à player_api.php (sempre via proxy de saída)                */
/* ------------------------------------------------------------------ */

class VodError extends Error {
  readonly status: number
  constructor(message: string, status = 502) {
    super(message)
    this.name = 'VodError'
    this.status = status
  }
}

async function xcApi<T>(
  params: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal | null
): Promise<T> {
  const url = new URL(`${XC_SERVER}/player_api.php`)
  url.searchParams.set('username', XC_USERNAME)
  url.searchParams.set('password', XC_PASSWORD)
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value)
  }

  let res: Response
  try {
    res = await fetchUpstream(url.toString(), {
      headers: { ...UPSTREAM_HEADERS, Accept: 'application/json' },
      timeoutMs,
      signal,
    })
  } catch {
    throw new VodError('Não foi possível conectar ao servidor de conteúdo (VOD).')
  }
  if (!res.ok) throw new VodError(`O servidor de conteúdo respondeu HTTP ${res.status}.`)
  try {
    return JSON.parse(await res.text()) as T
  } catch {
    throw new VodError('Resposta inválida do servidor de conteúdo.')
  }
}

/* ------------------------------------------------------------------ */
/* Catálogos (índices slim em memória, SWR)                            */
/* ------------------------------------------------------------------ */

interface CatalogState<T> {
  at: number
  categories: VodCategory[]
  items: T[]
  load: Promise<void> | null
  source: VodSource
  /** id opaco (HMAC 16 hex) → id real do painel. */
  hashById: Map<string, string>
}

const g = globalThis as {
  __vodMovies?: CatalogState<VodMovie>
  __vodSeries?: CatalogState<VodSeriesItem>
  __vodSeriesInfo?: Map<string, { at: number; data: VodSeriesInfo }>
}

function emptyState<T>(): CatalogState<T> {
  return {
    at: 0,
    categories: [],
    items: [],
    load: null,
    source: { ok: false, fetchedAt: new Date(0).toISOString() },
    hashById: new Map(),
  }
}

/** Limpa o nome da categoria para exibição ("Filmes | Ação" → "Ação"). */
function cleanCategoryName(raw: string): string {
  return raw
    .replace(/^Filmes\s*\|\s*/i, '')
    .replace(/^S[ée]ries\s*\|\s*/i, '')
    .trim()
}

function yearFromName(name: string): string | null {
  const all = name.match(/\((19|20)\d{2}\)/g)
  if (!all || all.length === 0) return null
  return all[all.length - 1].slice(1, 5)
}

/** Ordenação estável por nome (pt-BR) — grade previsível estilo streaming. */
function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true })
}

async function refreshMovies(state: CatalogState<VodMovie>): Promise<void> {
  const [catsRaw, streamsRaw] = await Promise.all([
    xcApi<Array<Record<string, unknown>>>(
      { action: 'get_vod_categories' },
      30_000
    ),
    xcApi<Array<Record<string, unknown>>>({ action: 'get_vod_streams' }, 90_000),
  ])

  const rawCats = Array.isArray(catsRaw) ? catsRaw : []
  const streams = Array.isArray(streamsRaw) ? streamsRaw : []

  const labelById = new Map<string, string>()
  const order = new Map<string, number>()
  const categories: VodCategory[] = []
  rawCats.forEach((c, i) => {
    const id = String(c.category_id ?? '')
    if (!id) return
    const name = cleanCategoryName(String(c.category_name ?? 'Sem nome')) || 'Sem nome'
    labelById.set(id, name)
    order.set(id, i)
    categories.push({ id, name, count: 0 })
  })

  const counts = new Map<string, number>()
  const items: VodMovie[] = []
  for (const s of streams) {
    const id = String(s.stream_id ?? '')
    const name = String(s.name ?? '').trim()
    if (!/^\d+$/.test(id) || !name) continue
    const categoryId = String(s.category_id ?? '')
    if (!labelById.has(categoryId)) counts.set('__outros', (counts.get('__outros') ?? 0) + 1)
    else counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1)
    const icon = typeof s.stream_icon === 'string' ? s.stream_icon : ''
    items.push({
      kind: 'movie',
      id,
      name,
      categoryId,
      poster: /^https?:\/\//i.test(icon) ? icon : null,
      year: yearFromName(name),
      rating: Number(s.rating) > 0 ? Math.round(Number(s.rating) * 10) / 10 : null,
      ext: String(s.container_extension ?? 'mp4') || 'mp4',
    })
  }

  items.sort(byName)

  const outCategories = categories.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }))
  const outros = counts.get('__outros') ?? 0
  if (outros > 0) outCategories.push({ id: '__outros', name: 'Outros', count: outros })

  state.categories = outCategories
  state.items = items
  state.hashById = new Map(items.map((m) => [opaqueVodId('movie', m.id), m.id]))
  state.at = Date.now()
  state.source = { ok: true, fetchedAt: new Date().toISOString() }
}

async function refreshSeries(state: CatalogState<VodSeriesItem>): Promise<void> {
  const [catsRaw, seriesRaw] = await Promise.all([
    xcApi<Array<Record<string, unknown>>>(
      { action: 'get_series_categories' },
      30_000
    ),
    xcApi<Array<Record<string, unknown>>>({ action: 'get_series' }, 90_000),
  ])

  const rawCats = Array.isArray(catsRaw) ? catsRaw : []
  const series = Array.isArray(seriesRaw) ? seriesRaw : []

  const labelById = new Map<string, string>()
  const categories: VodCategory[] = []
  rawCats.forEach((c) => {
    const id = String(c.category_id ?? '')
    if (!id) return
    const name = cleanCategoryName(String(c.category_name ?? 'Sem nome')) || 'Sem nome'
    labelById.set(id, name)
    categories.push({ id, name, count: 0 })
  })

  const counts = new Map<string, number>()
  const items: VodSeriesItem[] = []
  for (const s of series) {
    const id = String(s.series_id ?? '')
    const name = String(s.name ?? '').trim()
    if (!/^\d+$/.test(id) || !name) continue
    const categoryId = String(s.category_id ?? '')
    if (!labelById.has(categoryId)) counts.set('__outros', (counts.get('__outros') ?? 0) + 1)
    else counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1)
    const cover = typeof s.cover === 'string' ? s.cover : ''
    const genre = typeof s.genre === 'string' ? s.genre : ''
    items.push({
      kind: 'series',
      id,
      name,
      categoryId,
      poster: /^https?:\/\//i.test(cover) ? cover : null,
      rating: Number(s.rating) > 0 ? Math.round(Number(s.rating) * 10) / 10 : null,
      genre: genre || null,
    })
  }

  items.sort(byName)

  const outCategories = categories.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }))
  const outros = counts.get('__outros') ?? 0
  if (outros > 0) outCategories.push({ id: '__outros', name: 'Outros', count: outros })

  state.categories = outCategories
  state.items = items
  state.hashById = new Map(items.map((s) => [opaqueVodId('series', s.id), s.id]))
  state.at = Date.now()
  state.source = { ok: true, fetchedAt: new Date().toISOString() }
}

/**
 * Garante o catálogo: cache fresco → resolve já; sem cache → aguarda a
 * 1ª carga; expirado → revalida em segundo plano (SWR) e serve o cache.
 */
async function ensureCatalog<T>(state: CatalogState<T>, refresh: (s: CatalogState<T>) => Promise<void>): Promise<void> {
  const fresh = state.items.length > 0 && Date.now() - state.at < CATALOG_TTL_MS
  if (fresh) return
  if (state.load) {
    // Sem dados ainda → precisa esperar; com dados (revalidação) → não espera
    if (state.items.length === 0) await state.load
    return
  }
  const job = refresh(state)
    .catch((err: unknown) => {
      state.source = {
        ok: false,
        fetchedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : 'Falha ao carregar o catálogo.',
      }
      // Mantém dados antigos (stale) quando existirem
    })
    .finally(() => {
      state.load = null
    })
  state.load = job
  if (state.items.length === 0) await job
}

export async function getVodMovies(): Promise<CatalogState<VodMovie>> {
  const state = (g.__vodMovies ??= emptyState<VodMovie>())
  await ensureCatalog(state, refreshMovies)
  return state
}

export async function getVodSeries(): Promise<CatalogState<VodSeriesItem>> {
  const state = (g.__vodSeries ??= emptyState<VodSeriesItem>())
  await ensureCatalog(state, refreshSeries)
  return state
}

/* ------------------------------------------------------------------ */
/* IDs opacos: o cliente só vê o HMAC; o real fica neste módulo        */
/* ------------------------------------------------------------------ */

/** Aceita o id opaco (HMAC 16 hex) OU o id numérico bruto (clientes
 *  internos/legados). Devolve o id real do painel ou null. */
async function resolveMovieId(idOrHash: string): Promise<string | null> {
  const id = (idOrHash ?? '').trim()
  if (/^\d+$/.test(id)) return id
  if (!/^[0-9a-f]{16}$/i.test(id)) return null
  const state = await getVodMovies()
  return state.hashById.get(id.toLowerCase()) ?? null
}

async function resolveSeriesId(idOrHash: string): Promise<string | null> {
  const id = (idOrHash ?? '').trim()
  if (/^\d+$/.test(id)) return id
  if (!/^[0-9a-f]{16}$/i.test(id)) return null
  const state = await getVodSeries()
  return state.hashById.get(id.toLowerCase()) ?? null
}

/** Biblioteca completa (filmes OU séries) com ids opacos — para as páginas
 *  web (/filmes, /series) que filtram/buscam no cliente. */
export async function getVodLibrary(type: 'movies' | 'series'): Promise<{
  categories: VodCategory[]
  movies?: Array<{ id: string; name: string; logo: string | null; rating: number | null; categoryId: string; year: string | null }>
  series?: Array<{ id: string; name: string; cover: string | null; rating: number | null; categoryId: string; genre: string | null }>
  source: VodSource
}> {
  if (type === 'movies') {
    const state = await getVodMovies()
    return {
      categories: state.categories,
      movies: state.items.map((m) => ({
        id: opaqueVodId('movie', m.id),
        name: m.name,
        logo: m.poster,
        rating: m.rating,
        categoryId: m.categoryId,
        year: m.year,
      })),
      source: state.source,
    }
  }
  const state = await getVodSeries()
  return {
    categories: state.categories,
    series: state.items.map((s) => ({
      id: opaqueVodId('series', s.id),
      name: s.name,
      cover: s.poster,
      rating: s.rating,
      categoryId: s.categoryId,
      genre: s.genre,
    })),
    source: state.source,
  }
}

/** Aquece os catálogos em segundo plano (chamado quando a sessão abre). */
export function warmVodCatalogs(): void {
  void getVodMovies().catch(() => undefined)
  void getVodSeries().catch(() => undefined)
}

/* ------------------------------------------------------------------ */
/* Listagem: categorias + paginação + busca                            */
/* ------------------------------------------------------------------ */

function matches(query: string, ...fields: Array<string | null>): boolean {
  const q = normalizeText(query)
  if (!q) return true
  return fields.some((f) => f != null && normalizeText(f).includes(q))
}

export interface VodListOptions {
  type: 'movies' | 'series'
  category?: string
  search?: string
  page?: number
  pageSize?: number
}

export async function listVod(opts: VodListOptions): Promise<{
  items: Array<VodMovie | VodSeriesItem>
  total: number
  page: number
  pageSize: number
  source: VodSource
}> {
  const pageSize = Math.min(120, Math.max(12, Math.round(opts.pageSize ?? 60)))
  const page = Math.max(1, Math.round(opts.page ?? 1))

  if (opts.type === 'movies') {
    const state = await getVodMovies()
    const filtered = state.items.filter(
      (m) =>
        (!opts.category || opts.category === 'all' || m.categoryId === opts.category) &&
        matches(opts.search ?? '', m.name, m.year)
    )
    const slice = filtered
      .slice((page - 1) * pageSize, page * pageSize)
      .map((m) => ({ ...m, id: opaqueVodId('movie', m.id) }))
    return { items: slice, total: filtered.length, page, pageSize, source: state.source }
  }

  const state = await getVodSeries()
  const filtered = state.items.filter(
    (s) =>
      (!opts.category || opts.category === 'all' || s.categoryId === opts.category) &&
      matches(opts.search ?? '', s.name, s.genre)
  )
  const slice = filtered
    .slice((page - 1) * pageSize, page * pageSize)
    .map((s) => ({ ...s, id: opaqueVodId('series', s.id) }))
  return { items: slice, total: filtered.length, page, pageSize, source: state.source }
}

export async function getVodCategories(type: 'movies' | 'series'): Promise<{
  categories: VodCategory[]
  total: number
  source: VodSource
}> {
  if (type === 'movies') {
    const state = await getVodMovies()
    return {
      categories: state.categories,
      total: state.items.length,
      source: state.source,
    }
  }
  const state = await getVodSeries()
  return { categories: state.categories, total: state.items.length, source: state.source }
}

/* ------------------------------------------------------------------ */
/* Detalhe da série (temporadas/episódios), com cache por série        */
/* ------------------------------------------------------------------ */

function cleanText(raw: unknown, max = 600): string | null {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return null
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export async function getSeriesInfo(idOrHash: string): Promise<VodSeriesInfo> {
  const id = await resolveSeriesId(idOrHash)
  if (!id) throw new VodError('Série inválida.', 400)

  const cache = (g.__vodSeriesInfo ??= new Map())
  const cached = cache.get(id)
  if (cached && Date.now() - cached.at < SERIES_INFO_TTL_MS) return cached.data

  const state = await getVodSeries()
  const series = state.items.find((s) => s.id === id)
  if (!series) throw new VodError('Série não encontrada.', 404)

  const raw = await xcApi<{
    info?: Record<string, unknown>
    seasons?: Array<Record<string, unknown>>
    episodes?: Record<string, Array<Record<string, unknown>>>
  }>({ action: 'get_series_info', series_id: id }, 30_000)

  const info = raw.info ?? {}
  const epsRaw = raw.episodes ?? {}
  const seasonNumbers = Object.keys(epsRaw)
    .map((k) => Number(k))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b)

  const seasons: VodEpisode[][] = seasonNumbers.map((sn) => {
    const list = Array.isArray(epsRaw[String(sn)]) ? epsRaw[String(sn)] : []
    return list
      .map((e) => {
        const epInfo = (e.info ?? {}) as Record<string, unknown>
        const image = typeof epInfo.movie_image === 'string' ? epInfo.movie_image : ''
        return {
          id: String(e.id ?? ''),
          season: Number(e.season ?? sn) || sn,
          num: Number(e.episode_num ?? 0),
          title: cleanText(e.title, 160) ?? `Episódio ${String(e.episode_num ?? '?')}`,
          ext: String(e.container_extension ?? 'mp4') || 'mp4',
          duration: cleanText(epInfo.duration, 16),
          image: /^https?:\/\//i.test(image) ? image : null,
          plot: cleanText(epInfo.plot, 300),
        }
      })
      .filter((e) => /^\d+$/.test(e.id))
      .sort((a, b) => a.num - b.num)
  })

  if (seasons.length === 0) throw new VodError('Nenhum episódio disponível para esta série.', 404)

  const backdropRaw = info.backdrop_path
  const backdrop =
    Array.isArray(backdropRaw) && typeof backdropRaw[0] === 'string' && /^https?:\/\//i.test(backdropRaw[0])
      ? backdropRaw[0]
      : null
  const coverRaw = typeof info.movie_image === 'string' ? info.movie_image : ''

  const data: VodSeriesInfo = {
    id,
    name: series.name,
    categoryId: series.categoryId,
    cover: series.poster ?? (/^https?:\/\//i.test(coverRaw) ? coverRaw : null),
    backdrop,
    plot: cleanText(info.plot),
    genre: cleanText(info.genre, 120),
    cast: cleanText(info.cast, 240),
    releaseDate: cleanText(info.releaseDate, 24),
    rating: series.rating,
    seasons,
  }

  cache.set(id, { at: Date.now(), data })
  if (cache.size > 512) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return data
}

/* ------------------------------------------------------------------ */
/* URLs de stream (NUNCA expostas — sempre cifradas em /api/vod/<tok>) */
/* ------------------------------------------------------------------ */

const SAFE_EXT = new Set([
  'mp4', 'mkv', 'avi', 'm4v', 'mov', 'ts', 'flv', 'wmv', 'mpg', 'mpeg', '3gp', 'webm', 'm3u8',
])

function buildStreamUrl(kind: 'movie' | 'series', id: string, ext: string): string {
  const safeExt = SAFE_EXT.has(ext.toLowerCase()) ? ext.toLowerCase() : 'mp4'
  return (
    `${XC_SERVER}/${kind === 'movie' ? 'movie' : 'series'}/` +
    `${encodeURIComponent(XC_USERNAME)}/${encodeURIComponent(XC_PASSWORD)}/${id}.${safeExt}`
  )
}

/** URL do player para um filme (id opaco ou bruto; extensão no índice). */
export async function vodMoviePlayUrl(movieIdOrHash: string): Promise<string> {
  const id = await resolveMovieId(movieIdOrHash)
  if (!id) throw new VodError('Filme inválido.', 400)
  const state = await getVodMovies()
  const movie = state.items.find((m) => m.id === id)
  if (!movie) throw new VodError('Filme não encontrado.', 404)
  return `/api/vod/${encryptStreamUrl(buildStreamUrl('movie', id, movie.ext))}`
}

/** URL do player para um episódio (extensão vem do detalhe da série). */
export function vodEpisodePlayUrl(episodeId: string, ext: string): string {
  const id = (episodeId ?? '').trim()
  if (!/^\d+$/.test(id)) throw new VodError('Episódio inválido.', 400)
  return `/api/vod/${encryptStreamUrl(buildStreamUrl('series', id, ext))}`
}

/* ------------------------------------------------------------------ */
/* Painel → URL final da CDN (os mp4 usam redirecionamento 302)        */
/* ------------------------------------------------------------------ */

/** URL do painel a partir de um token — valida que é uma URL VOD nossa. */
export function isVodPanelUrl(url: string): boolean {
  try {
    return new URL(url).host === new URL(XC_SERVER).host
  } catch {
    return false
  }
}
