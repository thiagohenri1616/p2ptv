/**
 * Seed do PAINEL PRÓPRIO — garante a conta padrão do P2P TV.
 * Idempotente: nunca sobrescreve a senha de conta existente.
 *
 * Uso: bun scripts/seed.ts   (o Bun carrega o .env automaticamente)
 */

import { ensureSeedUser, ADMIN_EMAIL } from '../src/lib/auth.server'

async function main(): Promise<void> {
  await ensureSeedUser()
  console.log(`[seed] conta do painel próprio pronta: ${ADMIN_EMAIL}`)
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[seed] FALHOU:', err)
    process.exit(1)
  })
