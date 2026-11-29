import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { getSeriesInfo, vodEpisodePlayUrl } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/vod/series-info?id=<id-opaco-ou-bruto> → temporadas + episódios.
 *
 * Cada episódio sai com `url` pronta (`/api/vod/<token>` cifrado) — o
 * cliente nunca monta URL nem vê o id real do painel. O app de TV ignora
 * o campo extra; as páginas web usam diretamente.
 */
export async function GET(request: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const url = new URL(request.url)
  const id = (url.searchParams.get('id') ?? '').trim()
  if (!id) return NextResponse.json({ error: 'Série não informada.' }, { status: 400 })

  try {
    const data = await getSeriesInfo(id)
    const payload = {
      ...data,
      seasons: data.seasons.map((list) =>
        list.map((e) => ({ ...e, url: vodEpisodePlayUrl(e.id, e.ext) }))
      ),
    }
    return NextResponse.json(payload)
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502
    if (status !== 502) {
      return NextResponse.json({ error: (err as Error).message }, { status })
    }
    console.error('[vod/series-info]', err)
    return NextResponse.json(
      { error: 'Falha ao carregar a série. Tente novamente.' },
      { status: 502 }
    )
  }
}
