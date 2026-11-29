'use client'

/**
 * Página de SÉRIES — catálogo com categorias à esquerda e pôsteres lado a
 * lado. Clicar/Enter em uma série abre a página dedicada
 * `/series/<slug>-<hash>` com temporadas e episódios.
 */

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { Toaster, toast } from 'sonner'

import { LoginView } from '@/components/tv/login-view'
import { CatalogView } from '@/components/vod/catalog-view'
import type { CatalogItem } from '@/components/vod/poster-grid'
import { useAppAuth } from '@/components/vod/use-app-auth'
import { seriesHref, xcSeriesRequest, type AppAuth, type XcSeriesList } from '@/lib/xc'

export default function SeriesPage() {
  const router = useRouter()
  const { auth, stage, onLoggedIn, onExpired } = useAppAuth()
  const [data, setData] = useState<XcSeriesList | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  const loadCatalog = useCallback(
    async (_a: AppAuth, _bump?: number) => {
      setLoading(true)
      setError(null)
      try {
        const d = await xcSeriesRequest()
        setData(d)
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Falha ao carregar o catálogo de séries.'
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
    data?.series.map((s) => ({
      key: s.id, // hash opaco — id real do painel nunca sai do servidor
      title: s.name,
      imageUrl: s.cover,
      rating: s.rating,
      categoryId: s.categoryId,
    })) ?? []

  return (
    <div className="fixed inset-0">
      <Toaster position="bottom-center" theme="dark" richColors closeButton />

      {stage === 'boot' || loading ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-violet-400" aria-hidden="true" />
          <p className="text-sm text-zinc-400">Carregando séries do servidor…</p>
        </div>
      ) : (
        <CatalogView
          title="Séries"
          icon="series"
          categories={data?.categories ?? []}
          items={items}
          loading={false}
          error={error}
          onOpen={(item) => router.push(seriesHref({ id: item.key, name: item.title }))}
          onLogout={handleLogout}
          onRetry={() => setReload((n) => n + 1)}
          accountLabel={auth?.name || auth?.email || 'Conta'}
        />
      )}
    </div>
  )
}
