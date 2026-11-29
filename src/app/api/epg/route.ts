import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { getEpg } from '@/lib/epg.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const epg = await getEpg()
  return NextResponse.json(epg)
}
