/**
 * HTTPS na VPS via NGINX (já existente, serve outros sites do usuário).
 *
 * Uso:  bun scripts/vps-https.ts
 *
 * Passos:
 *   1. Remove o caddy zumbi/serviço (libera porta 2019; nginx fica com 80/443)
 *   2. Vhost nginx 177-155-199-104.sslip.io → 127.0.0.1:4100 (proxy reverso,
 *      streaming /api/stream/ sem buffering para vídeo fluir)
 *   3. Certificado Let's Encrypt via certbot --nginx (redirect HTTP→HTTPS)
 *   4. Verificação local
 */
import { Client } from 'ssh2'

const HOST = process.env.VPS_HOST ?? '177.155.199.104'
const PASSWORD = process.env.VPS_PASSWORD ?? '3zmv4FQG172Ib8aToQ'
const DOMAIN = '177-155-199-104.sslip.io'

const conn = new Client()

function execRemote(cmd: string, label: string, failOnCode = true): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label}`)), 5 * 60_000)
    conn.exec(cmd, (err, stream) => {
      if (err) { clearTimeout(timer); return reject(err) }
      let out = ''
      stream.on('data', (d: Buffer) => { out += d.toString(); process.stdout.write(d) })
      stream.stderr.on('data', (d: Buffer) => { out += d.toString(); process.stderr.write(d) })
      stream.on('close', (code) => {
        clearTimeout(timer)
        if (failOnCode && code !== 0) return reject(new Error(`Falhou (${label}): exit=${code}`))
        resolve(out)
      })
    })
  })
}

const NGINX_SITE = `# P2P TV — proxy reverso para o app Next.js (gerado por scripts/vps-https.ts)
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    # Streaming de vídeo: sem buffering e com timeouts generosos
    location /api/stream/ {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 300s;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location / {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
`

conn.on('ready', async () => {
  try {
    console.log('▶ 1/4 Removendo caddy (serviço + processo zumbi da porta 2019)…')
    await execRemote(
      'systemctl disable --now caddy 2>/dev/null; pkill -x caddy 2>/dev/null; sleep 1; ' +
      'ss -tlnp | grep 2019 || echo "porta 2019 livre"',
      'remove caddy'
    )

    console.log('\n▶ 2/4 Instalando vhost nginx…')
    await execRemote(
      `cat > /etc/nginx/sites-available/p2ptv << 'NGINX_EOF'\n${NGINX_SITE}NGINX_EOF\n` +
      'ln -sf /etc/nginx/sites-available/p2ptv /etc/nginx/sites-enabled/p2ptv && ' +
      'nginx -t && systemctl reload nginx',
      'vhost nginx'
    )

    console.log('\n▶ 3/4 Certificado Let\'s Encrypt (certbot --nginx)…')
    await execRemote(
      'command -v certbot >/dev/null && dpkg -s python3-certbot-nginx >/dev/null 2>&1 || ' +
      'apt-get install -y python3-certbot-nginx',
      'plugin certbot-nginx'
    )
    await execRemote(
      `certbot --nginx -d ${DOMAIN} --non-interactive --agree-tos ` +
      `-m suporte@p2ptv.app --redirect --keep-until-expiring`,
      'certbot'
    )

    console.log('\n▶ 4/4 Verificação local…')
    await execRemote(
      `curl -s -o /dev/null -w 'http  -> %{http_code}\\n' http://${DOMAIN}/ ` +
      `&& curl -s -o /dev/null -w 'https -> %{http_code}\\n' https://${DOMAIN}/privacy.html`,
      'verificação local'
    )

    console.log(`\n✅ HTTPS ativo: https://${DOMAIN}/`)
    conn.end()
    process.exit(0)
  } catch (e) {
    console.error('\n❌ Falhou:', e instanceof Error ? e.message : e)
    conn.end()
    process.exit(1)
  }
})

conn.on('error', (err: Error) => {
  console.error('❌ SSH:', err.message)
  process.exit(1)
})

conn.connect({ host: HOST, port: 22, username: 'root', password: PASSWORD, readyTimeout: 30_000 })
