'use client'

/**
 * AdminPanel — painel administrativo (role=admin), aberto pela engrenagem
 * na sidebar: visão geral, configurações (proxy estrito + atualizar fontes)
 * e gestão de usuários (criar, editar, ativar/desativar, excluir).
 */

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus, RefreshCw, ShieldCheck, Trash2, Users, X } from 'lucide-react'
import { toast } from 'sonner'

interface Overview {
  users: number
  sessions: number
  proxyStrict: boolean
  catalog: { ok: boolean; fetchedAt: string; channels: number; events: number; categories: number; error?: string }
  epg: { ok: boolean; fetchedAt: string; channels: number; upstream: number; error?: string }
}

interface AdminUser {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  role: string
  active: boolean
  createdAt: string
  sessions: number
}

interface AdminPanelProps {
  open: boolean
  onClose: () => void
  currentUserId: string
}

export function AdminPanel({ open, onClose, currentUserId }: AdminPanelProps) {
  const [tab, setTab] = useState<'overview' | 'users'>('overview')
  const [overview, setOverview] = useState<Overview | null>(null)
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [strict, setStrict] = useState(false)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', role: 'user' })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [o, u] = await Promise.all([
        fetch('/api/admin/overview', { cache: 'no-store' }).then((r) => r.json()),
        fetch('/api/admin/users', { cache: 'no-store' }).then((r) => r.json()),
      ])
      if (o.proxyStrict !== undefined) {
        setOverview(o)
        setStrict(Boolean(o.proxyStrict))
      }
      if (Array.isArray(u.users)) setUsers(u.users)
    } catch {
      toast.error('Falha ao carregar o painel.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const toggleStrict = async () => {
    const next = !strict
    setStrict(next)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strictProxy: next }),
      })
      if (!res.ok) throw new Error()
      toast.success(next ? 'Proxy estrito ATIVADO — sem fallback direto.' : 'Proxy estrito desativado (com fallback).')
    } catch {
      setStrict(!next)
      toast.error('Não foi possível aplicar a configuração.')
    }
  }

  const refreshCaches = async () => {
    setRefreshing(true)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refreshCaches' }),
      })
      if (!res.ok) throw new Error()
      toast.success('Fontes sendo atualizadas — recarregue a tela em instantes.')
      setTimeout(() => void load(), 1500)
    } catch {
      toast.error('Falha ao atualizar as fontes.')
    } finally {
      setRefreshing(false)
    }
  }

  const createUser = async () => {
    setCreating(true)
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        toast.error(json.error ?? 'Falha ao criar usuário.')
        return
      }
      toast.success('Usuário criado.')
      setForm({ name: '', email: '', phone: '', password: '', role: 'user' })
      void load()
    } finally {
      setCreating(false)
    }
  }

  const patchUser = async (id: string, data: Record<string, unknown>) => {
    const res = await fetch(`/api/admin/users/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!res.ok) {
      toast.error('Falha ao atualizar usuário.')
      return
    }
    void load()
  }

  const deleteUser = async (id: string) => {
    const res = await fetch(`/api/admin/users/${id}`, { method: 'DELETE' })
    const json = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      toast.error(json.error ?? 'Falha ao excluir.')
      return
    }
    toast.success('Usuário excluído.')
    void load()
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Painel administrativo">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181433] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <ShieldCheck className="h-5 w-5 text-violet-300" aria-hidden="true" />
          <h2 className="flex-1 text-[15px] font-bold text-white">Painel administrativo</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="grid h-8 w-8 place-items-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-white/10 px-4 pt-3">
          {(
            [
              ['overview', 'Visão geral'],
              ['users', 'Usuários'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-t-lg px-4 py-2 text-[13px] font-medium transition-colors ${
                tab === id
                  ? 'bg-white/10 text-violet-200'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="guide-scroll min-h-0 flex-1 overflow-y-auto p-5">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Carregando…
            </div>
          )}

          {!loading && tab === 'overview' && overview && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  ['Usuários', overview.users],
                  ['Sessões ativas', overview.sessions],
                  ['Transmissões', overview.catalog.channels],
                  ['Eventos', overview.catalog.events],
                  ['Transmissões com EPG', overview.epg.channels],
                  ['EPG na fonte', overview.epg.upstream],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-xl border border-white/10 bg-black/30 p-3">
                    <p className="text-[10.5px] uppercase tracking-wider text-zinc-500">{label}</p>
                    <p className="mt-1 text-xl font-bold text-zinc-100">{String(value)}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-4">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span>
                    <span className="block text-[13.5px] font-semibold text-zinc-100">
                      Proxy estrito (sem fallback direto)
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-4 text-zinc-500">
                      Toda busca sai obrigatoriamente pelo proxy de saída.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={strict}
                    onChange={toggleStrict}
                    className="size-5 shrink-0 accent-violet-500"
                    aria-label="Proxy estrito"
                  />
                </label>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/30 p-4">
                <p className="text-[13.5px] font-semibold text-zinc-100">Fontes</p>
                <p className="mt-1 text-[11.5px] text-zinc-500">
                  Catálogo {overview.catalog.ok ? 'OK' : 'ERRO'} ({overview.catalog.fetchedAt ? new Date(overview.catalog.fetchedAt).toLocaleTimeString('pt-BR') : '—'})
                  {overview.catalog.error ? ` · ${overview.catalog.error}` : ''}
                  <br />
                  EPG {overview.epg.ok ? 'OK' : 'SEED'} ({overview.epg.fetchedAt ? new Date(overview.epg.fetchedAt).toLocaleTimeString('pt-BR') : '—'})
                  {overview.epg.error ? ` · ${overview.epg.error}` : ''}
                </p>
                <button
                  type="button"
                  onClick={refreshCaches}
                  disabled={refreshing}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-500/20 px-3.5 py-2 text-[12.5px] font-semibold text-violet-100 hover:bg-violet-500/30 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Atualizar fontes (catálogo + EPG)
                </button>
              </div>
            </div>
          )}

          {!loading && tab === 'users' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-white/10 bg-black/30 p-4">
                <p className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold text-zinc-100">
                  <Plus className="h-4 w-4 text-violet-300" aria-hidden="true" /> Novo usuário
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <input
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Nome"
                    aria-label="Nome"
                    className="h-9 rounded-lg border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 placeholder:text-zinc-600"
                  />
                  <input
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="E-mail"
                    aria-label="E-mail"
                    type="email"
                    className="h-9 rounded-lg border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 placeholder:text-zinc-600"
                  />
                  <input
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="Número (ex.: 21999990000)"
                    aria-label="Número de celular"
                    className="h-9 rounded-lg border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 placeholder:text-zinc-600"
                  />
                  <input
                    value={form.password}
                    onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder="Senha (mín. 6)"
                    aria-label="Senha"
                    type="password"
                    className="h-9 rounded-lg border border-white/10 bg-black/40 px-3 text-[13px] text-zinc-100 placeholder:text-zinc-600"
                  />
                  <select
                    value={form.role}
                    onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                    aria-label="Papel"
                    className="h-9 rounded-lg border border-white/10 bg-black/40 px-2.5 text-[13px] text-zinc-100"
                  >
                    <option value="user">Usuário</option>
                    <option value="admin">Administrador</option>
                  </select>
                  <button
                    type="button"
                    onClick={createUser}
                    disabled={creating || (!form.email && !form.phone) || form.password.length < 6}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                  >
                    {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Users className="h-3.5 w-3.5" aria-hidden="true" />}
                    Criar
                  </button>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-white/10">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="bg-white/5 text-[10.5px] uppercase tracking-wider text-zinc-500">
                    <tr>
                      <th className="px-3 py-2">Usuário</th>
                      <th className="px-3 py-2">Papel</th>
                      <th className="px-3 py-2">Sessões</th>
                      <th className="px-3 py-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id} className="border-t border-white/5">
                        <td className="px-3 py-2">
                          <span className="block font-medium text-zinc-100">
                            {u.name ?? '—'} {u.id === currentUserId && <span className="text-[10px] text-violet-300">(você)</span>}
                          </span>
                          <span className="block text-[11px] text-zinc-500">
                            {u.email ?? u.phone ?? '—'} {!u.active && '· INATIVO'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className={u.role === 'admin' ? 'font-semibold text-violet-300' : 'text-zinc-400'}>
                            {u.role}
                          </span>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-zinc-400">{u.sessions}</td>
                        <td className="px-3 py-2">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => patchUser(u.id, { active: !u.active })}
                              className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                            >
                              {u.active ? 'Desativar' : 'Ativar'}
                            </button>
                            {u.id !== currentUserId && (
                              <button
                                type="button"
                                onClick={() => deleteUser(u.id)}
                                aria-label={`Excluir ${u.email ?? u.phone ?? u.id}`}
                                className="grid h-7 w-7 place-items-center rounded-md border border-red-500/30 text-red-400 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
