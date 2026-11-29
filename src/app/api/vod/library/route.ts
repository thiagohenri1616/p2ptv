import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { getVodLibrary } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/vod/library?type=movies|series
 * Biblioteca COMPLETA (categorias + todos os itens) com ids opacos
 * (HMAC 16 hex) — usada pelas páginas web que filtram no cliente.
 * O id numérico do painel nunca sai do servidor.
 */
export async function GET(request: Request) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })

  const url = new URL(request.url)
  const type = url.searchParams.get('type') === 'series' ? 'series' : 'movies'

  try {
    const data = await getVodLibrary(type)
    return NextResponse.json(data)
  } catch (err) {
    console.error('[vod/library]', err)
    return NextResponse.json(
      { error: 'Falha ao carregar a biblioteca. Tente novamente.' },
      { status: 502 }
    )
  }
}
