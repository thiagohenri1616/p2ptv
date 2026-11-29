'use client'

/**
 * LoginView — acesso por E-MAIL ou NÚMERO de celular + senha.
 * Híbrido: funciona com teclado do controle (D-pad/OK), mouse e touch.
 */

import { useState } from 'react'
import { Eye, EyeOff, Loader2 } from 'lucide-react'

interface LoginViewProps {
  onLoggedIn: (user: { id: string; name: string | null; email: string | null; phone: string | null; role: string }) => void
}

export function LoginView({ onLoggedIn }: LoginViewProps) {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (loading) return
    setError(null)
    setLoading(true)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: login.trim(), password }),
      })
      const json = (await res.json()) as {
        user?: { id: string; name: string | null; email: string | null; phone: string | null; role: string }
        error?: string
      }
      if (!res.ok || !json.user) {
        setError(json.error ?? 'Não foi possível entrar.')
        return
      }
      onLoggedIn(json.user)
    } catch {
      setError('Falha de conexão. Tente novamente.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#131028] p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#181433] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)]"
      >
        <div className="mb-6 flex items-center gap-3">
          { }
          <img
            src="/unip2-logo.png"
            alt="UNIP2"
            className="h-11 w-11 shrink-0 rounded-xl"
          />
          <div>
            <h1 className="text-[17px] font-bold text-white">UNIP2</h1>
            <p className="text-[11.5px] text-zinc-500">Entre com e-mail ou número + senha</p>
          </div>
        </div>

        <label className="block text-[12px] font-medium text-zinc-400" htmlFor="tv-login">
          E-mail ou número
        </label>
        <input
          id="tv-login"
          type="text"
          inputMode="email"
          autoComplete="username"
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          placeholder="voce@email.com ou 11999990000"
          className="mt-1.5 h-10 w-full rounded-lg border border-white/10 bg-black/30 px-3 text-[14px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-violet-400/50"
        />

        <label className="mt-4 block text-[12px] font-medium text-zinc-400" htmlFor="tv-password">
          Senha
        </label>
        <div className="relative mt-1.5">
          <input
            id="tv-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="h-10 w-full rounded-lg border border-white/10 bg-black/30 px-3 pr-10 text-[14px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-violet-400/50"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
            className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-zinc-500 hover:text-zinc-300"
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || !login.trim() || !password}
          className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-[14px] font-semibold text-white transition-colors hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Entrar
        </button>

        <p className="mt-4 text-center text-[11px] leading-4 text-zinc-600">
          UNIP2 é um aplicativo de compartilhamento de transmissão via P2P · nenhum
          endereço de origem é exposto
          <br />
          <a
            href="/privacy.html"
            target="_blank"
            rel="noreferrer"
            className="underline decoration-zinc-700 underline-offset-2 hover:text-zinc-400"
          >
            Política de privacidade e termos de uso
          </a>
        </p>
      </form>
    </main>
  )
}
