'use client'

/**
 * Sessão do PAINEL PRÓPRIO compartilhada pelas páginas de VOD
 * (/filmes, /series e detalhe de série). Reaproveita a sessão salva
 * (localStorage) e volta ao login quando expira (API 401).
 */

import { useCallback, useEffect, useState } from 'react'

import {
  clearAuth,
  loadSavedAuth,
  saveAuth,
  type AppAuth,
} from '@/lib/xc'

export type AppAuthStage = 'boot' | 'login' | 'ready'

export function useAppAuth(): {
  auth: AppAuth | null
  stage: AppAuthStage
  onLoggedIn: (auth: AppAuth) => void
  onExpired: () => void
} {
  const [auth, setAuth] = useState<AppAuth | null>(null)
  const [stage, setStage] = useState<AppAuthStage>('boot')

  useEffect(() => {
    // Adiado 1 tick: mantém o 1º render igual no SSR e no cliente
    const t = window.setTimeout(() => {
      const saved = loadSavedAuth()
      if (saved) {
        setAuth(saved)
        setStage('ready')
      } else {
        setStage('login')
      }
    }, 0)
    return () => window.clearTimeout(t)
  }, [])

  const onLoggedIn = useCallback((a: AppAuth) => {
    saveAuth(a)
    setAuth(a)
    setStage('ready')
  }, [])

  const onExpired = useCallback(() => {
    clearAuth()
    setAuth(null)
    setStage('login')
  }, [])

  return { auth, stage, onLoggedIn, onExpired }
}
