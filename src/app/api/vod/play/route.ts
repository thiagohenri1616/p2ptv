import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { vodEpisodePlayUrl, vodMoviePlayUrl } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/vod/play?type=movie|episode&id=&ext=
 * Devolve apenas `{ url }` — sempre `/api/vod/<token>` cifrado.
 */
export async function GET(request: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const url = new URL(request.url)
  const type = url.searchParams.get('type') === 'episode' ? 'episode' : 'movie'
  const id = (url.searchParams.get('id') ?? '').trim()
  const ext = (url.searchParams.get('ext') ?? 'mp4').trim()
  if (!id) return NextResponse.json({ error: 'Conteúdo não informado.' }, { status: 400 })

  try {
    const playUrl =
      type === 'movie' ? await vodMoviePlayUrl(id) : vodEpisodePlayUrl(id, ext)
    return NextResponse.json({ url: playUrl })
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502
    if (status !== 502) {
      return NextResponse.json({ error: (err as Error).message }, { status })
    }
    console.error('[vod/play]', err)
    return NextResponse.json({ error: 'Falha ao abrir o conteúdo.' }, { status: 502 })
  }
}
