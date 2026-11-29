/**
 * Ponte de cliente para o VOD (filmes e séries) das páginas web
 * (/filmes, /series e detalhe da série).
 *
 * Seguro para importar no cliente: NÃO contém credenciais nem URLs de
 * origem — a sessão é por cookie (painel próprio) e os streams saem
 * sempre como `/api/vod/<token>` cifrado. Os ids expostos são opacos
 * (HMAC 16 hex) — o id numérico do painel nunca sai do servidor.
 */

export interface AppAuth {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  role: string
}

export interface AppCategory {
  id: string
  name: string
  count?: number
}

export interface AppMovie {
  /** Id opaco (HMAC 16 hex) — nunca o id real do painel. */
  id: string
  name: string
  logo: string | null
  rating: number | null
  categoryId: string
  year: string | null
}

export interface AppSeriesItem {
  /** Id opaco (HMAC 16 hex) — nunca o id real do painel. */
  id: string
  name: string
  cover: string | null
  rating: number | null
  categoryId: string
  genre: string | null
}

export interface XcMovies {
  categories: AppCategory[]
  movies: AppMovie[]
}

export interface XcSeriesList {
  categories: AppCategory[]
  series: AppSeriesItem[]
}

export interface XcSeriesDetail {
  id: string
  name: string
  cover: string | null
  rating: number | null
  releaseDate: string | null
  genre: string | null
  plot: string | null
  cast: string | null
  /** Números das temporadas em ordem. */
  seasons: number[]
  /** Episódios em ordem global (todas as temporadas), com URL pronta. */
  episodes: Array<{
    season: number
    episode: number
    title: string
    image: string | null
    duration: string | null
    /** `/api/vod/<token>` — sempre pronta para o player. */
    url: string
  }>
}

/* ------------------------------------------------------------------ */
/* Sessão salva no aparelho (o cookie é o acesso real; isto é só UX)   */
/* ------------------------------------------------------------------ */

const AUTH_KEY = 'p2ptv.appauth'

export function saveAuth(auth: AppAuth): void {
  try {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify(auth))
  } catch {
    // storage bloqueado (iframe/privacidade) — sessão apenas em memória
  }
}

export function clearAuth(): void {
  try {
    window.localStorage.removeItem(AUTH_KEY)
  } catch {
    // ignore
  }
}

/** Sessão salva no aparelho (o cookie pode ainda assim ter expirado). */
export function loadSavedAuth(): AppAuth | null {
  try {
    const raw = window.localStorage.getItem(AUTH_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AppAuth> | null
    if (parsed && typeof parsed.id === 'string' && typeof parsed.role === 'string') {
      return parsed as AppAuth
    }
    return null
  } catch {
    return null
  }
}

async function parseError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string }
    if (data?.error) return data.error
  } catch {
    // sem corpo JSON
  }
  if (res.status === 401) return 'Sessão expirada. Faça login novamente.'
  return `Erro ${res.status} ao comunicar com o servidor.`
}

/* ------------------------------------------------------------------ */
/* Bibliotecas (filmes / séries)                                       */
/* ------------------------------------------------------------------ */

export async function xcMoviesRequest(): Promise<XcMovies> {
  const res = await fetch('/api/vod/library?type=movies', { cache: 'no-store' })
  if (!res.ok) throw new Error(await parseError(res))
  const data = (await res.json()) as { categories?: AppCategory[]; movies?: AppMovie[] }
  return { categories: data.categories ?? [], movies: data.movies ?? [] }
}

export async function xcSeriesRequest(): Promise<XcSeriesList> {
  const res = await fetch('/api/vod/library?type=series', { cache: 'no-store' })
  if (!res.ok) throw new Error(await parseError(res))
  const data = (await res.json()) as { categories?: AppCategory[]; series?: AppSeriesItem[] }
  return { categories: data.categories ?? [], series: data.series ?? [] }
}

/** URL do player de um filme — sempre `/api/vod/<token>` cifrado. */
export async function xcMovieUrlRequest(movieHash: string): Promise<string> {
  const res = await fetch(
    `/api/vod/play?type=movie&id=${encodeURIComponent(movieHash)}`,
    { cache: 'no-store' }
  )
  if (!res.ok) throw new Error(await parseError(res))
  const data = (await res.json()) as { url?: string }
  if (!data.url) throw new Error('Falha ao abrir o filme.')
  return data.url
}

/* ------------------------------------------------------------------ */
/* Detalhe da série (temporadas + episódios com URL pronta)            */
/* ------------------------------------------------------------------ */

interface RawSeriesInfoResponse {
  id?: string
  name?: string
  cover?: string | null
  rating?: number | null
  releaseDate?: string | null
  genre?: string | null
  plot?: string | null
  cast?: string | null
  seasons?: Array<
    Array<{
      season?: number
      num?: number
      title?: string
      image?: string | null
      duration?: string | null
      url?: string
    }>
  >
}

export async function xcSeriesInfoRequest(seriesHash: string): Promise<XcSeriesDetail> {
  const res = await fetch(
    `/api/vod/series-info?id=${encodeURIComponent(seriesHash)}`,
    { cache: 'no-store' }
  )
  if (!res.ok) throw new Error(await parseError(res))
  const raw = (await res.json()) as RawSeriesInfoResponse

  const seasons: number[] = []
  const episodes: XcSeriesDetail['episodes'] = []
  for (const list of raw.seasons ?? []) {
    if (!Array.isArray(list) || list.length === 0) continue
    const seasonNumber = Number(list[0]?.season ?? 0) || seasons.length + 1
    seasons.push(seasonNumber)
    for (const e of list) {
      episodes.push({
        season: Number(e.season ?? seasonNumber) || seasonNumber,
        episode: Number(e.num ?? 0),
        title: e.title ?? `Episódio ${String(e.num ?? '?')}`,
        image: e.image ?? null,
        duration: e.duration ?? null,
        url: e.url ?? '',
      })
    }
  }

  return {
    id: raw.id ?? seriesHash,
    name: raw.name ?? 'Série',
    cover: raw.cover ?? null,
    rating: raw.rating ?? null,
    releaseDate: raw.releaseDate ?? null,
    genre: raw.genre ?? null,
    plot: raw.plot ?? null,
    cast: raw.cast ?? null,
    seasons,
    episodes,
  }
}

/* ------------------------------------------------------------------ */
/* Slugs da página de série (/series/<nome-slug>-<hash-opaco>)         */
/* ------------------------------------------------------------------ */

function slugifyName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
}

/** `/series/nome-da-serie-<hash>` — o hash é o único identificador exposto. */
export function seriesHref(series: { id: string; name: string }): string {
  const slug = slugifyName(series.name) || 'serie'
  return `/series/${slug}-${series.id}`
}

/** Extrai o hash opaco (16 hex) do final do slug. null se inválido. */
export function parseSeriesSlug(slug: string): string | null {
  const m = slug.match(/-([0-9a-f]{16})$/i)
  return m ? m[1].toLowerCase() : null
}
