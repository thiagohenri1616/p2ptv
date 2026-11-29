/**
 * Deploy do P2P TV na VPS — http://177.155.199.104:4100 (systemd: p2ptv).
 *
 * Uso:  bun scripts/deploy-vps.ts
 *       VPS_PASSWORD=... bun scripts/deploy-vps.ts   (senha via env, opcional)
 *
 * Fluxo: tar do projeto (SEM segredos/db/node_modules) → SFTP → extrair em
 * /opt/p2ptv → bun install → prisma db push → next build (standalone, o
 * script "build" do package.json já copia .next/static e public) → restart
 * do systemd p2ptv → healthcheck interno.
 *
 * O /opt/p2ptv/.env da VPS (STREAM_PROXY_SECRET etc.) NUNCA é sobrescrito —
 * o tar não inclui .env nem db/ (SQLite de produção fica intacto).
 */
import { Client, type ConnectConfig } from 'ssh2'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const HOST = process.env.VPS_HOST ?? '177.155.199.104'
const USER = 'root'
const PASSWORD = process.env.VPS_PASSWORD ?? '3zmv4FQG172Ib8aToQ'
const REMOTE_DIR = '/opt/p2ptv'
const APP_PORT = 4100
const STEP_TIMEOUT_MS = 10 * 60_000

const PROJECT = path.resolve(import.meta.dir, '..')
const TAR_PATH = '/tmp/p2ptv-deploy.tar.gz'

/* 1) Tar do código (exclui tudo que é local/segredo) */
console.log('▶ Empacotando código…')
execSync(
  `tar czf ${TAR_PATH} ` +
    [
      'node_modules',
      '.next',
      '.git',
      'db',
      '.env',
      '.env.*',
      'dist',
      'download',
      'upload',
      'webos',
      'tests',
      '.zscripts',
      'skills',
      'dev.log',
      'server.log',
      'worklog.md',
      'tsconfig.tsbuildinfo',
    ]
      .map((e) => `--exclude=${e}`)
      .join(' ') +
    ` -C ${PROJECT} .`,
  { stdio: ['ignore', 'ignore', 'inherit'] }
)
const tarBuf = fs.readFileSync(TAR_PATH)
console.log(`  tar: ${(tarBuf.length / 1024 / 1024).toFixed(1)} MB`)

/* 2) Conexão SSH + helpers */
const conn = new Client()

type ShellOutput = { stdout: string; stderr: string; code: number | null }

function execRemote(cmd: string, label: string): Promise<ShellOutput> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timeout na etapa: ${label}`)),
      STEP_TIMEOUT_MS
    )
    conn.exec(cmd, (err, stream) => {
      if (err) {
        clearTimeout(timer)
        return reject(err)
      }
      let stdout = ''
      let stderr = ''
      stream.on('data', (d: Buffer) => {
        stdout += d.toString()
        process.stdout.write(d)
      })
      stream.stderr.on('data', (d: Buffer) => {
        stderr += d.toString()
        process.stderr.write(d)
      })
      stream.on('close', (code: number | null) => {
        clearTimeout(timer)
        resolve({ stdout, stderr, code })
      })
    })
  })
}

async function runStep(cmd: string, label: string, failOnCode = true) {
  console.log(`\n▶ ${label}…`)
  const out = await execRemote(cmd, label)
  if (failOnCode && out.code !== 0) {
    throw new Error(`Etapa falhou (${label}): exit=${out.code}`)
  }
  return out
}

conn.on('ready', async () => {
  try {
    /* 3) SFTP: envia o tar */
    await new Promise<void>((resolve, reject) => {
      conn.sftp((err: Error | null, sftp) => {
        if (err) return reject(err)
        const ws = sftp.createWriteStream('/tmp/p2ptv-deploy.tar.gz')
        ws.on('error', reject)
        ws.on('close', () => resolve())
        ws.end(tarBuf)
      })
    })
    console.log('\n▶ Tar enviado via SFTP.')

    await runStep(`mkdir -p ${REMOTE_DIR}`, 'Garantindo diretório')

    /* 3.5) Limpa código antigo ANTES de extrair: o tar extrai por cima mas
     * NÃO apaga arquivos que deixaram de existir no projeto — restos de
     * builds anteriores (ex.: src/app/api/xc, src/app/api/live,
     * src/components/vod) ficavam na VPS e quebravam o next build. */
    await runStep(
      `cd ${REMOTE_DIR} && rm -rf src public scripts prisma .next`,
      'Limpando código antigo (src/public/scripts/prisma/.next)'
    )

    /* 4) Extrai por cima (mantém .env e db/ da VPS) */
    await runStep(
      `cd ${REMOTE_DIR} && tar xzf /tmp/p2ptv-deploy.tar.gz && rm -f /tmp/p2ptv-deploy.tar.gz`,
      'Extraindo código'
    )

    /* 5) Dependências + schema + build standalone
     * db push SEM --accept-data-loss: se houver drift destrutivo
     * (ex.: coluna deixando de ser nullable), o deploy FALHA em vez de
     * aplicar perda de dados em produção. Corrija o schema e rode de novo. */
    await runStep(`cd ${REMOTE_DIR} && bun install`, 'bun install')
    await runStep(
      `cd ${REMOTE_DIR} && bunx prisma db push`,
      'prisma db push (sem aceitar perda de dados)'
    )
    await runStep(`cd ${REMOTE_DIR} && bun run build`, 'next build (standalone)')

    /* 6) Reinicia o serviço e checa saúde */
    await runStep('systemctl restart p2ptv', 'restart p2ptv.service')
    await new Promise((r) => setTimeout(r, 3000))
    const health = await runStep(
      `systemctl is-active p2ptv && curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:${APP_PORT}/`,
      'Healthcheck',
      false
    )
    const httpCode = (health.stdout.match(/(\d{3})\s*$/) ?? [])[1]
    if (httpCode !== '200') {
      throw new Error(`Healthcheck falhou: http=${httpCode ?? '??'} (veja systemctl status p2ptv)`)
    }

    console.log(`\n✅ Deploy concluído — http://${HOST}:${APP_PORT}`)
    conn.end()
    process.exit(0)
  } catch (e) {
    console.error('\n❌ Deploy falhou:', e instanceof Error ? e.message : e)
    console.error('   Logs: ssh root@' + HOST + ' journalctl -u p2ptv -n 100')
    conn.end()
    process.exit(1)
  }
})

conn.on('error', (err: Error) => {
  console.error('❌ Erro de conexão SSH:', err.message)
  process.exit(1)
})

const cfg: ConnectConfig = {
  host: HOST,
  port: 22,
  username: USER,
  password: PASSWORD,
  readyTimeout: 30_000,
}
conn.connect(cfg)
