/**
 * Debug: consulta a tabela User no SQLite da VPS (leitura apenas).
 * Uso: bun scripts/vps-db-check.ts
 */
import { Client } from 'ssh2'

const HOST = '177.155.199.104'
const PASSWORD = process.env.VPS_PASSWORD ?? '3zmv4FQG172Ib8aToQ'

const conn = new Client()
conn
  .on('ready', () => {
    const cmd = [
      `cd /opt/p2ptv && ls -la db/`,
      `cd /opt/p2ptv && bun -e "import {PrismaClient} from '@prisma/client'; const db=new PrismaClient(); db.user.findMany({select:{id:true,email:true,phone:true,role:true,active:true,passwordHash:true}}).then(u=>{console.log(JSON.stringify(u.map(x=>({...x,passwordHash:x.passwordHash.slice(0,20)+'...'})),null,1));process.exit(0)}).catch(e=>{console.error('ERR',e.message);process.exit(1)})"`,
    ].join(' && ')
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
