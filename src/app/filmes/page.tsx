'use client'

/**
 * Página de FILMES — catálogo VOD (somente MP4) com categorias à esquerda
 * e pôsteres lado a lado (estilo Prime Video). A reprodução acontece no
 * VodPlayer sobre a página; o botão voltar do player reabre este catálogo.
 */

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Toaster, toast } from 'sonner'

import { LoginView } from '@/components/tv/login-view'
import { CatalogView } from '@/components/vod/catalog-view'
import type { CatalogItem } from '@/components/vod/poster-grid'
import { VodPlayer } from '@/components/vod/vod-player'
import { useAppAuth } from '@/components/vod/use-app-auth'
import { xcMovieUrlRequest, xcMoviesRequest, type AppAuth, type XcMovies } from '@/lib/xc'

interface PlayingMovie {
  title: string
  subtitle: string
  url: string
}

export default function MoviesPage() {
  const { auth, stage, onLoggedIn, onExpired } = useAppAuth()
  const [data, setData] = useState<XcMovies | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [playing, setPlaying] = useState<PlayingMovie | null>(null)
  const [resolving, setResolving] = useState(false)

  const loadCatalog = useCallback(
    async (_a: AppAuth, _bump?: number) => {
      setLoading(true)
      setError(null)
      try {
        const d = await xcMoviesRequest()
        setData(d)
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Falha ao carregar o catálogo de filmes.'
        if (msg.includes('Sessão expirada')) {
          onExpired()
          return
        }
        setError(msg)
      } finally {
        setLoading(false)
      }
    },
    [onExpired]
  )

  useEffect(() => {
    if (stage !== 'ready' || !auth) return
    void loadCatalog(auth, reload)
  }, [auth, loadCatalog, reload, stage])

  const handleOpen = useCallback(
    async (item: CatalogItem) => {
      if (!auth || resolving) return
      setResolving(true)
      try {
        const url = await xcMovieUrlRequest(item.key)
        setPlaying({ title: item.title, subtitle: 'Filme · MP4', url })
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao abrir o filme.'
        if (msg.includes('Sessão expirada')) onExpired()
        else toast.error(msg)
      } finally {
        setResolving(false)
      }
    },
    [auth, onExpired, resolving]
  )

  const handleLogout = useCallback(() => {
    onExpired()
  }, [onExpired])

  if (stage === 'login') {
    return (
      <div className="fixed inset-0">
        <Toaster position="bottom-center" theme="dark" richColors closeButton />
        <LoginView onLoggedIn={onLoggedIn} />
      </div>
    )
  }

  const items: CatalogItem[] =
    data?.movies.map((m) => ({
      key: m.id,
      title: m.name,
      imageUrl: m.logo,
      rating: m.rating,
      categoryId: m.categoryId,
    })) ?? []

  return (
    <div className="fixed inset-0">
      <Toaster position="bottom-center" theme="dark" richColors closeButton />

      {stage === 'boot' || loading ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-violet-400" aria-hidden="true" />
          <p className="text-sm text-zinc-400">Carregando filmes do servidor…</p>
        </div>
      ) : (
        <CatalogView
          title="Filmes"
          icon="movies"
          categories={data?.categories ?? []}
          items={items}
          loading={false}
          error={error}
          onOpen={(item) => void handleOpen(item)}
          onLogout={handleLogout}
          onRetry={() => setReload((n) => n + 1)}
          accountLabel={auth?.name || auth?.email || 'Conta'}
        />
      )}

      {/* Resolução da URL do filme */}
      {resolving && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/60">
          <Loader2 className="h-9 w-9 animate-spin text-zinc-200" aria-hidden="true" />
          <p className="text-sm text-zinc-300">Abrindo filme…</p>
        </div>
      )}

      {/* Player de filme: somente play/pause + barra de progresso */}
      {playing && (
        <VodPlayer
          key={playing.url}
          title={playing.title}
          subtitle={playing.subtitle}
          src={playing.url}
          onBack={() => setPlaying(null)}
        />
      )}
    </div>
  )
}
