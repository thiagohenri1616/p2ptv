import { Client } from 'ssh2'
const cmd = process.argv[2] ?? 'systemctl status p2ptv --no-pager -l | head -30'
const conn = new Client()
conn.on('ready', () => {
  conn.exec(cmd, (err, stream) => {
    if (err) { console.error(err.message); process.exit(1) }
    stream.on('close', () => { conn.end(); process.exit(0) })
      .on('data', (d: Buffer) => process.stdout.write(d.toString()))
      .stderr.on('data', (d: Buffer) => process.stdout.write(d.toString()))
  })
}).connect({ host: '177.155.199.104', port: 22, username: 'root', password: '3zmv4FQG172Ib8aToQ', readyTimeout: 30000 })
