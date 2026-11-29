import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { getVodCategories } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /api/vod/categories?type=movies|series */
export async function GET(request: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const url = new URL(request.url)
  const type = url.searchParams.get('type') === 'series' ? 'series' : 'movies'
  try {
    const data = await getVodCategories(type)
    return NextResponse.json(data)
  } catch (err) {
    console.error('[vod/categories]', err)
    return NextResponse.json(
      { error: 'Falha ao carregar categorias do conteúdo. Tente novamente.' },
      { status: 502 }
    )
  }
}
