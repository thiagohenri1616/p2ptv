import { NextResponse } from 'next/server'
import { requireAdmin, hashPassword } from '@/lib/auth.server'
import { db } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requireAdmin()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ error: 'Acesso restrito.' }, { status })
  }

  const users = await db.user.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      active: true,
      createdAt: true,
      _count: { select: { sessions: true } },
    },
  })
  return NextResponse.json({
    users: users.map(({ _count, ...u }) => ({ ...u, sessions: _count.sessions })),
  })
}

export async function POST(request: Request) {
  let admin
  try {
    admin = await requireAdmin()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ error: 'Acesso restrito.' }, { status })
  }

  const body = (await request.json().catch(() => ({}))) as {
    name?: string
    email?: string
    phone?: string
    password?: string
    role?: string
  }
  const email = body.email?.trim().toLowerCase() || null
  const phone = body.phone?.replace(/\D/g, '') || null
  const password = body.password ?? ''
  if (!password || password.length < 6) {
    return NextResponse.json({ error: 'Senha deve ter ao menos 6 caracteres.' }, { status: 400 })
  }
  if (!email && !phone) {
    return NextResponse.json({ error: 'Informe e-mail e/ou número.' }, { status: 400 })
  }

  try {
    const user = await db.user.create({
      data: {
        name: body.name?.trim() || null,
        email,
        phone,
        passwordHash: hashPassword(password),
        role: body.role === 'admin' ? 'admin' : 'user',
        active: true,
      },
    })
    return NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role },
      by: admin.id,
    })
  } catch (err) {
    const message = err instanceof Error && err.message.includes('Unique')
      ? 'E-mail ou número já cadastrado.'
      : 'Falha ao criar usuário.'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
