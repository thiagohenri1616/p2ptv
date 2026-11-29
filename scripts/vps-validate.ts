/**
 * Validação pós-deploy na VPS: código novo rodando, login, VOD com ids
 * opacos (library/play/series-info) e canais (EBC).
 * Uso: bun scripts/vps-validate.ts
 */
import { Client } from 'ssh2'

const HOST = '177.155.199.104'
const PASSWORD = process.env.VPS_PASSWORD ?? '3zmv4FQG172Ib8aToQ'

const remoteCmd = [
  `echo '=== SERVIÇO ==='`,
  `systemctl is-active p2ptv && systemctl show p2ptv -p ActiveEnterTimestamp --no-pager`,
  `echo '=== LOGIN ==='`,
  `curl -s -m 15 -c /tmp/vk.txt -X POST http://127.0.0.1:4100/api/auth/login -H 'Content-Type: application/json' -d '{"login":"admin@p2ptv.com","password":"admin123"}' | head -c 160; echo`,
  `echo '=== CANAIS (EBC) ==='`,
  `curl -s -m 30 -b /tmp/vk.txt http://127.0.0.1:4100/api/channels | head -c 420; echo`,
  `echo '=== VOD LIBRARY (movies) ==='`,
  `curl -s -m 120 -b /tmp/vk.txt 'http://127.0.0.1:4100/api/vod/library?type=movies' > /tmp/lib.json; bun -e "const j=JSON.parse(require('fs').readFileSync('/tmp/lib.json','utf8'));console.log('categorias:',j.categories?.length,'| filmes:',j.movies?.length,'| id amostra:',j.movies?.[0]?.id)"`,
  `echo '=== PLAY com hash ==='`,
  `H=$(bun -e "const j=JSON.parse(require('fs').readFileSync('/tmp/lib.json','utf8'));process.stdout.write(j.movies[3].id)"); echo "hash: $H"; curl -s -m 30 -b /tmp/vk.txt "http://127.0.0.1:4100/api/vod/play?type=movie&id=$H" | head -c 150; echo`,
  `echo '=== SERIES INFO com hash ==='`,
  `curl -s -m 120 -b /tmp/vk.txt 'http://127.0.0.1:4100/api/vod/library?type=series' > /tmp/ser.json; SH=$(bun -e "const j=JSON.parse(require('fs').readFileSync('/tmp/ser.json','utf8'));console.error('séries:',j.series?.length);process.stdout.write(j.series[0].id)"); echo "hash série: $SH"; curl -s -m 40 -b /tmp/vk.txt "http://127.0.0.1:4100/api/vod/series-info?id=$SH" | bun -e "const j=JSON.parse(await new Response(Bun.stdin.stream()).text());const e=j.seasons?.[0]?.[0];console.log('nome:',j.name,'| temporadas:',j.seasons?.length,'| url ep:',(e?.url||'').slice(0,42)+'…')"`,
  `echo '=== PÁGINAS ==='`,
  `for p in / /tv /filmes /series; do printf "%s -> %s\\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' -m 20 -b /tmp/vk.txt http://127.0.0.1:4100$p)"; done`,
  `rm -f /tmp/vk.txt /tmp/lib.json /tmp/ser.json`,
].join('\n')

const conn = new Client()
conn
  .on('ready', () => {
    conn.exec(remoteCmd, (err, stream) => {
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
  .connect({
    host: HOST,
    port: 22,
    username: 'root',
    password: PASSWORD,
    readyTimeout: 30_000,
  })
