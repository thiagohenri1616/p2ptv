/**
 * Tipos compartilhados da biblioteca VOD (filmes e séries do XC) —
 * client-safe. Reflete exatamente as respostas de /api/vod/*.
 *
 * Nenhuma URL de origem aparece aqui: os streams saem sempre como
 * `/api/vod/<token>` cifrado (pôsteres/capas são CDNs públicas de imagem).
 */

export interface VodCategory {
  id: string
  /** Nome exibido (prefixo "Filmes |"/"Séries |" removido no servidor). */
  name: string
  count: number
}

export interface VodMovie {
  kind: 'movie'
  id: string
  name: string
  categoryId: string
  /** Pôster (CDN pública de imagens). */
  poster: string | null
  /** Ano extraído do próprio nome, ex.: "A Casa da Árvore (2023)". */
  year: string | null
  rating: number | null
  /** Container do arquivo (mp4/mkv/avi…) — metadado, sem URL. */
  ext: string
}

export interface VodSeriesItem {
  kind: 'series'
  id: string
  name: string
  categoryId: string
  /** Capa (CDN pública de imagens). */
  poster: string | null
  rating: number | null
  genre: string | null
}

export type VodItem = VodMovie | VodSeriesItem

export interface VodSource {
  ok: boolean
  fetchedAt: string
  error?: string
}

export interface VodListResponse {
  items: VodItem[]
  total: number
  page: number
  pageSize: number
  source: VodSource
}

export interface VodCategoriesResponse {
  categories: VodCategory[]
  total: number
  source: VodSource
}

export interface VodEpisode {
  id: string
  season: number
  num: number
  title: string
  /** Extensão do container (mp4/mkv/avi…). */
  ext: string
  /** Duração "01:21:00" quando a fonte informa. */
  duration: string | null
  /** Thumb do episódio (CDN pública) se houver. */
  image: string | null
  plot: string | null
}

export interface VodSeriesInfo {
  id: string
  name: string
  categoryId: string
  cover: string | null
  backdrop: string | null
  plot: string | null
  genre: string | null
  cast: string | null
  releaseDate: string | null
  rating: number | null
  /** Temporadas em ordem: seasons[0] = temporada 1. */
  seasons: VodEpisode[][]
  source: VodSource
}

export interface VodPlayResponse {
  /** Sempre `/api/vod/<token>` — nunca a URL real. */
  url: string
}

/** Alvo de reprodução VOD (filme ou episódio). */
export interface VodSelection {
  type: 'movie' | 'episode'
  id: string
  name: string
  /** Rótulo da categoria/página, ex.: "Filmes · Ação" ou "Séries". */
  categoryLabel: string
  /** Pôster/capa para o painel do player. */
  poster: string | null
  /** Extensão do container (episódios); filmes resolvem no servidor. */
  ext?: string
}
