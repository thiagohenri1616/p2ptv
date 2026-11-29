/**
 * /api/admin/xc/[id] — edição e exclusão de servidores Xtream Codes
 * (somente ADMIN).
 *
 * PATCH  → { name?, host?, username?, password?, enabled? }
 * DELETE → { ok: true }
 */

import { NextRequest, NextResponse } from 'next/server'

import { requireAdmin } from '@/lib/auth.server'
import { db } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Garante scheme http(s):// e remove barra final. */
function normalizeHost(raw: string): string {
  let host = raw.trim()
  if (!/^https?:\/\//i.test(host)) host = `http://${host}`
  return host.replace(/\/+$/, '')
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json(
      { error: 'Acesso restrito ao administrador.' },
      { status: 401 }
    )
  }

  const { id } = await context.params

  const target = await db.xcServer.findUnique({ where: { id } })
  if (!target) {
    return NextResponse.json({ error: 'Servidor não encontrado.' }, { status: 404 })
  }

  let body: { name?: unknown; host?: unknown; username?: unknown; password?: unknown; enabled?: unknown } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    // corpo ausente/inválido — validado abaixo
  }

  const data: {
    name?: string
    host?: string
    username?: string
    password?: string
    enabled?: boolean
  } = {}

  if (body.name !== undefined) {
    const name = String(body.name).trim()
    if (!name) return NextResponse.json({ error: 'O nome não pode ficar vazio.' }, { status: 400 })
    data.name = name
  }

  if (body.host !== undefined) {
    const host = normalizeHost(String(body.host))
    if (!host) return NextResponse.json({ error: 'O host não pode ficar vazio.' }, { status: 400 })
    data.host = host
  }

  if (body.username !== undefined) {
    const username = String(body.username).trim()
    if (!username) return NextResponse.json({ error: 'O usuário não pode ficar vazio.' }, { status: 400 })
    data.username = username
  }

  if (body.password !== undefined) {
    const password = String(body.password)
    if (!password) return NextResponse.json({ error: 'A senha não pode ficar vazia.' }, { status: 400 })
    data.password = password
  }

  if (body.enabled !== undefined) {
    data.enabled = Boolean(body.enabled)
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nada para atualizar.' }, { status: 400 })
  }

  const server = await db.xcServer.update({ where: { id }, data })
  return NextResponse.json({ server })
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json(
      { error: 'Acesso restrito ao administrador.' },
      { status: 401 }
    )
  }

  const { id } = await context.params

  const target = await db.xcServer.findUnique({ where: { id } })
  if (!target) {
    return NextResponse.json({ error: 'Servidor não encontrado.' }, { status: 404 })
  }

  await db.xcServer.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
