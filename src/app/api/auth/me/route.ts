import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth.server'
import { isStrictProxy } from '@/lib/stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const user = await getSessionUser()
    return NextResponse.json({ user, proxyStrict: isStrictProxy() })
  } catch {
    return NextResponse.json({ user: null, proxyStrict: false })
  }
}
