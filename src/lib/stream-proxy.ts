/**
 * Proxy seguro de streams (server-only).
 *
 * Objetivo: nenhuma URL de origem dos streams pode aparecer na rede
 * (nem no bundle JS, nem nas requisições do player, nem nas playlists
 * reescritas, nem nos anúncios P2P nos trackers).
 *
 * Como funciona:
 * 1. As URLs reais ficam apenas no servidor (`alexdev.server.ts`).
 * 2. O servidor entrega ao cliente apenas `/api/stream/<token>`, onde o
 *    token é a URL real cifrada com AES-256-CBC + HMAC-SHA256.
 * 3. O token é DETERMINÍSTICO (IV derivado da própria URL via HMAC):
 *    a mesma URL origem gera sempre o mesmo token. Isso é essencial para
 *    o P2P — todos os clientes compartilham exatamente os mesmos nomes de
 *    segmento, e as playlists ao vivo (que são recarregadas a cada poucos
 *    segundos) continuam anunciando os mesmos segmentos entre os peers.
 * 4. Ao receber um token, o servidor descriptografa, busca o conteúdo na
 *    origem (passando pelo proxy HTTP de saída configurado) e:
 *      - playlists (.m3u8): reescreve TODAS as URIs para tokens do proxy
 *        (inclusive URI="", chaves, mapas, áudios, iframes e qualquer URL
 *        absoluta residual — nada do host de origem vaza);
 *      - segmentos/binários: repassa os bytes idênticos (byte-identical)
 *        para que o hashing do P2P Media Loader continue válido.
 * 5. Todo o tráfego de saída usa o proxy HTTP configurado
 *    (STREAM_UPSTREAM_PROXY, ex.: http://177.155.199.104:3128), com
 *    circuit breaker e fallback direto caso o proxy esteja indisponível.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Proxy HTTP de saída usado para buscar os canais na origem. */
const UPSTREAM_PROXY = (
  process.env.STREAM_UPSTREAM_PROXY ?? 'http://177.155.199.104:3128'
).trim()

/**
 * Modo estrito: quando ativo (`STREAM_UPSTREAM_STRICT=1` no boot, ou via
 * painel admin em runtime), TODA busca passa obrigatoriamente pelo proxy —
 * sem fallback direto se o proxy falhar. O estado pode ser alternado em
 * tempo de execução (persistido na tabela Setting pelo painel admin).
 */
const gStrict = globalThis as { __streamStrictProxy?: boolean }
gStrict.__streamStrictProxy ??= /^(1|true|yes)$/i.test(
  (process.env.STREAM_UPSTREAM_STRICT ?? '').trim()
)

export function isStrictProxy(): boolean {
  return gStrict.__streamStrictProxy === true
}

export function setStrictProxy(value: boolean): void {
  gStrict.__streamStrictProxy = value
}

const IV_LEN = 16
const TAG_LEN = 12

/** Headers enviados para a origem (navegador genérico, sem compressão). */
export const UPSTREAM_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (SmartTV; Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  Accept: '*/*',
  // Sem compressão → bytes sempre idênticos (hashing P2P confiável)
  'Accept-Encoding': 'identity',
}

/**
 * Headers por URL de origem. Hosts da Claro (logos Mondrian/PNG via proxy)
 * exigem Referer/Origin do player deles, senão respondem 403.
 */
export function headersForUrl(url: string): Record<string, string> {
  const headers = { ...UPSTREAM_HEADERS }
  try {
    const { host } = new URL(url)
    if (/(^|\.)claro\.com\.br$/i.test(host)) {
      headers.Referer = 'https://www.clarotvmais.com.br/'
      headers.Origin = 'https://www.clarotvmais.com.br'
    }
  } catch {
    // URL inválida — mantém os headers base
  }
  return headers
}

/* ------------------------------------------------------------------ */
/* Segredo e chaves                                                    */
/* ------------------------------------------------------------------ */

function getSecret(): string {
  const g = globalThis as { __streamProxySecret?: string }
  if (g.__streamProxySecret) return g.__streamProxySecret

  let secret = process.env.STREAM_PROXY_SECRET?.trim() ?? ''
  if (!secret) {
    // Candidatos: cwd (dev/produção clássica) e raiz relativa ao módulo
    // (bundlers/workers podem rodar com cwd diferente do projeto).
    // `import.meta.dir` é API do Bun — em Node é undefined, então só usamos
    // os candidatos relativos quando existir (o cwd cobre o resto).
    const candidates = [
      path.join(process.cwd(), 'db', '.stream-secret'),
      ...(typeof (import.meta as { dir?: string }).dir === 'string'
        ? [
            path.resolve((import.meta as { dir: string }).dir, '../../db', '.stream-secret'),
            path.resolve((import.meta as { dir: string }).dir, '../../../db', '.stream-secret'),
          ]
        : []),
    ]
    for (const file of candidates) {
      try {
        if (fs.existsSync(file)) {
          const fromFile = fs.readFileSync(file, 'utf8').trim()
          if (fromFile) {
            secret = fromFile
            break
          }
        }
      } catch {
        // tenta o próximo candidato
      }
    }
    if (!secret) {
      try {
        secret = crypto.randomBytes(48).toString('hex')
        const file = candidates[0]
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, secret, { encoding: 'utf8', mode: 0o600 })
      } catch {
        // Sem acesso a disco (ex.: FS somente leitura) → segredo efêmero
        secret = crypto.randomBytes(48).toString('hex')
      }
    }
  }
  g.__streamProxySecret = secret
  return secret
}

function getKeys(): { encKey: Buffer; macKey: Buffer } {
  // Derivado SEMPRE do segredo atual (sem cache próprio): garante que
  // cifrar/decifrar dentro da mesma requisição use as MESMAS chaves,
  // mesmo que a inicialização de contextos ocorra em ordes diferentes.
  const secret = getSecret()
  return {
    encKey: crypto.createHash('sha256').update(`${secret}:enc`).digest(),
    macKey: crypto.createHash('sha256').update(`${secret}:mac`).digest(),
  }
}

/* ------------------------------------------------------------------ */
/* Criptografia determinística das URLs                                */
/* ------------------------------------------------------------------ */

/** Cifra a URL de origem. Determinística: mesma URL → mesmo token. */
export function encryptStreamUrl(url: string): string {
  const { encKey, macKey } = getKeys()
  const iv = crypto
    .createHmac('sha256', macKey)
    .update(url)
    .digest()
    .subarray(0, IV_LEN)
  const cipher = crypto.createCipheriv('aes-256-cbc', encKey, iv)
  const ciphertext = Buffer.concat([cipher.update(url, 'utf8'), cipher.final()])
  const tag = crypto
    .createHmac('sha256', macKey)
    .update(ciphertext)
    .digest()
    .subarray(0, TAG_LEN)
  return Buffer.concat([iv, ciphertext, tag]).toString('base64url')
}

/** Abre o token e devolve a URL de origem (null se inválido/adulterado). */
export function decryptStreamToken(token: string): string | null {
  const { encKey, macKey } = getKeys()
  try {
    const raw = Buffer.from(token, 'base64url')
    if (raw.length < IV_LEN + TAG_LEN + 16) return null
    const iv = raw.subarray(0, IV_LEN)
    const ciphertext = raw.subarray(IV_LEN, raw.length - TAG_LEN)
    const tag = raw.subarray(raw.length - TAG_LEN)
    const expected = crypto
      .createHmac('sha256', macKey)
      .update(ciphertext)
      .digest()
      .subarray(0, TAG_LEN)
    if (!crypto.timingSafeEqual(tag, expected)) return null
    const decipher = crypto.createDecipheriv('aes-256-cbc', encKey, iv)
    const url = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    if (!/^https?:\/\//i.test(url)) return null
    return url
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ */
/* IDs opacos de metadados VOD (filmes/séries)                         */
/* ------------------------------------------------------------------ */

/** ID opaco determinístico (HMAC-SHA256, 16 hex) para expor metadados VOD
 *  ao cliente sem revelar o id numérico do painel. Estável entre restarts
 *  (deriva do mesmo segredo persistido dos tokens de stream). */
export function opaqueVodId(kind: 'movie' | 'series', id: string): string {
  const { macKey } = getKeys()
  return crypto.createHmac('sha256', macKey).update(`${kind}:${id}`).digest('hex').slice(0, 16)
}

/* ------------------------------------------------------------------ */
/* Cache url → token (LRU simples)                                     */
/* ------------------------------------------------------------------ */

const TOKEN_CACHE_LIMIT = 4096
const tokenCache = new Map<string, string>()

/** URL pública e segura exposta ao cliente: `/api/stream/<token>`. */
export function proxiedStreamUrl(url: string): string {
  let token = tokenCache.get(url)
  if (!token) {
    token = encryptStreamUrl(url)
    if (tokenCache.size >= TOKEN_CACHE_LIMIT) {
      const oldest = tokenCache.keys().next().value
      if (oldest !== undefined) tokenCache.delete(oldest)
    }
    tokenCache.set(url, token)
  }
  return `/api/stream/${token}`
}

/* ------------------------------------------------------------------ */
/* Reescrita de playlists HLS                                          */
/* ------------------------------------------------------------------ */

function safeResolve(uri: string, base: string): string | null {
  try {
    const abs = new URL(uri, base)
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null
    return abs.toString()
  } catch {
    return null
  }
}

const URI_ATTR_RE = /URI="([^"]*)"/g
const ABS_URL_RE = /https?:\/\/[^\s"'<>\\]+/g

/**
 * Reescreve uma playlist HLS para que TODA e qualquer URI aponte para o
 * proxy (`/api/stream/<token>`). Cobre:
 *  - URIs "nuas" (variantes do master, segmentos do media playlist);
 *  - atributos URI="..." (EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA, PART,
 *    PRELOAD-HINT, RENDITION-REPORT, SESSION-KEY/KEY, I-FRAME-STREAM-INF…);
 *  - qualquer URL absoluta residual em tags/comentários (rede de segurança).
 */
export function rewriteM3u8Playlist(playlistText: string, playlistUrl: string): string {
  const lines = playlistText.split(/\r?\n/).map((line) => {
    const trimmed = line.trim()
    if (!trimmed) return line

    if (trimmed.startsWith('#')) {
      if (!line.includes('URI="')) return line
      return line.replace(URI_ATTR_RE, (match, uri: string) => {
        if (!uri) return match
        const abs = safeResolve(uri, playlistUrl)
        return abs ? `URI="${proxiedStreamUrl(abs)}"` : match
      })
    }

    const abs = safeResolve(trimmed, playlistUrl)
    return abs ? proxiedStreamUrl(abs) : line
  })

  let text = lines.join('\n')

  // Rede de segurança: nenhuma URL absoluta de origem pode sobrar no texto
  text = text.replace(ABS_URL_RE, (url) =>
    proxiedStreamUrl(safeResolve(url, playlistUrl) ?? url)
  )

  return text
}

/* ------------------------------------------------------------------ */
/* Fetch de saída (via proxy HTTP configurado, com fallback)           */
/* ------------------------------------------------------------------ */

type Fetcher = (url: string, init: RequestInit) => Promise<Response>

let proxyDownUntil = 0
/** Hosts que falharam via proxy → acesso direto por 5 min (proxy pode bloquear a origem) */
const hostDirectUntil = new Map<string, number>()
const HOST_BYPASS_MS = 5 * 60_000

const CONNECT_ERR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
])

let proxyFetcherPromise: Promise<Fetcher | null> | null = null

/**
 * Prepara um fetcher que roteia pelo proxy HTTP de saída.
 * IMPORTANTE: no Node, o ProxyAgent do pacote `undici` só é compatível com o
 * `fetch` exportado pelo PRÓPRIO undici (o fetch global do Node tem uma
 * interface de dispatcher de outra versão e rejeita o agente).
 * No Bun, usa-se a opção nativa `proxy` do fetch.
 */
function getProxyFetcher(): Promise<Fetcher | null> | null {
  if (!UPSTREAM_PROXY) return null
  if (typeof Bun !== 'undefined') {
    return Promise.resolve((url, init) =>
      fetch(url, { ...init, proxy: UPSTREAM_PROXY } as RequestInit)
    )
  }
  if (!proxyFetcherPromise) {
    proxyFetcherPromise = import('undici')
      .then(({ fetch: undiciFetch, ProxyAgent }) => {
        const agent = new ProxyAgent(UPSTREAM_PROXY)
        return ((url: string, init: RequestInit) =>
          undiciFetch(url, { ...init, dispatcher: agent })) as unknown as Fetcher
      })
      .catch(() => null)
  }
  return proxyFetcherPromise
}

function isProxyConnectError(err: unknown): boolean {
  const e = err as { cause?: { code?: string }; code?: string } | null
  const code = e?.cause?.code ?? e?.code
  return typeof code === 'string' && CONNECT_ERR_CODES.has(code)
}

/**
 * Fetch com timeout RÍGIDO: `Promise.race` rejeita no prazo mesmo que o
 * agente/undici fique preso no CONNECT (abort sozinho não basta).
 */
function fetchWithHardTimeout(
  url: string,
  fetcher: Fetcher,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): Promise<Response> {
  const ac = new AbortController()
  let timer: ReturnType<typeof setTimeout> | null = null
  const onAbort = () => ac.abort()
  if (externalSignal) {
    if (externalSignal.aborted) onAbort()
    else externalSignal.addEventListener('abort', onAbort, { once: true })
  }
  // Pré-anexa catch: se a tentativa perder a corrida, sem unhandled rejection
  const attempt = fetcher(url, { ...init, signal: ac.signal })
  attempt.catch(() => undefined)
  const hardTimeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ac.abort()
      reject(new Error('upstream timeout'))
    }, timeoutMs)
  })
  return Promise.race([attempt, hardTimeout]).finally(() => {
    if (timer) clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onAbort)
  })
}

/**
 * Busca a URL na origem roteando pelo proxy HTTP de saída.
 * Resiliência em camadas:
 *  - falha de um host via proxy → acesso direto a esse host por 5 min
 *    (proxy que bloqueia/hang em uma origem não afeta os outros canais);
 *  - erro de conexão com o próprio proxy → circuit breaker global de 30s;
 *  - timeout rígido garante que a chamada sempre responde no prazo;
 *  - modo estrito (`STREAM_UPSTREAM_STRICT=1`) desativa todo fallback.
 */
export async function fetchUpstream(
  url: string,
  opts: {
    headers?: Record<string, string>
    timeoutMs?: number
    /** Aborta a busca na origem quando o cliente desconecta (ex.: zapping). */
    signal?: AbortSignal | null
  } = {}
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 30_000
  const init: RequestInit = { headers: opts.headers, redirect: 'follow' }
  const proxyEnabled = Boolean(UPSTREAM_PROXY) && Date.now() >= proxyDownUntil

  if (proxyEnabled) {
    let host = url
    try {
      host = new URL(url).host
    } catch {
      // url inválida — deixa seguir e falhar naturalmente
    }
    const bypassUntil = hostDirectUntil.get(host) ?? 0
    if (Date.now() >= bypassUntil) {
      const getter = getProxyFetcher()
      if (getter) {
        try {
          const proxyFetch = await getter
          if (proxyFetch) {
            return await fetchWithHardTimeout(
              url,
              proxyFetch,
              init,
              timeoutMs,
              opts.signal
            )
          }
        } catch (err) {
          if (isStrictProxy()) throw err
          hostDirectUntil.set(host, Date.now() + HOST_BYPASS_MS)
          if (hostDirectUntil.size > 256) hostDirectUntil.clear()
          if (isProxyConnectError(err)) {
            proxyDownUntil = Date.now() + 30_000
          }
        }
      }
    }
  }

  if (isStrictProxy() && UPSTREAM_PROXY) {
    throw new Error('Modo estrito: proxy de saída indisponível')
  }

  return fetchWithHardTimeout(url, (u, i) => fetch(u, i), init, timeoutMs, opts.signal)
}

/* ------------------------------------------------------------------ */
/* Guarda de throughput (streams de vídeo)                             */
/* ------------------------------------------------------------------ */

/**
 * Medição real com o proxy configurado: ele conecta e serve JSON/playlists
 * rápido, mas estrangula transferências longas (~12 KB/s para segmentos de
 * vídeo, contra ~320 KB/s direto). Vídeo não reproduz a menos de ~1 Mbps.
 *
 * Estratégia: a origem é sempre tentada VIA PROXY primeiro (requisito do
 * usuário). Se o throughput médio ficar abaixo do mínimo após a janela de
 * carência, o host é marcado para bypass direto temporário e o stream é
 * interrompido — o player repete a requisição do segmento, que então já sai
 * direto (rápido). Conexões saudáveis nunca são afetadas.
 */

const GUARD_MIN_BYTES_PER_SEC = 120_000 // ~1 Mbps (mínimo p/ vídeo utilizável)
const GUARD_GRACE_MS = 4_000 // carência p/ TTFB + primeiros chunks

/** Marca o host para bypass direto temporário (proxy não sustentou vídeo). */
export function markHostThroughputBypass(url: string): void {
  let host = url
  try {
    host = new URL(url).host
  } catch {
    // host inexprimível — mantém a URL bruta como chave
  }
  hostDirectUntil.set(host, Date.now() + HOST_BYPASS_MS)
  if (hostDirectUntil.size > 256) hostDirectUntil.clear()
}

/**
 * Envolve o corpo de uma resposta binária (segmentos) monitorando o
 * throughput médio. Abaixo do mínimo após a carência → bypass do host +
 * erro no stream (o cliente HLS repete o segmento, já via rota rápida).
 */
export function guardBinaryThroughput(upstream: Response, upstreamUrl: string): Response {
  if (!upstream.body) return upstream

  let bytes = 0
  let marked = false
  const startedAt = performance.now()

  const monitor = new TransformStream({
    transform(chunk, controller) {
      if (marked) return
      bytes += chunk.byteLength
      const elapsedMs = performance.now() - startedAt
      if (elapsedMs > GUARD_GRACE_MS) {
        const bytesPerSec = bytes / (elapsedMs / 1000)
        if (bytesPerSec < GUARD_MIN_BYTES_PER_SEC) {
          marked = true
          markHostThroughputBypass(upstreamUrl)
          controller.error(new Error('upstream throughput too low'))
          return
        }
      }
      controller.enqueue(chunk)
    },
  })

  const body = upstream.body.pipeThrough(monitor)
  return new Response(body, { status: upstream.status, headers: upstream.headers })
}
