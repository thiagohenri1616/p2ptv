/**
 * Autenticação e sessões (server-only).
 *
 * - Senha: scrypt (node:crypto) no formato `scrypt:<saltHex>:<keyHex64B>`.
 *   O salt é usado COMO STRING UTF-8 (compatível com os hashes existentes).
 * - Sessão: token opaco de 32 bytes no cookie httpOnly `p2ptv_session`;
 *   no banco vai apenas o SHA-256 do token.
 */

import crypto from 'node:crypto'
import { cookies } from 'next/headers'
import { db } from '@/lib/db'
import type { TvUser } from '@/lib/tv-types'

export const SESSION_COOKIE = 'p2ptv_session'
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000

/* ------------------------------------------------------------------ */
/* Senhas                                                              */
/* ------------------------------------------------------------------ */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const key = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt:${salt}:${key}`
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [algo, salt, key] = stored.split(':')
    if (algo !== 'scrypt' || !salt || !key) return false
    const candidate = crypto.scryptSync(password, salt, key.length / 2)
    const expected = Buffer.from(key, 'hex')
    if (candidate.length !== expected.length) return false
    return crypto.timingSafeEqual(candidate, expected)
  } catch {
    return false
  }
}

/* ------------------------------------------------------------------ */
/* Sessões                                                             */
/* ------------------------------------------------------------------ */

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex')
}

export function toPublicUser(user: {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  role: string
}): TvUser {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role }
}

/** Cria a sessão e devolve o token cru (vai no cookie). */
export async function createSession(userId: string, userAgent: string | null): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex')
  await db.session.create({
    data: {
      tokenHash: sha256(token),
      userId,
      userAgent: userAgent?.slice(0, 250) ?? null,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  })
  // Limpeza oportunista de sessões vencidas
  db.session
    .deleteMany({ where: { expiresAt: { lt: new Date() } } })
    .catch(() => undefined)
  return token
}

export async function destroySession(token: string): Promise<void> {
  await db.session.deleteMany({ where: { tokenHash: sha256(token) } })
}

/** Resolve o usuário do cookie da requisição atual (ou null). */
export async function getSessionUser(): Promise<TvUser | null> {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (!token) return null
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  })
  if (!session) return null
  if (session.expiresAt.getTime() < Date.now()) {
    db.session.delete({ where: { id: session.id } }).catch(() => undefined)
    return null
  }
  if (!session.user.active) return null
  return toPublicUser(session.user)
}

export async function requireUser(): Promise<TvUser> {
  const user = await getSessionUser()
  if (!user) {
    const err = new Error('unauthorized') as Error & { status?: number }
    err.status = 401
    throw err
  }
  return user
}

export async function requireAdmin(): Promise<TvUser> {
  const user = await requireUser()
  if (user.role !== 'admin') {
    const err = new Error('forbidden') as Error & { status?: number }
    err.status = 403
    throw err
  }
  return user
}

/* ------------------------------------------------------------------ */
/* Cookie                                                              */
/* ------------------------------------------------------------------ */

export function sessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure,
    maxAge: SESSION_TTL_MS / 1000,
  }
}

/** `secure` apenas sob HTTPS real (deploy na VPS roda em HTTP puro). */
export function isSecureRequest(request: Request): boolean {
  const proto = request.headers.get('x-forwarded-proto') ?? ''
  return proto.split(',')[0].trim() === 'https'
}

/* ------------------------------------------------------------------ */
/* Bootstrap do admin (auto-seed quando o banco está vazio)            */
/* ------------------------------------------------------------------ */

/** Garante o admin inicial em bancos recém-criados (idempotente). */
export async function ensureAdminSeed(): Promise<void> {
  try {
    const count = await db.user.count()
    if (count > 0) return
    await db.user.create({
      data: {
        name: 'Administrador',
        email: (process.env.ADMIN_EMAIL ?? 'admin@p2ptv.com').toLowerCase(),
        phone: process.env.ADMIN_PHONE ?? '11999990000',
        passwordHash: hashPassword(process.env.ADMIN_PASSWORD ?? 'admin123'),
        role: 'admin',
        active: true,
      },
    })
  } catch {
    // banco indisponível — o login falhará com o erro padrão
  }
}

/* ------------------------------------------------------------------ */
/* Configurações (Setting)                                             */
/* ------------------------------------------------------------------ */

export async function getSetting(key: string): Promise<string | null> {
  const row = await db.setting.findUnique({ where: { key } })
  return row?.value ?? null
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db.setting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  })
}
