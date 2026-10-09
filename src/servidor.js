import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { brl, dataPorExtenso, diasEntre, hojeISO, horaLocal, inicioDoDia, somarDias } from './fontes/datas.js';

const DATA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD');

const texto = (t, estruturado) => ({
  content: [{ type: 'text', text: t }],
  ...(estruturado ? { structuredContent: estruturado } : {}),
});

const falha = (erro) => ({
  isError: true,
  content: [{ type: 'text', text: `Erro: ${erro instanceof Error ? erro.message : String(erro)}` }],
});

// Nunca deixa uma exceção escapar: vira resultado com isError.
const seguro = (fn) => async (args) => {
  try {
    return await fn(args ?? {});
  } catch (erro) {
    console.error('[mcp-pessoal]', erro);
    return falha(erro);
  }
};

// ---------- formatação ----------

export function linhaEvento(e) {
  const quando = e.diaInteiro ? 'dia inteiro' : `${horaLocal(e.inicio)}-${horaLocal(e.fim)}`;
  return `- ${quando}: ${e.titulo}${e.local ? ` (${e.local})` : ''}`;
}

export function linhaTarefa(t, hoje) {
  const partes = [`- ${t.titulo}`];
  if (t.prioridade) partes.push(`[${t.prioridade}]`);
  if (t.prazo) {
    const dia = hojeISO(t.prazo);
    const atraso = diasEntre(dia, hoje);
    const hora = t.diaInteiro ? '' : ` ${horaLocal(t.prazo)}`;
    partes.push(`(${dia.split('-').reverse().join('/')}${hora}${atraso > 0 ? `, atrasada ${atraso}d` : ''})`);
  }
  if (t.lista) partes.push(`em ${t.lista}`);
  if (t.tags.length) partes.push(t.tags.map((x) => `#${x}`).join(' '));
  partes.push(`\`${t.listaId}/${t.id}\``);
  return partes.join(' ');
}

export function linhaConta(c, hoje) {
  const d = diasEntre(hoje, c.vencimento);
  const quando = d < 0 ? `venceu há ${-d}d` : d === 0 ? 'vence hoje' : `vence em ${d}d`;
  return `- ${c.descricao}: ${brl(c.valor)} (${c.vencimento.split('-').reverse().join('/')}, ${quando})`;
}

const secao = (titulo, linhas, vazio) => `## ${titulo}\n${linhas.length ? linhas.join('\n') : vazio}`;

export function filtrarTarefas(tarefas, filtro, hoje) {
  const dia = (t) => (t.prazo ? hojeISO(t.prazo) : null);
  const fim = somarDias(hoje, 7);
  const f = {
    atrasadas: (t) => dia(t) && dia(t) < hoje,
    hoje: (t) => dia(t) === hoje,
    semana: (t) => dia(t) && dia(t) >= hoje && dia(t) <= fim,
    sem_data: (t) => !t.prazo,
    todas: () => true,
  }[filtro];
  const peso = { alta: 0, 'média': 1, baixa: 2 };
  return tarefas.filter(f).sort((a, b) =>
    (a.prazo?.getTime() ?? Infinity) - (b.prazo?.getTime() ?? Infinity)
    || (peso[a.prioridade] ?? 3) - (peso[b.prioridade] ?? 3));
}

// ---------- servidor ----------

/**
 * @param {{google?: object, ticktick?: object, organizze?: object, hoje?: () => Date, calendarios?: string[]}} fontes
 */
export function criarServidor({ google, ticktick, organizze, hoje = () => new Date(), calendarios = ['primary'] } = {}) {
  const server = new McpServer({ name: 'mcp-pessoal', version: '1.0.0' });
  const temAlguma = Boolean(google || ticktick || organizze);

  if (!temAlguma) {
    server.registerTool('status', {
      title: 'Status da configuração',
      description: 'Mostra como configurar o mcp-pessoal. Nenhuma fonte (Google Calendar, TickTick, Organizze) está configurada.',
      annotations: { readOnlyHint: true },
    }, async () => texto([
      'O mcp-pessoal está rodando, mas nenhuma fonte foi configurada.',
      '',
      '1. Copie `.env.exemplo` para `.env` na pasta do projeto.',
      '2. Preencha as variáveis das fontes que quiser:',
      '   - Google Calendar: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN (rode `npm run autorizar -- google`)',
      '   - TickTick: TICKTICK_CLIENT_ID, TICKTICK_CLIENT_SECRET, TICKTICK_TOKEN (rode `npm run autorizar -- ticktick`)',
      '   - Organizze: ORGANIZZE_EMAIL, ORGANIZZE_TOKEN',
      '3. Reinicie o Claude (ou o servidor MCP).',
    ].join('\n')));
    return server;
  }

  const hojeDia = () => hojeISO(hoje());

  // ----- agenda do dia (cruza as fontes) -----
  server.registerTool('agenda_do_dia', {
    title: 'Agenda do dia',
    description: 'Resumo único do dia: eventos da agenda, tarefas atrasadas e do dia, e contas que vencem no dia e nos próximos 3 dias.',
    inputSchema: { data: DATA.optional().describe('Dia no formato AAAA-MM-DD (padrão: hoje)') },
    annotations: { readOnlyHint: true },
  }, seguro(async ({ data }) => {
    const dia = data ?? hojeDia();
    const [eventos, tarefas, contas] = await Promise.allSettled([
      google ? google.eventos(inicioDoDia(dia), inicioDoDia(somarDias(dia, 1)), calendarios) : null,
      ticktick ? ticktick.todasTarefas() : null,
      organizze ? organizze.contasAPagar(3, dia) : null,
    ]);
    const blocos = [`# ${dataPorExtenso(dia)}`];
    const estruturado = { data: dia };

    const trata = (r, nome, montar) => {
      if (r.status === 'rejected') {
        blocos.push(`## ${nome}\nNão consegui carregar: ${r.reason?.message ?? r.reason}`);
      } else if (r.value !== null) montar(r.value);
    };
    trata(eventos, 'Agenda', (v) => {
      estruturado.eventos = v;
      blocos.push(secao('Agenda', v.map(linhaEvento), 'Nenhum evento.'));
    });
    trata(tarefas, 'Tarefas', (v) => {
      const atrasadas = filtrarTarefas(v, 'atrasadas', dia);
      const doDia = filtrarTarefas(v, 'hoje', dia);
      estruturado.tarefas = { atrasadas, doDia };
      blocos.push(secao('Tarefas atrasadas', atrasadas.map((t) => linhaTarefa(t, dia)), 'Nenhuma.'));
      blocos.push(secao('Tarefas do dia', doDia.map((t) => linhaTarefa(t, dia)), 'Nenhuma.'));
    });
    trata(contas, 'Contas', (v) => {
      const fim = somarDias(dia, 3);
      const lista = v.filter((c) => c.vencimento <= fim);
      estruturado.contas = lista;
      blocos.push(secao('Contas (hoje e próximos 3 dias)', lista.map((c) => linhaConta(c, dia)), 'Nenhuma conta a vencer.'));
    });
    return texto(blocos.join('\n\n'), JSON.parse(JSON.stringify(estruturado)));
  }));

  // ----- Google Calendar -----
  if (google) {
    server.registerTool('listar_eventos', {
      title: 'Listar eventos',
      description: 'Lista eventos do Google Calendar entre duas datas (inclusive).',
      inputSchema: {
        inicio: DATA.describe('Primeiro dia (AAAA-MM-DD)'),
        fim: DATA.describe('Último dia (AAAA-MM-DD), inclusive'),
        calendarios: z.array(z.string()).optional().describe('Ids de calendários (padrão: os configurados)'),
      },
      annotations: { readOnlyHint: true },
    }, seguro(async ({ inicio, fim, calendarios: cals }) => {
      const eventos = await google.eventos(inicioDoDia(inicio), inicioDoDia(somarDias(fim, 1)), cals?.length ? cals : calendarios);
      const porDia = new Map();
      for (const e of eventos) {
        const d = hojeISO(e.inicio);
        porDia.set(d, [...(porDia.get(d) ?? []), linhaEvento(e)]);
      }
      const corpo = [...porDia].map(([d, ls]) => `## ${dataPorExtenso(d)}\n${ls.join('\n')}`).join('\n\n');
      return texto(corpo || 'Nenhum evento no período.', { eventos: JSON.parse(JSON.stringify(eventos)) });
    }));

    server.registerTool('criar_evento', {
      title: 'Criar evento',
      description: 'Cria um evento no Google Calendar (fuso America/Sao_Paulo). Datas em ISO local, ex.: 2026-10-10T14:00:00.',
      inputSchema: {
        titulo: z.string().min(1),
        inicio: z.string().describe('Início, ISO local (AAAA-MM-DDTHH:mm:ss)'),
        fim: z.string().describe('Fim, ISO local (AAAA-MM-DDTHH:mm:ss)'),
        descricao: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    }, seguro(async (args) => {
      const e = await google.criarEvento(args);
      return texto(`Evento criado: ${e.titulo} (${hojeISO(e.inicio)} ${linhaEvento(e).slice(2, 13)})${e.link ? `\n${e.link}` : ''}`,
        JSON.parse(JSON.stringify({ evento: e })));
    }));
  }

  // ----- TickTick -----
  if (ticktick) {
    server.registerTool('listar_tarefas', {
      title: 'Listar tarefas',
      description: 'Lista tarefas abertas do TickTick por filtro.',
      inputSchema: {
        filtro: z.enum(['atrasadas', 'hoje', 'semana', 'sem_data', 'todas']).default('hoje'),
        lista: z.string().optional().describe('Filtrar pelo nome da lista'),
      },
      annotations: { readOnlyHint: true },
    }, seguro(async ({ filtro = 'hoje', lista }) => {
      let tarefas = await ticktick.todasTarefas();
      if (lista) {
        const norm = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
        tarefas = tarefas.filter((t) => t.lista && norm(t.lista) === norm(lista));
      }
      const dia = hojeDia();
      const sel = filtrarTarefas(tarefas, filtro, dia);
      return texto(sel.length ? sel.map((t) => linhaTarefa(t, dia)).join('\n') : 'Nenhuma tarefa nesse filtro.',
        JSON.parse(JSON.stringify({ tarefas: sel })));
    }));

    server.registerTool('criar_tarefa', {
      title: 'Criar tarefa',
      description: 'Cria uma tarefa no TickTick.',
      inputSchema: {
        titulo: z.string().min(1),
        data: DATA.optional(),
        hora: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM').optional(),
        prioridade: z.enum(['alta', 'media', 'baixa']).optional(),
        lista: z.string().optional().describe('Nome da lista (padrão: Entrada)'),
        tags: z.array(z.string()).optional(),
        descricao: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    }, seguro(async (args) => {
      const t = await ticktick.criar(args);
      return texto(`Tarefa criada: ${t.titulo} \`${t.listaId}/${t.id}\``, JSON.parse(JSON.stringify({ tarefa: t })));
    }));

    server.registerTool('concluir_tarefa', {
      title: 'Concluir tarefa',
      description: 'Marca uma tarefa do TickTick como concluída. Os ids aparecem em listar_tarefas (formato lista_id/tarefa_id).',
      inputSchema: { tarefa_id: z.string(), lista_id: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    }, seguro(async ({ tarefa_id, lista_id }) => {
      await ticktick.concluir(lista_id, tarefa_id);
      return texto('Tarefa concluída.');
    }));

    server.registerTool('listar_listas', {
      title: 'Listar listas',
      description: 'Lista as listas (projetos) do TickTick.',
      annotations: { readOnlyHint: true },
    }, seguro(async () => {
      const listas = (await ticktick.listas()).filter((l) => !l.closed);
      return texto(listas.map((l) => `- ${l.name} \`${l.id}\``).join('\n') || 'Nenhuma lista.',
        { listas: listas.map((l) => ({ id: l.id, nome: l.name })) });
    }));
  }

  // ----- Organizze (somente leitura) -----
  if (organizze) {
    server.registerTool('contas_a_pagar', {
      title: 'Contas a pagar',
      description: 'Contas não pagas e faturas de cartão em aberto que vencem nos próximos dias (inclui atrasadas dos últimos 30 dias). Somente leitura.',
      inputSchema: { dias: z.number().int().min(0).max(120).default(7) },
      annotations: { readOnlyHint: true },
    }, seguro(async ({ dias = 7 }) => {
      const dia = hojeDia();
      const contas = await organizze.contasAPagar(dias, dia);
      const total = contas.reduce((s, c) => s + c.valor, 0);
      const corpo = contas.length
        ? `${contas.map((c) => linhaConta(c, dia)).join('\n')}\n\nTotal: ${brl(total)}`
        : 'Nenhuma conta a pagar no período.';
      return texto(corpo, { contas, total });
    }));

    server.registerTool('resumo_financeiro', {
      title: 'Resumo financeiro',
      description: 'Receitas, despesas, resultado e maiores categorias de despesa de um mês. Somente leitura.',
      inputSchema: { mes: z.string().regex(/^\d{4}-\d{2}$/, 'Use AAAA-MM').optional() },
      annotations: { readOnlyHint: true },
    }, seguro(async ({ mes }) => {
      const r = await organizze.resumoDoMes(mes ?? hojeDia().slice(0, 7));
      const corpo = [
        `# Resumo de ${r.mes}`,
        `- Receitas: ${brl(r.receitas)}`,
        `- Despesas: ${brl(r.despesas)}`,
        `- Resultado: ${brl(r.resultado)}`,
        '',
        '## Maiores categorias de despesa',
        ...r.topCategorias.map((c) => `- ${c.nome}: ${brl(c.valor)}`),
      ].join('\n');
      return texto(corpo, r);
    }));
  }

  // ----- prompts -----
  server.registerPrompt('revisao_semanal', {
    title: 'Revisão semanal (GTD)',
    description: 'Roteiro de revisão semanal usando suas ferramentas pessoais.',
  }, () => ({
    messages: [{
      role: 'user',
      content: { type: 'text', text: [
        'Conduza minha revisão semanal (GTD), uma etapa por vez, esperando minha resposta quando precisar de decisão. Use as ferramentas do servidor mcp-pessoal disponíveis:',
        '1. Esvaziar a entrada: liste as tarefas da lista Entrada (listar_tarefas com filtro "todas" e lista "Entrada") e me ajude a classificar cada item.',
        '2. Próximas ações: revise tarefas atrasadas e da semana (listar_tarefas "atrasadas" e "semana"); sugira reagendar, delegar ou apagar.',
        '3. Aguardando: procure tarefas/tags de "aguardando" e me diga o que precisa de cobrança.',
        '4. Projetos: veja listar_listas e confirme que cada projeto ativo tem uma próxima ação clara.',
        '5. Algum dia/talvez: liste tarefas sem data (filtro "sem_data") e sugira o que promover ou descartar.',
        '6. Calendário passado: listar_eventos da semana que passou, para ver pendências geradas por reuniões.',
        '7. Calendário futuro: listar_eventos das próximas 2 semanas; aponte conflitos e preparativos necessários.',
        '8. Finanças da semana: contas_a_pagar (14 dias) e resumo_financeiro do mês atual.',
        'Termine com um resumo curto: o que ficou decidido e as 3 prioridades da próxima semana.',
      ].join('\n') },
    }],
  }));

  server.registerPrompt('planejar_dia', {
    title: 'Planejar o dia',
    description: 'Monta um plano para o dia cruzando agenda, tarefas e contas.',
  }, () => ({
    messages: [{
      role: 'user',
      content: { type: 'text', text: [
        'Planeje meu dia. Chame agenda_do_dia e, com base no resultado, monte um plano em blocos de horário:',
        '- respeite os compromissos fixos da agenda;',
        '- encaixe primeiro as tarefas atrasadas e de prioridade alta nos intervalos livres;',
        '- avise se alguma conta vence hoje ou nos próximos dias;',
        '- seja realista: no máximo 3 a 5 tarefas, deixando folga.',
        'Se eu aprovar, crie as tarefas ou eventos necessários.',
      ].join('\n') },
    }],
  }));

  return server;
}
