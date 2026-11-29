import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { listVod } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/vod/list?type=movies|series&category=&search=&page=&pageSize=
 * Paginação server-side sobre o índice em memória (32 mil+ itens).
 */
export async function GET(request: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const url = new URL(request.url)
  const type = url.searchParams.get('type') === 'series' ? 'series' : 'movies'
  const category = (url.searchParams.get('category') ?? 'all').trim() || 'all'
  const search = (url.searchParams.get('search') ?? '').slice(0, 80).trim()
  const page = Number(url.searchParams.get('page') ?? '1')
  const pageSize = Number(url.searchParams.get('pageSize') ?? '60')

  try {
    const data = await listVod({ type, category, search, page, pageSize })
    return NextResponse.json(data)
  } catch (err) {
    console.error('[vod/list]', err)
    return NextResponse.json(
      { error: 'Falha ao carregar o catálogo. Tente novamente.' },
      { status: 502 }
    )
  }
}
