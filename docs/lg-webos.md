# P2P TV na LG webOS TV — Instalação na sua TV e publicação na Loja

O app LG (`webos/`) é um **client fino**: só um lançador com a logo que abre a
interface completa (Next.js) rodando na VPS. Nada de stream passa por ele —
todas as URLs continuam mascaradas (`/api/stream/<token>`) e o P2P segue ativo.

---

## 1) Instalar na SUA TV (Dev Mode — 10 minutos)

O pacote já está pronto: **`dist/com.p2ptv.tv_1.0.0_all.ipk`**

### Na TV (uma vez)

1. Conecte a TV na internet (Wi-Fi ou cabo).
2. Crie/entre com uma **conta LG** nas configurações da TV.
3. Abra a **LG Content Store** e instale o app **"Developer Mode"** (da LG).
4. Abra o app **Developer Mode**:
   - Faça login com a conta LG;
   - Ative **Dev Mode** (Status: ON);
   - Ative **Key Server** (ON) — ao ativar, ele mostra uma **passphrase** (guarde);
   - Anote o **IP da TV** (ex.: `192.168.0.42`).

### No seu PC

```bash
# uma vez: instalar as ferramentas da LG (requer Node.js)
npm install -g @webos-tools/cli

# registrar a TV (troque pelo IP anotado; nome do device: tv)
ares-setup-device --add tv --info "host=192.168.0.42;port=9922;user=prisoner;open=true"

# instalar o app (vai pedir a PASSPHRASE mostrada no app Developer Mode)
ares-install --device tv dist/com.p2ptv.tv_1.0.0_all.ipk

# abrir o app
ares-launch --device tv com.p2ptv.tv
```

Pronto: o app aparece na **gaveta de apps da TV** com a logo roxa "P2P TV".
Ele conecta na VPS e abre o guia completo (controle remoto funciona nativamente:
setas, OK, Back, Exit, play/pause e dígitos).

### Renovação do Dev Mode (importante)

O modo desenvolvedor **expira em 50 horas**. Para renovar: abra o app
**Developer Mode** na TV e toque em **estender/renovar** (a TV precisa estar
on-line). Cada renovação devolve +50h. É a limitação da LG para apps fora da
Loja — para os amigos testarem sem esse limite, é preciso publicar (item 2).

> Dica: se `ares-install` falhar com timeout, confirme que PC e TV estão na
> mesma rede e que a porta 9922 está liberada no roteador.

---

## 2) Publicar na LOJA LG (para os amigos instalarem direto)

### Pré-requisito bloqueador hoje: HTTPS na VPS

A LG exige app público, seguro e estável. Hoje o servidor responde em
`http://177.155.199.104:4100` (IP + HTTP). Para a Loja é necessário:

1. **Domínio próprio** (ex.: `p2ptv.com.br` — qualquer registrador);
2. DNS apontando para `177.155.199.104`;
3. **Certificado TLS** (Let's Encrypt grátis) — sugerido Caddy ou nginx na
   frente do serviço `p2ptv` (a Caddy emite e renova certificado sozinha):
   ```
   p2ptv.seudominio.com {
       reverse_proxy 127.0.0.1:4100
   }
   ```
4. Reempacotar o app apontando para o novo endereço — editar em
   `webos/index.html` a constante `APP_URL` (única linha a mudar) e rodar
   `bash scripts/build-webos.sh`.

### Cadastro no LG Seller Portal

1. Acesse **https://seller.lgappstv.com** (LG Seller Portal) e crie a conta de
   vendedor (dados pessoais/empresa + verificação da LG).
2. No portal: **Add New App → TV Web App**.
3. Preencha:
   - **App ID**: `com.p2ptv.tv` · **Versão**: 1.0.0;
   - **Binário**: envie `dist/com.p2ptv.tv_1.0.0_all.ipk`;
   - **Ícones**: já embutidos no pacote (80×80, 130×130, bgImage 512×512);
   - **Screenshots**: 2+ imagens 1280×720 do app rodando (guia, player, canais);
   - **Política de privacidade**: URL — já existe `/privacy.html` no servidor
     (use a URL final em HTTPS);
   - **Classificação etária**, países (Brasil) e descrição em pt-BR.
4. **Submit** → o app entra na fila de **QA da LG** (revisão técnica de
   segurança/conteúdo — costuma levar alguns dias úteis).
5. Aprovado → o app aparece na LG Content Store do país escolhido. Se a LG
   pedir ajustes, eles listam os motivos no portal (corrige → reenvia).

### Enquanto a Loja não sai (teste dos amigos)

Qualquer amigo pode testar **hoje** com o processo do item 1 na TV dele
(Developer Mode + `ares-install`) — vale para quantas TVs quiserem, cada uma
renovando o modo a cada 50h.

---

## Estrutura do pacote

| Arquivo                      | Papel                                            |
| ---------------------------- | ------------------------------------------------ |
| `webos/appinfo.json`         | Manifesto do app (id `com.p2ptv.tv`, type `web`) |
| `webos/index.html`           | Client fino (splash → conecta na VPS e navega)   |
| `webos/icon80x80.png`        | Ícone da gaveta de apps                          |
| `webos/largeIcon130x130.png` | Ícone grande da Loja                             |
| `webos/bgImage512x512.png`   | Splash/fundo na Loja                             |
| `scripts/build-webos.sh`     | Gera o `.ipk` em `dist/` (usa ares-package)      |

**Comandos úteis no dia a dia:**

```bash
ares-launch --device tv com.p2ptv.tv       # abrir
ares-install --device tv dist/com.p2ptv.tv_1.0.0_all.ipk  # atualizar
ares-inspect --device tv -s com.p2ptv.tv   # console/log do app na TV
ares-device-info --device tv               # info da TV
```
