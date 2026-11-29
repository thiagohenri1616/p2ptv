'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { HlsWithP2PInstance } from 'p2p-media-loader-hlsjs'
import { type P2pStats } from '@/lib/epg'

type HlsWithP2P = HlsWithP2PInstance<typeof import('hls.js')['default']>

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'error'

const ZERO_STATS: P2pStats = {
  peers: 0,
  p2p: 0,
  http: 0,
  upload: 0,
  p2pSpeed: 0,
  httpSpeed: 0,
  uploadSpeed: 0,
}

interface UseP2pPlayerResult {
  videoRef: React.RefObject<HTMLVideoElement | null>
  status: PlayerStatus
  error: string | null
  stats: P2pStats
  retry: () => void
}

/**
 * Player HLS com engine P2P (p2p-media-loader v4 + hls.js).
 * Recria a engine quando a URL do stream muda e acumula
 * estatísticas de tráfego via eventos da engine.
 *
 * `swarmId` fixo por canal → identidade da swarm estável entre todos os
 * espectadores, mesmo que os tokens do proxy sejam rotacionados.
 */
export function useP2pPlayer(
  streamUrl: string,
  muted: boolean,
  swarmId?: string
): UseP2pPlayerResult {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const hlsRef = useRef<HlsWithP2P | null>(null)
  const loadIdRef = useRef(0)
  const statsRef = useRef({ p2p: 0, http: 0, upload: 0 })
  const lastSampleRef = useRef({ time: 0, p2p: 0, http: 0, upload: 0 })
  const peersRef = useRef<Set<string>>(new Set())
  const netRetriesRef = useRef(0)

  const [status, setStatus] = useState<PlayerStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<P2pStats>(ZERO_STATS)
  const [attempt, setAttempt] = useState(0)

  const destroyEngine = useCallback(() => {
    loadIdRef.current += 1
    const hls = hlsRef.current
    hlsRef.current = null
    if (hls) {
      try {
        hls.p2pEngine.destroy()
      } catch {
        // já destruída
      }
      try {
        hls.destroy()
      } catch {
        // já destruída
      }
    }
  }, [])

  const retry = useCallback(() => {
    setAttempt((n) => n + 1)
  }, [])

  // Controle de mudo direto no elemento
  useEffect(() => {
    const video = videoRef.current
    if (video) video.muted = muted
  }, [muted])

  useEffect(() => {
    if (!streamUrl) return

    destroyEngine()
    const loadId = loadIdRef.current
    setStatus('loading')
    setError(null)
    statsRef.current = { p2p: 0, http: 0, upload: 0 }
    lastSampleRef.current = { time: performance.now(), p2p: 0, http: 0, upload: 0 }
    peersRef.current.clear()
    netRetriesRef.current = 0
    setStats(ZERO_STATS)

    let disposed = false
    /** Primeiro fragmento recebido — separa “pendurado” de “autoplay bloqueado”. */
    let fragLoaded = false

    const start = async () => {
      try {
        const [hlsModule, p2pModule] = await Promise.all([
          import('hls.js'),
          import('p2p-media-loader-hlsjs'),
        ])
        if (disposed || loadIdRef.current !== loadId) return

        const Hls = hlsModule.default
        const { HlsJsP2PEngine } = p2pModule

        if (!Hls.isSupported()) {
          throw new Error('Navegador sem suporte a MSE (Media Source Extensions).')
        }

        const HlsWithP2P = HlsJsP2PEngine.injectMixin(Hls)
        const hls = new HlsWithP2P({
          maxBufferLength: 30,
          backBufferLength: 60,
          // Engine P2P v4: trackers WebTorrent públicos + STUN por padrão.
          // swarmId por canal mantém a swarm estável entre clientes.
          p2p: { core: swarmId ? { swarmId } : {} },
        })
        hlsRef.current = hls
        const engine = hls.p2pEngine

        engine.addEventListener('onChunkDownloaded', (bytes, source, peerId) => {
          if (source === 'p2p') {
            statsRef.current.p2p += bytes
          }
          if (peerId) {
            peersRef.current.add(peerId)
          }
          if (source !== 'p2p') {
            statsRef.current.http += bytes
          }
        })
        engine.addEventListener('onChunkUploaded', (bytes) => {
          statsRef.current.upload += bytes
        })
        engine.addEventListener('onPeerConnect', (params) => {
          peersRef.current.add(params.peerId)
        })
        engine.addEventListener('onPeerClose', (params) => {
          peersRef.current.delete(params.peerId)
        })

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            // Canais IPTV mortos ficam em loop de erro de rede → limita as
            // retomadas e mostra erro (FRAG_LOADED zera o contador)
            netRetriesRef.current += 1
            if (netRetriesRef.current > 8) {
              if (disposed || loadIdRef.current !== loadId) return
              setStatus('error')
              setError('Transmissão indisponível no momento. Tente novamente ou escolha outra transmissão.')
              return
            }
            hls.startLoad()
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError()
          } else {
            if (disposed || loadIdRef.current !== loadId) return
            setStatus('error')
            setError(`Falha ao carregar a transmissão (${data.details}).`)
          }
        })
        hls.on(Hls.Events.FRAG_LOADED, () => {
          fragLoaded = true
          netRetriesRef.current = 0
        })

        const video = videoRef.current
        if (!video) return
        hls.attachMedia(video)
        hls.loadSource(streamUrl)

        video.onplaying = () => {
          if (loadIdRef.current !== loadId || disposed) return
          setStatus('playing')
        }
        void video.play().catch(() => {
          // autoplay bloqueado — o usuário pode dar play manual
        })
      } catch (err) {
        if (disposed || loadIdRef.current !== loadId) return
        setStatus('error')
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    void start()

    /** Timeout de sintonia: origem pendurada (TCP sem resposta) não gera erro
     *  sozinha — sem fragmento em 25s declara erro ("Tentar novamente" revalida
     *  o stream no servidor e pega URL nova). */
    const tuneTimer = window.setTimeout(() => {
      if (disposed || loadIdRef.current !== loadId) return
      if (fragLoaded) return
      setStatus('error')
      setError('A transmissão não respondeu a tempo. Tente novamente ou escolha outra transmissão.')
    }, 25_000)

    return () => {
      disposed = true
      window.clearTimeout(tuneTimer)
      destroyEngine()
    }
  }, [streamUrl, attempt, destroyEngine, swarmId])

  // Amostragem de estatísticas a cada segundo
  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = performance.now()
      const current = statsRef.current
      const last = lastSampleRef.current
      const delta = (now - last.time) / 1000
      if (delta <= 0) return
      setStats({
        peers: peersRef.current.size,
        p2p: current.p2p,
        http: current.http,
        upload: current.upload,
        p2pSpeed: (current.p2p - last.p2p) / delta,
        httpSpeed: (current.http - last.http) / delta,
        uploadSpeed: (current.upload - last.upload) / delta,
      })
      lastSampleRef.current = {
        time: now,
        p2p: current.p2p,
        http: current.http,
        upload: current.upload,
      }
    }, 1000)
    return () => window.clearInterval(interval)
  }, [])

  return { videoRef, status, error, stats, retry }
}
