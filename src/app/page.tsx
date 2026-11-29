import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import TvApp from '@/components/tv/tv-app'

// Sempre dinâmico: evita que navegadores fiquem com HTML/cache antigo entre
// deploys (o app muda com frequência e a sessão é por cookie).
export const dynamic = 'force-dynamic'

/**
 * User-Agents de Smart TVs (webOS etc.). Esses navegadores são MUITO antigos
 * (Chromium 33–87) e não suportam o CSS/JS moderno do app principal (Tailwind 4
 * usa oklch/@layer → a folha inteira é descartada na TV). Eles são direcionados
 * para /tv/index.html — cliente dedicado em ES5/CSS clássico, mesmas APIs.
 * Assim o .ipk antigo (que aponta para "/") também passa a funcionar sem reinstalar.
 */
const TV_UA = /Web0S|webOS|SmartTV|SmartHub|NetCast|HbbTV|WebAppManager/i

export default async function Home() {
  const h = await headers()
  const ua = h.get('user-agent') ?? ''
  if (TV_UA.test(ua)) redirect('/tv/index.html')
  return <TvApp />
}
