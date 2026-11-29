import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { resolveStream } from '@/lib/alexdev.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/stream-url?channel=<id|número>
 * Devolve apenas `{ live, url }` — a url é SEMPRE `/api/stream/<token>`.
 */
export async function GET(request: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const url = new URL(request.url)
  const channel = (url.searchParams.get('channel') ?? '').trim()
  if (!channel) {
    return NextResponse.json({ error: 'Transmissão não informada.' }, { status: 400 })
  }
  // refresh=1 → revalida o stream na origem mesmo com URL em cache
  // (a fonte rotaciona stream URLs; o cliente pede refresh quando o player falha)
  const refresh = url.searchParams.get('refresh') === '1'

  try {
    const resolved = await resolveStream(channel, { refresh })
    if (!resolved.live || !resolved.url) {
      return NextResponse.json({
        live: false,
        url: null,
        error: resolved.error ?? 'Transmissão fora do ar agora.',
      })
    }
    return NextResponse.json({ live: true, url: resolved.url })
  } catch (err) {
    console.error('[stream-url]', err)
    return NextResponse.json(
      { live: false, url: null, error: 'Falha ao abrir a transmissão. Tente novamente.' },
      { status: 502 }
    )
  }
}
