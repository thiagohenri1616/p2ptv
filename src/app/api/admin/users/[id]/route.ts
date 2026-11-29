import { NextResponse } from 'next/server'
import { requireAdmin, hashPassword } from '@/lib/auth.server'
import { db } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface Ctx {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    await requireAdmin()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    return NextResponse.json({ error: 'Acesso restrito.' }, { status })
  }

  const { id } = await ctx.params
  const body = (await request.json().catch(() => ({}))) as {
    name?: string
    email?: string
    phone?: string
    password?: string
    role?: string
    active?: boolean
  }

  const data: Record<string, unknown> = {}
  if (body.name !== undefined) data.name = body.name.trim() || null
  if (body.email !== undefined) data.email = body.email.trim().toLowerCase() || null
  if (body.phone !== undefined) data.phone = body.phone.replace(/\D/g, '') || null
  if (body.password) {
    if (body.password.length < 6) {
      return NextResponse.json({ error: 'Senha deve ter ao menos 6 caracteres.' }, { status: 400 })
    }
    data.passwordHash = hashPassword(body.password)
  }
  if (body.role !== undefined) data.role = body.role === 'admin' ? 'admin' : 'user'
  if (body.active !== undefined) {
    data.active = body.active
    if (!body.active) await db.session.deleteMany({ where: { userId: id } })
  }

  try {
    const user = await db.user.update({ where: { id }, data })
    return NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, active: user.active },
    })
  } catch {
    return NextResponse.json({ error: 'Usuário não encontrado.' }, { status: 404 })
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const admin = await requireAdmin()
    const { id } = await ctx.params
    if (admin.id === id) {
      return NextResponse.json({ error: 'Você não pode excluir a si mesmo.' }, { status: 400 })
    }
    await db.session.deleteMany({ where: { userId: id } })
    await db.user.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    const status = (err as { status?: number }).status ?? 404
    return NextResponse.json({ error: 'Não foi possível excluir.' }, { status })
  }
}
