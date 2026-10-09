# mcp-pessoal

Servidor [MCP](https://modelcontextprotocol.io) que junta **Google Calendar**, **TickTick** e **Organizze** em ferramentas únicas para o Claude (Claude Code e Claude Desktop). Em vez de abrir três apps, você pergunta e o Claude já cruza agenda, tarefas e contas.

JavaScript puro (ESM), sem build, Node 22. Só duas dependências: `@modelcontextprotocol/sdk` e `zod`.

## O que dá para perguntar

- "O que tenho pra hoje?" (agenda + tarefas atrasadas/do dia + contas que vencem nos próximos 3 dias)
- "Marca um dentista amanhã às 14h" / "Cria uma tarefa 'ligar pro contador' para sexta, prioridade alta"
- "Quais tarefas estão atrasadas?" / "Conclui a tarefa X"
- "Quanto tenho a pagar nos próximos 10 dias?"
- "Como foi meu mês? Onde mais gastei?"
- "Vamos fazer a revisão semanal" (prompt `revisao_semanal`) ou "Planeja meu dia" (prompt `planejar_dia`)

## Instalação

```bash
git clone https://github.com/srlorenzos/mcp-pessoal.git
cd mcp-pessoal
npm install
cp .env.exemplo .env   # e preencha só as fontes que quiser usar
```

Fontes sem credenciais ficam desligadas: as ferramentas delas nem aparecem. Sem nenhuma fonte, o servidor expõe só a ferramenta `status`, que explica como configurar.

### Google Calendar

1. No [Google Cloud Console](https://console.cloud.google.com), ative a **Google Calendar API** e crie uma credencial OAuth do tipo **App da Web** com o URI de redirecionamento `http://localhost:8765/callback`.
2. Coloque `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no `.env`.
3. Rode `npm run autorizar -- google`, autorize no navegador e copie o `GOOGLE_REFRESH_TOKEN` impresso para o `.env`.

Escopo pedido: `https://www.googleapis.com/auth/calendar.events` (ler e criar eventos; não dá acesso a configurações dos calendários). `GOOGLE_CALENDARIOS` aceita ids separados por vírgula (padrão `primary`).

> **Atenção:** se o app OAuth está em modo **Teste**, o refresh token expira em **7 dias**. Publique o app em **Produção** (tela de consentimento) para o token durar.

### TickTick

1. Crie um app em [developer.ticktick.com](https://developer.ticktick.com/manage) com o redirecionamento `http://localhost:8765/callback`.
2. Coloque `TICKTICK_CLIENT_ID` e `TICKTICK_CLIENT_SECRET` no `.env`.
3. Rode `npm run autorizar -- ticktick` e copie o `TICKTICK_TOKEN` impresso.

Escopos: `tasks:read tasks:write`. O token dura cerca de **180 dias**; depois rode o comando de novo.

### Organizze

Pegue o token em *Configurações > Minha conta* e preencha `ORGANIZZE_EMAIL` e `ORGANIZZE_TOKEN`. O acesso é **somente leitura**.

## Usar no Claude Code

```bash
claude mcp add pessoal -- node C:/caminho/mcp-pessoal/src/index.js
```

O servidor carrega o `.env` que fica ao lado do projeto, mesmo quando o Claude o inicia de outra pasta.

## Usar no Claude Desktop

Em `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "pessoal": {
      "command": "node",
      "args": ["C:/caminho/mcp-pessoal/src/index.js"]
    }
  }
}
```

Reinicie o Claude Desktop depois de salvar.

## Ferramentas

| Ferramenta | Fonte | O que faz |
| --- | --- | --- |
| `agenda_do_dia` | qualquer | Eventos do dia, tarefas atrasadas e do dia, contas que vencem nos próximos 3 dias |
| `listar_eventos` | Google | Eventos entre duas datas (`inicio`, `fim`, `calendarios?`) |
| `criar_evento` | Google | Cria evento (`titulo`, `inicio`, `fim`, `descricao?`) |
| `listar_tarefas` | TickTick | Filtro `atrasadas`, `hoje`, `semana`, `sem_data` ou `todas`; `lista?` |
| `criar_tarefa` | TickTick | `titulo`, `data?`, `hora?`, `prioridade?`, `lista?`, `tags?`, `descricao?` |
| `concluir_tarefa` | TickTick | Conclui por `tarefa_id` e `lista_id` |
| `listar_listas` | TickTick | Lista os projetos |
| `contas_a_pagar` | Organizze | Contas não pagas e faturas de cartão em aberto (`dias`, padrão 7) |
| `resumo_financeiro` | Organizze | Receitas, despesas, resultado e top categorias de um mês (`mes` AAAA-MM) |
| `status` | nenhuma | Só aparece sem fontes configuradas; explica a configuração |

Prompts: `revisao_semanal` (roteiro GTD) e `planejar_dia`.

Compras no cartão nunca contam como conta a pagar: o que vence é a **fatura**.

## Segurança

- Tokens ficam só no seu `.env` local (ignorado pelo git); nada é enviado a terceiros.
- A máquina só conversa com as APIs oficiais do Google, TickTick e Organizze.
- Organizze é **somente leitura**: nenhuma ferramenta escreve dados financeiros.
- Escopos mínimos: `calendar.events` no Google; `tasks:read tasks:write` no TickTick.
- O servidor nunca escreve em stdout além do protocolo; logs vão para stderr.

## Desenvolvimento

```bash
npm test
```

Os testes usam `fetch` simulado e um cliente MCP em memória; não tocam nas APIs reais.

## Licença

MIT © Eduardo Lorenzo
