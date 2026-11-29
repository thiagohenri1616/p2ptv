import SeriesDetailView from '@/components/vod/series-detail-view'

/**
 * Página dedicada da série: /series/<nome-slug>-<hash-criptografado>.
 * O hash (HMAC de 16 dígitos) é o único identificador exposto — o
 * series_id numérico do painel nunca aparece no cliente.
 */
export default async function SeriesDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  return <SeriesDetailView slug={slug} />
}
