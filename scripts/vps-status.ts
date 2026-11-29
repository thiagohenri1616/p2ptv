/**
 * Debug: estado do serviço p2ptv na VPS.
 * Uso: bun scripts/vps-status.ts
 */
import { Client } from 'ssh2'

const HOST = '177.155.199.104'
const PASSWORD = process.env.VPS_PASSWORD ?? '3zmv4FQG172Ib8aToQ'

const cmd = [
  'systemctl is-active p2ptv || true',
  'ls /opt/p2ptv/ | head -20',
  'ls /opt/p2ptv/.next 2>/dev/null | head -5 || echo "SEM .next"',
  'ps aux | grep -E "bun|node" | grep -v grep | head -5',
  'journalctl -u p2ptv -n 12 --no-pager 2>/dev/null | tail -12',
].join(' ; echo "---" ; ')

const conn = new Client()
conn
  .on('ready', () => {
    conn.exec(cmd, (err, stream) => {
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
