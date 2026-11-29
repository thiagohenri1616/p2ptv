/** Diagnóstico rápido na VPS:  bun scripts/vps-diag.ts "comando" */
import { Client } from 'ssh2'
const conn = new Client()
const cmd = process.argv[2] ?? 'systemctl status caddy --no-pager -l | head -30'
conn.on('ready', () => {
  conn.exec(cmd, (err, stream) => {
    if (err) { console.error(err.message); process.exit(1) }
    stream.on('data', (d: Buffer) => process.stdout.write(d))
    stream.stderr.on('data', (d: Buffer) => process.stderr.write(d))
    stream.on('close', () => { conn.end(); process.exit(0) })
  })
}).connect({ host: '177.155.199.104', port: 22, username: 'root', password: '3zmv4FQG172Ib8aToQ', readyTimeout: 30_000 })
