/**
 * Fix pontual: recria o hash da senha do admin na VPS no formato atual
 * (`scrypt:<saltHex>:<keyHex64B>`) e promove para role=admin.
 * Uso: bun scripts/vps-fix-admin.ts
 */
import { Client } from 'ssh2'
import crypto from 'node:crypto'

const HOST = '177.155.199.104'
const PASSWORD = process.env.VPS_PASSWORD ?? '3zmv4FQG172Ib8aToQ'

/* Mesmo algoritmo de src/lib/auth.server.ts (hashPassword) */
const salt = crypto.randomBytes(16).toString('hex')
const key = crypto.scryptSync('admin123', salt, 64).toString('hex')
const hash = `scrypt:${salt}:${key}`

const js = `import {PrismaClient} from '@prisma/client'
const db = new PrismaClient()
db.user.update({ where: { email: 'admin@p2ptv.com' }, data: { passwordHash: '${hash}', role: 'admin', active: true, phone: '11999990000' } }).then((u) => { console.log('OK', u.email, u.role, u.passwordHash.slice(0, 14)); process.exit(0) }).catch((e) => { console.error('ERR', e.message); process.exit(1) })`

const conn = new Client()
conn
  .on('ready', () => {
    conn.exec(`cd /opt/p2ptv && bun -e "${js}"`, (err, stream) => {
      if (err) {
        console.error('SSH exec error:', err.message)
        conn.end()
        process.exit(1)
      }
      let out = ''
      stream.on('data', (d: Buffer) => (out += d.toString()))
      stream.stderr.on('data', (d: Buffer) => process.stderr.write(d))
      stream.on('close', () => {
        console.log(out)
        conn.end()
        process.exit(0)
      })
    })
  })
  .on('error', (err: Error) => {
    console.error('SSH error:', err.message)
    process.exit(1)
  })
  .connect({ host: HOST, port: 22, username: 'root', password: PASSWORD, readyTimeout: 30_000 })
