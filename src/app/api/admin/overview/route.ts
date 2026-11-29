import { NextResponse } from 'next/server'
import { requireAdmin, getSetting } from '@/lib/auth.server'
import { db } from '@/lib/db'
import { isStrictProxy } from '@/lib/stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requireAdmin()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ error: 'Acesso restrito.' }, { status })
  }

  const [users, sessions, streams24h] = await Promise.all([
    db.user.count(),
    db.session.count(),
    Promise.resolve(0),
  ])

  const [catalog, epg] = await Promise.all([
    (await import('@/lib/alexdev.server')).getCatalog(),
    (await import('@/lib/epg.server')).getEpg(),
  ])

  return NextResponse.json({
    users,
    sessions,
    streams24h,
    proxyStrict: isStrictProxy(),
    catalog: {
      ok: catalog.source.ok,
      fetchedAt: catalog.source.fetchedAt,
      channels: catalog.channels.length,
      events: catalog.events.length,
      categories: catalog.categories.length,
      error: catalog.source.error,
    },
    epg: {
      ok: epg.source.ok,
      fetchedAt: epg.source.fetchedAt,
      channels: Object.keys(epg.epg).length,
      upstream: epg.source.channels,
      error: epg.source.error,
    },
    streamSecretSource: (await getSetting('stream_strict_proxy')) === '1' ? 'setting' : 'env',
  })
}
