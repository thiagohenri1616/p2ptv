import { NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  createSession,
  ensureAdminSeed,
  isSecureRequest,
  sessionCookieOptions,
  verifyPassword,
} from '@/lib/auth.server'
import { db } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      login?: string
      email?: string
      phone?: string
      password?: string
    }
    const identifier = (body.login ?? body.email ?? body.phone ?? '').trim().toLowerCase()
    const password = body.password ?? ''
    if (!identifier || !password) {
      return NextResponse.json(
        { error: 'Informe e-mail ou número e a senha.' },
        { status: 400 }
      )
    }

    await ensureAdminSeed()

    const isPhone = /^[0-9+\-() ]{8,20}$/.test(identifier) && !identifier.includes('@')
    const digits = identifier.replace(/\D/g, '')
    const user = await db.user.findFirst({
      where: isPhone
        ? { phone: { in: [digits, identifier] } }
        : { email: identifier },
    })
    if (!user || !user.active || !verifyPassword(password, user.passwordHash)) {
      return NextResponse.json({ error: 'Credenciais inválidas.' }, { status: 401 })
    }

    const token = await createSession(user.id, request.headers.get('user-agent'))
    const res = NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
    })
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(isSecureRequest(request)))
    return res
  } catch (err) {
    console.error('[auth/login]', err)
    return NextResponse.json({ error: 'Falha ao entrar. Tente novamente.' }, { status: 500 })
  }
}
