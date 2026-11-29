# Task ID: 5-b — Painel Admin (rotas /api/admin + admin-view.tsx)

## Resumo
Implementado o painel administrativo do P2P TV: 5 rotas de API restritas a ADMIN + UI client completa em abas (Usuários / Servidores XC), tema dark violeta/zinc, textos pt-BR.

## Artefatos criados
- `src/app/api/admin/users/route.ts` — GET (lista sem passwordHash) / POST (cria usuário; valida identifier, senha ≥ 4, role; duplicado → 400 "Identificador já cadastrado.").
- `src/app/api/admin/users/[id]/route.ts` — PATCH (nome/role/active/senha com hashPassword; 403 se admin tentar tirar o próprio ADMIN ou se desativar) / DELETE (403 autoexclusão, 400 último ADMIN). `params` como Promise (Next.js 16).
- `src/app/api/admin/xc/route.ts` — GET (inclui senha: painel é do admin) / POST (trim + normalização de host com prefixo http://).
- `src/app/api/admin/xc/[id]/route.ts` — PATCH (mesma normalização; validações de vazio) / DELETE.
- `src/app/api/admin/xc/test/route.ts` — teste XC real: `fetchUpstream` (proxy de saída) em `player_api.php`, timeout 15s; sucesso → { ok, info: {status, expDate, maxConnections, activeCons} }; falha de credenciais/rede com mensagens fixas em pt-BR (nunca ecoa credenciais/URL).
- `src/components/tv/admin-view.tsx` — `AdminView({ onClose })`: fixed inset-0, header sticky com X, Tabs; criação/edição inline/switch ativo/exclusão com confirm() para usuários; criação/testar (estado por servidor)/switch enabled/exclusão para XC; erros inline vermelhos; banner "Sessão expirada — faça login novamente." em 401/403; scrollbars finas; acessível (labels, aria-labels, role=alert).

## Decisões
- Guard simplificado: `requireAdmin()` null → 401 único em todas as rotas.
- Teste XC aceita `auth === true` OU `Number(auth) === 1` (XC Reborn devolve numérico; mesma regra validada em xc.server.ts na task 4).
- Teste responde sempre 200 com flag `ok` (a UI decide como exibir).
- TabsContent com `forceMount` + `data-[state=inactive]:hidden` para preservar estado dos formulários ao alternar abas.
- Efeitos de carregamento deferidos via `setTimeout(0)` por causa da regra `react-hooks/set-state-in-effect` (mesma abordagem de tasks anteriores).
- AdminView ainda não é montado pelo TvApp — integração/entrada no app é da task 5 principal.

## Verificação
- `bun run lint`: limpo (0 erros/warnings).
- `bunx tsc --noEmit`: nenhum erro nos arquivos criados (restam apenas erros pré-existentes em examples/, skills/ e arquivos de tasks anteriores).
- `dev.log`: compilação limpa após a criação dos arquivos.
