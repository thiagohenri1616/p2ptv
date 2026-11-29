/**
 * GET /api/img/<token> — proxy de imagens (logos de canais/times).
 *
 * Token = URL da imagem cifrada (determinística). Hosts limitados à
 * allowlist das fontes usadas pelo app — nada de proxy aberto.
 */

import {
  decryptStreamToken,
  fetchUpstream,
  headersForUrl,
} from '@/lib/stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ALLOWED_SUFFIXES = [
  'faz-o-eli.online',
  '365scores.com',
  'clarotvmais.com.br',
  'clarocdn.com.br',
]

function isAllowed(url: string): boolean {
  try {
    const host = new URL(url).host.toLowerCase()
    return ALLOWED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))
  } catch {
    return false
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params
  const target = decryptStreamToken(token ?? '')
  if (!target || !isAllowed(target)) {
    return new Response('Not Found', { status: 404 })
  }

  let upstream: Response
  try {
    upstream = await fetchUpstream(target, {
      headers: headersForUrl(target),
      timeoutMs: 12_000,
      signal: request.signal,
    })
  } catch {
    return new Response('Bad Gateway', { status: 502 })
  }

  if (!upstream.ok) return new Response(null, { status: upstream.status })

  const contentType = upstream.headers.get('content-type') ?? ''
  if (contentType && !/^(image\/|application\/octet-stream)/i.test(contentType)) {
    return new Response(null, { status: 415 })
  }

  const headers = new Headers()
  if (contentType) headers.set('Content-Type', contentType)
  headers.set('Cache-Control', 'public, max-age=86400')
  return new Response(upstream.body, { status: 200, headers })
}
