/**
 * /api/admin/xc — cadastro de servidores Xtream Codes (somente ADMIN).
 *
 * O app não usa XC para listar canais; este registro é apenas do
 * administrador (por isso a senha é devolvida no GET do painel).
 *
 * GET  → { servers: [...] }
 * POST → { name, host, username, password } (host normalizado com http://)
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
  host = host.replace(/\/+$/, '')
  return host
}

export async function GET() {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json(
      { error: 'Acesso restrito ao administrador.' },
      { status: 401 }
    )
  }

  const servers = await db.xcServer.findMany({ orderBy: { createdAt: 'asc' } })
  return NextResponse.json({ servers })
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json(
      { error: 'Acesso restrito ao administrador.' },
      { status: 401 }
    )
  }

  let body: { name?: unknown; host?: unknown; username?: unknown; password?: unknown } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    // corpo ausente/inválido — validado abaixo
  }

  const name = String(body.name ?? '').trim()
  const host = normalizeHost(String(body.host ?? ''))
  const username = String(body.username ?? '').trim()
  const password = String(body.password ?? '')

  if (!name || !body.host || !username || !password) {
    return NextResponse.json(
      { error: 'Informe nome, host, usuário e senha do servidor.' },
      { status: 400 }
    )
  }

  const server = await db.xcServer.create({
    data: { name, host, username, password },
  })

  return NextResponse.json({ server }, { status: 201 })
}
