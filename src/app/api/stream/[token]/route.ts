/**
 * Endpoint do proxy seguro: GET /api/stream/<token>
 *
 * O token é a URL real do stream cifrada (AES-256-CBC + HMAC). O cliente
 * nunca vê nem consegue deduzir a origem. Toda busca sai pelo proxy HTTP
 * configurado (STREAM_UPSTREAM_PROXY).
 *
 * - Playlists (.m3u8) → texto reescrito: todas as URIs viram tokens do
 *   próprio proxy (nada do host de origem vaza para a rede).
 * - Segmentos/binários → bytes idênticos ao da origem (hashing P2P válido),
 *   com suporte a Range (byte-range / fMP4).
 */

import {
  decryptStreamToken,
  fetchUpstream,
  guardBinaryThroughput,
  headersForUrl,
  rewriteM3u8Playlist,
} from '@/lib/stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params

  const target = decryptStreamToken(token ?? '')
  if (!target) {
    return new Response('Not Found', { status: 404 })
  }

  const range = request.headers.get('range')
  const looksPlaylistUrl = /\.m3u8($|[?#])/i.test(target)
  let upstream: Response
  try {
    upstream = await fetchUpstream(target, {
      headers: { ...headersForUrl(target), ...(range ? { Range: range } : {}) },
      // Playlists são minúsculas; segmentos podem ser maiores
      timeoutMs: looksPlaylistUrl ? 12_000 : 25_000,
      // Cliente sumiu (troca de canal/aba) → aborta a busca na origem
      signal: request.signal,
    })
  } catch {
    return new Response('Bad Gateway', { status: 502 })
  }

  if (!upstream.ok && upstream.status !== 206) {
    // Origem respondeu erro (404/403/500…) → repassa o status sem expor nada
    return new Response(null, { status: upstream.status })
  }

  const contentType = upstream.headers.get('content-type') ?? ''
  const isPlaylist = looksPlaylistUrl || /mpegurl/i.test(contentType)

  if (isPlaylist) {
    const text = await upstream.text()
    // Base para resolver URIs relativas: URL final (após redirects) se válida
    const base =
      upstream.url && /^https?:\/\//i.test(upstream.url) ? upstream.url : target
    const rewritten = rewriteM3u8Playlist(text, base)
    return new Response(rewritten, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-store',
      },
    })
  }

  // Binário (segmentos TS/fMP4, chaves AES-128, etc.) → passthrough fiel
  // com guarda de throughput (proxy lento p/ vídeo → bypass direto do host)
  const guarded = guardBinaryThroughput(upstream, target)
  const headers = new Headers()
  for (const name of [
    'content-type',
    'accept-ranges',
    'content-range',
    'etag',
    'last-modified',
  ]) {
    const value = upstream.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (
    !upstream.headers.has('content-encoding') &&
    upstream.headers.has('content-length')
  ) {
    headers.set('content-length', upstream.headers.get('content-length') as string)
  }
  // Segmentos são imutáveis → cache agressivo reduz hits na origem
  headers.set('Cache-Control', 'public, max-age=86400')

  return new Response(guarded.body, { status: upstream.status, headers })
}
