'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/* ------------------------------------------------------------------ */
/* Tipos e helpers de rede                                             */
/* ------------------------------------------------------------------ */

interface AdminUser {
  id: string
  identifier: string
  name: string | null
  role: 'ADMIN' | 'USER'
  active: boolean
  createdAt: string
}

interface XcServerRow {
  id: string
  name: string
  host: string
  username: string
  password: string
  enabled: boolean
  createdAt: string
}

interface XcTestInfo {
  status?: string | null
  expDate?: string | number | null
  maxConnections?: string | number | null
  activeCons?: string | number | null
}

type XcTestResult = { ok: true; info: XcTestInfo } | { ok: false; error: string }

type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; sessionExpired: boolean }

const SESSION_EXPIRED_MESSAGE = 'Sessão expirada — faça login novamente.'

async function callApi<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // corpo vazio/inválido
    }
    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: SESSION_EXPIRED_MESSAGE, sessionExpired: true }
    }
    if (!response.ok) {
      const message =
        (body as { error?: string } | null)?.error ?? 'Erro inesperado. Tente novamente.'
      return { ok: false, error: message, sessionExpired: false }
    }
    return { ok: true, data: (body ?? {}) as T }
  } catch {
    return { ok: false, error: 'Falha de conexão com o servidor.', sessionExpired: false }
  }
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('pt-BR')
}

function formatExpDate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const date = new Date(n < 1e12 ? n * 1000 : n) // XC devolve unix em segundos
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('pt-BR')
}

/** Scrollbar discreta (webkit + Firefox) sem tocar no globals.css. */
const thinScrollbar =
  '[scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/10'

const inputClass =
  'h-10 border-white/10 bg-black/30 text-zinc-100 placeholder:text-zinc-600'

/* ------------------------------------------------------------------ */
/* Painel: Usuários                                                    */
/* ------------------------------------------------------------------ */

function UsersPanel({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  // criação
  const [identifier, setIdentifier] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<'USER' | 'ADMIN'>('USER')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // edição inline
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editPassword, setEditPassword] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // ações por linha
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})

  const loadUsers = useCallback(async () => {
    setLoading(true)
    setListError(null)
    const result = await callApi<{ users: AdminUser[] }>('/api/admin/users')
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setListError(result.error)
      setLoading(false)
      return
    }
    setUsers(result.data.users)
    setLoading(false)
  }, [onSessionExpired])

  useEffect(() => {
    // deferido: evita setState síncrono no corpo do effect (regra react-hooks)
    const t = setTimeout(() => void loadUsers(), 0)
    return () => clearTimeout(t)
  }, [loadUsers])

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (creating) return
    setCreateError(null)
    setCreating(true)
    const result = await callApi<{ user: AdminUser }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ identifier, name, password, role }),
    })
    setCreating(false)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setCreateError(result.error)
      return
    }
    setIdentifier('')
    setName('')
    setPassword('')
    setRole('USER')
    await loadUsers()
  }

  const startEdit = (user: AdminUser) => {
    setEditingId(user.id)
    setEditName(user.name ?? '')
    setEditPassword('')
    setEditError(null)
    setRowErrors((prev) => ({ ...prev, [user.id]: '' }))
  }

  const handleSaveEdit = async (user: AdminUser) => {
    if (savingEdit) return
    setEditError(null)
    setSavingEdit(true)
    const payload: { name?: string; password?: string } = { name: editName }
    if (editPassword.length > 0) payload.password = editPassword
    const result = await callApi<{ user: AdminUser }>(`/api/admin/users/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
    setSavingEdit(false)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setEditError(result.error)
      return
    }
    setUsers((prev) => prev.map((u) => (u.id === user.id ? result.data.user : u)))
    setEditingId(null)
    setEditPassword('')
  }

  const handleToggleActive = async (user: AdminUser) => {
    if (busyId) return
    setBusyId(user.id)
    setRowErrors((prev) => ({ ...prev, [user.id]: '' }))
    const result = await callApi<{ user: AdminUser }>(`/api/admin/users/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: !user.active }),
    })
    setBusyId(null)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setRowErrors((prev) => ({ ...prev, [user.id]: result.error }))
      return
    }
    setUsers((prev) => prev.map((u) => (u.id === user.id ? result.data.user : u)))
  }

  const handleDelete = async (user: AdminUser) => {
    if (busyId) return
    const label = user.name ? `${user.name} (${user.identifier})` : user.identifier
    if (!window.confirm(`Excluir o usuário "${label}"? Esta ação não pode ser desfeita.`)) {
      return
    }
    setBusyId(user.id)
    setRowErrors((prev) => ({ ...prev, [user.id]: '' }))
    const result = await callApi<{ ok: boolean }>(`/api/admin/users/${user.id}`, {
      method: 'DELETE',
    })
    setBusyId(null)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setRowErrors((prev) => ({ ...prev, [user.id]: result.error }))
      return
    }
    if (editingId === user.id) setEditingId(null)
    await loadUsers()
  }

  return (
    <div className="space-y-5">
      {/* Formulário de criação */}
      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-white/10 bg-[#181433]/70 p-4 sm:p-5"
      >
        <div className="mb-4 flex items-center gap-2">
          <Plus className="h-4 w-4 text-violet-300" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-zinc-100">Novo usuário</h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="new-user-identifier" className="text-zinc-300">
              Identificador
            </Label>
            <Input
              id="new-user-identifier"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Email ou número"
              className={inputClass}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-user-name" className="text-zinc-300">
              Nome
            </Label>
            <Input
              id="new-user-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome do usuário"
              className={inputClass}
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-user-password" className="text-zinc-300">
              Senha
            </Label>
            <Input
              id="new-user-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 4 caracteres"
              className={inputClass}
              autoComplete="new-password"
              minLength={4}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-user-role" className="text-zinc-300">
              Perfil
            </Label>
            <Select value={role} onValueChange={(v) => setRole(v === 'ADMIN' ? 'ADMIN' : 'USER')}>
              <SelectTrigger id="new-user-role" className={`w-full ${inputClass}`}>
                <SelectValue placeholder="Selecione o perfil" />
              </SelectTrigger>
              <SelectContent className="border-white/10 bg-[#181433] text-zinc-100">
                <SelectItem value="USER">Usuário</SelectItem>
                <SelectItem value="ADMIN">Administrador</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {createError && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-300"
          >
            {createError}
          </p>
        )}

        <Button
          type="submit"
          disabled={creating}
          className="mt-4 h-10 bg-violet-600 text-white hover:bg-violet-500"
        >
          {creating ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Criando…
            </>
          ) : (
            'Criar usuário'
          )}
        </Button>
      </form>

      {/* Lista */}
      <div>
        <h3 className="mb-2 px-1 text-sm font-semibold text-zinc-300">
          Usuários cadastrados
          {users.length > 0 ? ` (${users.length})` : ''}
        </h3>
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#181433]/50 py-10 text-sm text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Carregando usuários…
          </div>
        ) : listError ? (
          <p
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {listError}
          </p>
        ) : users.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#181433]/50 py-10 text-center text-sm text-zinc-400">
            Nenhum usuário cadastrado.
          </div>
        ) : (
          <ul
            className={`max-h-[440px] space-y-2 overflow-y-auto pr-1 ${thinScrollbar}`}
          >
            {users.map((user) => (
              <li
                key={user.id}
                className="rounded-xl border border-white/10 bg-[#181433]/70 p-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-zinc-100">
                        {user.identifier}
                      </span>
                      <Badge
                        variant="outline"
                        className={
                          user.role === 'ADMIN'
                            ? 'border-violet-400/30 bg-violet-500/15 text-violet-300'
                            : 'border-white/10 bg-white/5 text-zinc-300'
                        }
                      >
                        {user.role === 'ADMIN' ? 'Administrador' : 'Usuário'}
                      </Badge>
                      {!user.active && (
                        <Badge
                          variant="outline"
                          className="border-red-400/30 bg-red-500/10 text-red-300"
                        >
                          Inativo
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-zinc-500">
                      {user.name ? `${user.name} · ` : ''}criado em {formatDate(user.createdAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <div className="mr-1 flex items-center gap-2">
                      <span className="hidden text-xs text-zinc-400 sm:inline">
                        {user.active ? 'Ativo' : 'Inativo'}
                      </span>
                      <Switch
                        checked={user.active}
                        onCheckedChange={() => void handleToggleActive(user)}
                        disabled={busyId === user.id}
                        aria-label={`Ativar ou desativar o usuário ${user.identifier}`}
                        className="data-[state=checked]:bg-violet-600"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => startEdit(user)}
                      aria-label={`Editar usuário ${user.identifier}`}
                      className="h-9 w-9 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => void handleDelete(user)}
                      disabled={busyId === user.id}
                      aria-label={`Excluir usuário ${user.identifier}`}
                      className="h-9 w-9 text-red-400 hover:bg-red-500/10 hover:text-red-300"
                    >
                      {busyId === user.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>

                {rowErrors[user.id] && (
                  <p
                    role="alert"
                    className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[13px] text-red-300"
                  >
                    {rowErrors[user.id]}
                  </p>
                )}

                {editingId === user.id && (
                  <div className="mt-3 space-y-3 rounded-lg border border-white/10 bg-black/25 p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`edit-name-${user.id}`} className="text-zinc-300">
                          Nome
                        </Label>
                        <Input
                          id={`edit-name-${user.id}`}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className={inputClass}
                          autoComplete="off"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`edit-password-${user.id}`} className="text-zinc-300">
                          Nova senha
                        </Label>
                        <Input
                          id={`edit-password-${user.id}`}
                          type="password"
                          value={editPassword}
                          onChange={(e) => setEditPassword(e.target.value)}
                          placeholder="Deixe vazio para manter"
                          className={inputClass}
                          autoComplete="new-password"
                          minLength={4}
                        />
                      </div>
                    </div>
                    {editError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[13px] text-red-300"
                      >
                        {editError}
                      </p>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setEditingId(null)}
                        className="h-9 text-zinc-300 hover:bg-white/10"
                      >
                        Cancelar
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void handleSaveEdit(user)}
                        disabled={savingEdit}
                        className="h-9 bg-violet-600 text-white hover:bg-violet-500"
                      >
                        {savingEdit ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                            Salvando…
                          </>
                        ) : (
                          'Salvar alterações'
                        )}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Painel: Servidores XC                                               */
/* ------------------------------------------------------------------ */

type TestState = { state: 'testing' } | { state: 'done'; result: XcTestResult }

function ServersPanel({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [servers, setServers] = useState<XcServerRow[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  // criação
  const [name, setName] = useState('')
  const [host, setHost] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // ações por linha
  const [busyId, setBusyId] = useState<string | null>(null)
  const [tests, setTests] = useState<Record<string, TestState>>({})
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})

  const loadServers = useCallback(async () => {
    setLoading(true)
    setListError(null)
    const result = await callApi<{ servers: XcServerRow[] }>('/api/admin/xc')
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setListError(result.error)
      setLoading(false)
      return
    }
    setServers(result.data.servers)
    setLoading(false)
  }, [onSessionExpired])

  useEffect(() => {
    // deferido: evita setState síncrono no corpo do effect (regra react-hooks)
    const t = setTimeout(() => void loadServers(), 0)
    return () => clearTimeout(t)
  }, [loadServers])

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (creating) return
    setCreateError(null)
    setCreating(true)
    const result = await callApi<{ server: XcServerRow }>('/api/admin/xc', {
      method: 'POST',
      body: JSON.stringify({ name, host, username, password }),
    })
    setCreating(false)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setCreateError(result.error)
      return
    }
    setName('')
    setHost('')
    setUsername('')
    setPassword('')
    await loadServers()
  }

  const handleTest = async (server: XcServerRow) => {
    setTests((prev) => ({ ...prev, [server.id]: { state: 'testing' } }))
    setRowErrors((prev) => ({ ...prev, [server.id]: '' }))
    const result = await callApi<XcTestResult>('/api/admin/xc/test', {
      method: 'POST',
      body: JSON.stringify({ host: server.host, username: server.username, password: server.password }),
    })
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setTests((prev) => ({
        ...prev,
        [server.id]: { state: 'done', result: { ok: false, error: result.error } },
      }))
      return
    }
    setTests((prev) => ({ ...prev, [server.id]: { state: 'done', result: result.data } }))
  }

  const handleToggleEnabled = async (server: XcServerRow) => {
    if (busyId) return
    setBusyId(server.id)
    setRowErrors((prev) => ({ ...prev, [server.id]: '' }))
    const result = await callApi<{ server: XcServerRow }>(`/api/admin/xc/${server.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !server.enabled }),
    })
    setBusyId(null)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setRowErrors((prev) => ({ ...prev, [server.id]: result.error }))
      return
    }
    setServers((prev) => prev.map((s) => (s.id === server.id ? result.data.server : s)))
  }

  const handleDelete = async (server: XcServerRow) => {
    if (busyId) return
    if (!window.confirm(`Excluir o servidor "${server.name}"? Esta ação não pode ser desfeita.`)) {
      return
    }
    setBusyId(server.id)
    setRowErrors((prev) => ({ ...prev, [server.id]: '' }))
    const result = await callApi<{ ok: boolean }>(`/api/admin/xc/${server.id}`, {
      method: 'DELETE',
    })
    setBusyId(null)
    if (!result.ok) {
      if (result.sessionExpired) onSessionExpired()
      setRowErrors((prev) => ({ ...prev, [server.id]: result.error }))
      return
    }
    await loadServers()
  }

  return (
    <div className="space-y-5">
      {/* Formulário de criação */}
      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-white/10 bg-[#181433]/70 p-4 sm:p-5"
      >
        <div className="mb-4 flex items-center gap-2">
          <Plus className="h-4 w-4 text-violet-300" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-zinc-100">Novo servidor XC</h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="new-xc-name" className="text-zinc-300">
              Nome
            </Label>
            <Input
              id="new-xc-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Painel principal"
              className={inputClass}
              autoComplete="off"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-xc-host" className="text-zinc-300">
              Host
            </Label>
            <Input
              id="new-xc-host"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="http://host:porta"
              className={inputClass}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-xc-username" className="text-zinc-300">
              Usuário
            </Label>
            <Input
              id="new-xc-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Usuário do painel"
              className={inputClass}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-xc-password" className="text-zinc-300">
              Senha
            </Label>
            <Input
              id="new-xc-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Senha do painel"
              className={inputClass}
              autoComplete="new-password"
              required
            />
          </div>
        </div>

        {createError && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-300"
          >
            {createError}
          </p>
        )}

        <Button
          type="submit"
          disabled={creating}
          className="mt-4 h-10 bg-violet-600 text-white hover:bg-violet-500"
        >
          {creating ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Adicionando…
            </>
          ) : (
            'Adicionar servidor'
          )}
        </Button>
      </form>

      {/* Lista */}
      <div>
        <h3 className="mb-2 px-1 text-sm font-semibold text-zinc-300">
          Servidores cadastrados
          {servers.length > 0 ? ` (${servers.length})` : ''}
        </h3>
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#181433]/50 py-10 text-sm text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Carregando servidores…
          </div>
        ) : listError ? (
          <p
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {listError}
          </p>
        ) : servers.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#181433]/50 py-10 text-center text-sm text-zinc-400">
            Nenhum servidor cadastrado.
          </div>
        ) : (
          <ul
            className={`max-h-[440px] space-y-2 overflow-y-auto pr-1 ${thinScrollbar}`}
          >
            {servers.map((server) => {
              const test = tests[server.id]
              return (
                <li
                  key={server.id}
                  className="rounded-xl border border-white/10 bg-[#181433]/70 p-4"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-zinc-100">
                          {server.name}
                        </span>
                        <Badge
                          variant="outline"
                          className={
                            server.enabled
                              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                              : 'border-white/10 bg-white/5 text-zinc-400'
                          }
                        >
                          {server.enabled ? 'Ativo' : 'Desativado'}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-zinc-500">
                        {server.host} · usuário: {server.username}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleTest(server)}
                        disabled={test?.state === 'testing'}
                        className="h-9 border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20 hover:text-violet-100"
                      >
                        {test?.state === 'testing' ? (
                          <>
                            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                            Testando…
                          </>
                        ) : (
                          <>
                            <PlugZap className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            Testar
                          </>
                        )}
                      </Button>
                      <Switch
                        checked={server.enabled}
                        onCheckedChange={() => void handleToggleEnabled(server)}
                        disabled={busyId === server.id}
                        aria-label={`Ativar ou desativar o servidor ${server.name}`}
                        className="data-[state=checked]:bg-violet-600"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => void handleDelete(server)}
                        disabled={busyId === server.id}
                        aria-label={`Excluir servidor ${server.name}`}
                        className="h-9 w-9 text-red-400 hover:bg-red-500/10 hover:text-red-300"
                      >
                        {busyId === server.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                  </div>

                  {rowErrors[server.id] && (
                    <p
                      role="alert"
                      className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[13px] text-red-300"
                    >
                      {rowErrors[server.id]}
                    </p>
                  )}

                  {test?.state === 'done' && (
                    <div className="mt-2 rounded-lg border border-white/10 bg-black/25 px-3 py-2">
                      {test.result.ok ? (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-zinc-300">
                          <span className="flex items-center gap-1.5 font-medium text-emerald-300">
                            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                            Conectado
                          </span>
                          <span>
                            Status: <span className="text-zinc-100">{test.result.info.status ?? '—'}</span>
                          </span>
                          <span>
                            Expira em: <span className="text-zinc-100">{formatExpDate(test.result.info.expDate)}</span>
                          </span>
                          <span>
                            Conexões:{' '}
                            <span className="text-zinc-100">
                              {test.result.info.activeCons ?? '—'} de {test.result.info.maxConnections ?? '—'}
                            </span>
                          </span>
                        </div>
                      ) : (
                        <p role="alert" className="text-[13px] text-red-300">
                          {test.result.error}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Tela principal                                                      */
/* ------------------------------------------------------------------ */

export function AdminView({ onClose }: { onClose: () => void }) {
  const [sessionError, setSessionError] = useState(false)

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[radial-gradient(ellipse_at_top,#1d1840_0%,#131028_55%,#0d0b1f_100%)]">
      <header className="sticky top-0 z-10 border-b border-white/10 bg-[#0d0b1f]/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-violet-400/30 bg-violet-500/15">
            <ShieldCheck className="h-5 w-5 text-violet-300" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-bold tracking-wide text-white sm:text-lg">
              Painel do Administrador
            </h1>
            <p className="hidden text-xs text-zinc-400 sm:block">
              Gerencie os usuários do app e os servidores Xtream Codes
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Fechar painel do administrador"
            className="h-9 w-9 shrink-0 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 sm:px-6">
        {sessionError && (
          <p
            role="alert"
            className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {SESSION_EXPIRED_MESSAGE}
          </p>
        )}

        <Tabs defaultValue="usuarios" className="gap-4">
          <TabsList className="h-10 w-full bg-white/5 p-1 sm:w-fit">
            <TabsTrigger
              value="usuarios"
              className="h-full gap-1.5 px-4 text-zinc-300 data-[state=active]:bg-[#181433] data-[state=active]:text-white"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              Usuários
            </TabsTrigger>
            <TabsTrigger
              value="servidores"
              className="h-full gap-1.5 px-4 text-zinc-300 data-[state=active]:bg-[#181433] data-[state=active]:text-white"
            >
              <Server className="h-4 w-4" aria-hidden="true" />
              Servidores XC
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value="usuarios"
            forceMount
            className="data-[state=inactive]:hidden"
          >
            <UsersPanel onSessionExpired={() => setSessionError(true)} />
          </TabsContent>
          <TabsContent
            value="servidores"
            forceMount
            className="data-[state=inactive]:hidden"
          >
            <ServersPanel onSessionExpired={() => setSessionError(true)} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
