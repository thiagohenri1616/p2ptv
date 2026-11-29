/**
 * Endpoint do proxy VOD: GET /api/vod/<token>
 *
 * O token cifra a URL do painel XC (`/movie/{u}/{p}/{id}.mp4` ou
 * `/series/...`). Credenciais e hosts de origem nunca aparecem em payloads.
 *
 * Fluxo (os mp4 do painel usam REDIRECIONAMENTO 302 para outro domínio —
 * uma CDN que bloqueia IPs de datacenter com 401):
 *  1. Busca no servidor seguindo o redirect (Range suportado). Se ok →
 *     repassa os bytes (origem 100% oculta);
 *  2. Se a CDN recusar o egress do servidor (401/403), devolve `302` para a
 *     URL FINAL (Response.url — sem credenciais) e o navegador do usuário,
 *     no IP residencial dele, busca o mp4 direto (mesmo comportamento dos
 *     players de IPTV). A URL do painel (com credenciais) nunca é exposta.
 */

import {
  decryptStreamToken,
  fetchUpstream,
  headersForUrl,
} from '@/lib/stream-proxy'
import { isVodPanelUrl } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function passthrough(upstream: Response): Response {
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
  if (!upstream.headers.has('content-encoding') && upstream.headers.has('content-length')) {
    headers.set('content-length', upstream.headers.get('content-length') as string)
  }
  headers.set('Cache-Control', 'public, max-age=3600')
  return new Response(upstream.body, { status: upstream.status, headers })
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params

  const target = decryptStreamToken(token ?? '')
  if (!target || !isVodPanelUrl(target)) {
    return new Response('Not Found', { status: 404 })
  }

  const range = request.headers.get('range')

  try {
    const upstream = await fetchUpstream(target, {
      headers: { ...headersForUrl(target), ...(range ? { Range: range } : {}) },
      timeoutMs: 30_000,
      redirect: 'follow',
      signal: request.signal,
    })

    if (upstream.ok || upstream.status === 206) {
      return passthrough(upstream)
    }

    // CDN bloqueou o IP do servidor (401/403) → 302 para a URL FINAL
    // (após o redirect do painel — NÃO contém credenciais)
    if (upstream.status === 401 || upstream.status === 403) {
      const finalUrl = /^https?:\/\//i.test(upstream.url ?? '') ? upstream.url : ''
      if (finalUrl && finalUrl !== target) {
        return new Response(null, {
          status: 302,
          headers: { Location: finalUrl, 'Cache-Control': 'no-store' },
        })
      }
    }

    return new Response(null, { status: upstream.status })
  } catch {
    return new Response('Bad Gateway', { status: 502 })
  }
}
