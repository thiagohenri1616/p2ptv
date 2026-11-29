import { PrismaClient } from '@prisma/client'
import crypto from 'node:crypto'

/**
 * Seed idempotente: garante o administrador inicial.
 * Uso: DATABASE_URL=... bun prisma/seed.ts
 */
const prisma = new PrismaClient()

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const key = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt:${salt}:${key}`
}

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? 'admin@p2ptv.com').toLowerCase()
  const phone = process.env.ADMIN_PHONE ?? '11999990000'
  const password = process.env.ADMIN_PASSWORD ?? 'admin123'

  const existing = await prisma.user.findFirst()
  if (existing) {
    console.log(`Seed ignorado — já existe usuário (${existing.email ?? existing.phone}).`)
    return
  }
  await prisma.user.create({
    data: {
      name: 'Administrador',
      email,
      phone,
      passwordHash: hashPassword(password),
      role: 'admin',
      active: true,
    },
  })
  console.log(`Admin criado: ${email} / ${phone} / ${password}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
