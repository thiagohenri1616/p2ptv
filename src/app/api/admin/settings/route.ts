import { NextResponse } from 'next/server'
import { requireAdmin, getSetting, setSetting } from '@/lib/auth.server'
import { isStrictProxy, setStrictProxy } from '@/lib/stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const STRICT_KEY = 'stream_strict_proxy'

export async function GET() {
  try {
    await requireAdmin()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ error: 'Acesso restrito.' }, { status })
  }
  return NextResponse.json({ strictProxy: isStrictProxy() })
}

export async function POST(request: Request) {
  try {
    await requireAdmin()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ error: 'Acesso restrito.' }, { status })
  }

  const body = (await request.json().catch(() => ({}))) as {
    strictProxy?: boolean
    action?: 'refreshCaches'
  }

  if (typeof body.strictProxy === 'boolean') {
    setStrictProxy(body.strictProxy)
    await setSetting(STRICT_KEY, body.strictProxy ? '1' : '0')
  }

  if (body.action === 'refreshCaches') {
    const { clearCatalogCache } = await import('@/lib/alexdev.server')
    const { clearEpgCache } = await import('@/lib/epg.server')
    clearCatalogCache()
    clearEpgCache()
  }

  return NextResponse.json({
    ok: true,
    strictProxy: isStrictProxy(),
    ...(await getSetting(STRICT_KEY) ? { persisted: true } : {}),
  })
}
