import TvApp from '@/components/tv/tv-app'

// /tv é um atalho para o mesmo app (a raiz / abre a experiência de TV).
// Login do painel próprio; URLs reais dos streams ficam apenas no servidor.
export default function TvPage() {
  return <TvApp />
}
