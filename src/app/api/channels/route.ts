import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { getCatalog } from '@/lib/alexdev.server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 })
  const catalog = await getCatalog()
  return NextResponse.json(catalog)
}
