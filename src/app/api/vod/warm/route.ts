import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { warmVodCatalogs } from '@/lib/vod.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/vod/warm — dispara a carga dos catálogos VOD em segundo plano
 * (responde na hora; a 1ª navegação em Filmes/Séries já encontra o cache).
 */
export async function GET() {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  warmVodCatalogs()
  return NextResponse.json({ ok: true })
}
