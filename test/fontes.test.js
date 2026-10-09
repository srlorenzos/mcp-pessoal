import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { hojeISO, somarDias, inicioDoDia, horaLocal, brl, dataPorExtenso } from '../src/fontes/datas.js';
import { criarGoogle } from '../src/fontes/google.js';
import { criarTickTick, normalizarTarefa } from '../src/fontes/ticktick.js';
import { criarOrganizze } from '../src/fontes/organizze.js';

const fetchOriginal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchOriginal; });

const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'Content-Type': 'application/json' } });

function mockFetch(rotas, chamadas = []) {
  globalThis.fetch = async (url, opcoes = {}) => {
    chamadas.push({ url: String(url), opcoes });
    for (const [trecho, resposta] of Object.entries(rotas)) {
      if (String(url).includes(trecho)) return typeof resposta === 'function' ? resposta(String(url), opcoes) : json(resposta);
    }
    return json({ erro: 'sem rota' }, 404);
  };
  return chamadas;
}

test('datas: fuso de São Paulo', () => {
  assert.equal(hojeISO(new Date('2026-10-09T02:30:00Z')), '2026-10-08');
  assert.equal(hojeISO(new Date('2026-10-09T03:00:00Z')), '2026-10-09');
  assert.equal(somarDias('2026-10-31', 1), '2026-11-01');
  assert.equal(inicioDoDia('2026-10-09').toISOString(), '2026-10-09T03:00:00.000Z');
  assert.equal(horaLocal(new Date('2026-10-09T17:30:00Z')), '14:30');
  assert.equal(brl(123456), 'R$ 1.234,56');
  assert.match(dataPorExtenso('2026-10-09'), /sexta-feira, 9 de outubro de 2026/);
});

test('google: refresh do token é cacheado e eventos cancelados são ignorados', async () => {
  let trocas = 0;
  const chamadas = mockFetch({
    'oauth2.googleapis.com/token': () => { trocas++; return json({ access_token: 'abc', expires_in: 3600 }); },
    '/calendars/primary/events': {
      items: [
        { id: '1', summary: 'Reunião', start: { dateTime: '2026-10-09T14:00:00-03:00' }, end: { dateTime: '2026-10-09T15:00:00-03:00' }, location: 'Sala' },
        { id: '2', summary: 'Cancelado', status: 'cancelled', start: { dateTime: '2026-10-09T10:00:00-03:00' }, end: { dateTime: '2026-10-09T11:00:00-03:00' } },
        { id: '3', summary: 'Feriado', start: { date: '2026-10-09' }, end: { date: '2026-10-10' } },
      ],
    },
  });
  const g = criarGoogle({ clientId: 'id', clientSecret: 'seg', refreshToken: 'ref' });
  const a = new Date('2026-10-09T03:00:00Z');
  const b = new Date('2026-10-10T03:00:00Z');
  const eventos = await g.eventos(a, b);
  await g.eventos(a, b);
  assert.equal(trocas, 1);
  assert.equal(eventos.length, 2);
  assert.equal(eventos[0].titulo, 'Feriado'); // dia inteiro começa 00:00
  assert.equal(eventos[0].diaInteiro, true);
  assert.equal(eventos[1].local, 'Sala');
  const evento = chamadas.find((c) => c.url.includes('/events'));
  assert.equal(evento.opcoes.headers.Authorization, 'Bearer abc');
  assert.match(evento.url, /singleEvents=true/);
  assert.match(String(chamadas[0].opcoes.body), /grant_type=refresh_token/);
});

test('ticktick: normaliza tarefa (offset +0000 e prioridade)', () => {
  const t = normalizarTarefa({ id: 'a', projectId: 'p', title: 'Pagar', dueDate: '2026-10-09T03:00:00.000+0000', isAllDay: true, priority: 5, tags: ['x'] }, 'Casa');
  assert.equal(t.prazo.toISOString(), '2026-10-09T03:00:00.000Z');
  assert.equal(t.prioridade, 'alta');
  assert.equal(t.lista, 'Casa');
  assert.equal(normalizarTarefa({ id: 'b', title: 'x', priority: 0 }).prioridade, null);
  assert.equal(normalizarTarefa({ id: 'b', title: 'x', priority: 1 }).prioridade, 'baixa');
  assert.equal(normalizarTarefa({ id: 'b', title: 'x', priority: 3 }).prioridade, 'média');
});

test('ticktick: todasTarefas tolera falha da inbox e ignora listas fechadas', async () => {
  mockFetch({
    '/project/inbox/data': () => json({}, 500),
    '/project/p1/data': { tasks: [{ id: 't1', projectId: 'p1', title: 'Um' }] },
    '/project': [{ id: 'p1', name: 'Casa' }, { id: 'p2', name: 'Velha', closed: true }],
  });
  const tt = criarTickTick({ token: 'tk' });
  const tarefas = await tt.todasTarefas();
  assert.equal(tarefas.length, 1);
  assert.equal(tarefas[0].lista, 'Casa');
});

test('ticktick: criar resolve lista sem acento/caixa e monta dueDate', async () => {
  const chamadas = mockFetch({
    '/task': { id: 'novo', projectId: 'p1', title: 'Ligar', priority: 3 },
    '/project': [{ id: 'p1', name: 'Saúde' }],
  });
  const tt = criarTickTick({ token: 'tk' });
  await tt.criar({ titulo: 'Ligar', data: '2026-10-10', hora: '09:30', prioridade: 'media', lista: 'saude' });
  const post = chamadas.find((c) => c.opcoes.method === 'POST');
  const corpo = JSON.parse(post.opcoes.body);
  assert.equal(corpo.projectId, 'p1');
  assert.equal(corpo.dueDate, '2026-10-10T09:30:00-0300');
  assert.equal(corpo.isAllDay, false);
  assert.equal(corpo.priority, 3);
  assert.equal(corpo.timeZone, 'America/Sao_Paulo');
  await assert.rejects(tt.criar({ titulo: 'x', lista: 'inexistente' }), /não encontrada/);
});

const ORGANIZZE_ROTAS = {
  '/transactions': [
    { id: 1, description: 'Aluguel', date: '2026-10-10', paid: false, amount_cents: -150000 },
    { id: 2, description: 'Já paga', date: '2026-10-10', paid: true, amount_cents: -5000 },
    { id: 3, description: 'Compra no cartão', date: '2026-10-10', paid: false, amount_cents: -9000, credit_card_id: 7 },
    { id: 4, description: 'Transferência', date: '2026-10-10', paid: false, amount_cents: -20000, oposite_transaction_id: 99 },
    { id: 5, description: 'Salário', date: '2026-10-10', paid: false, amount_cents: 500000 },
  ],
  '/credit_cards/7/invoices': [
    { id: 'f1', date: '2026-10-15', amount_cents: -80000, payment_amount_cents: -30000 },
    { id: 'f2', date: '2026-10-12', amount_cents: -50000, payment_amount_cents: -50000 },
  ],
  '/credit_cards': [{ id: 7, name: 'Nubank' }, { id: 8, name: 'Velho', archived: true }],
};

test('organizze: contasAPagar exclui cartão/transferência e inclui fatura aberta', async () => {
  const chamadas = mockFetch(ORGANIZZE_ROTAS);
  const o = criarOrganizze({ email: 'e@x.com', token: 't' });
  const contas = await o.contasAPagar(7, '2026-10-09');
  assert.deepEqual(contas.map((c) => [c.tipo, c.descricao, c.valor]), [
    ['conta', 'Aluguel', 150000],
    ['fatura', 'Fatura Nubank', 50000],
  ]);
  assert.equal(chamadas[0].opcoes.headers.Authorization, `Basic ${btoa('e@x.com:t')}`);
  assert.equal(chamadas[0].opcoes.headers['User-Agent'], 'mcp-pessoal (e@x.com)');
  assert.ok(!chamadas.some((c) => c.url.includes('/credit_cards/8/')), 'cartão arquivado ignorado');
});

test('organizze: resumoDoMes ignora transferências e ranqueia categorias', async () => {
  mockFetch({
    '/transactions': [
      { amount_cents: 500000, category_id: 1 },
      { amount_cents: -30000, category_id: 2 },
      { amount_cents: -10000, category_id: 3 },
      { amount_cents: -20000, category_id: 2 },
      { amount_cents: -99999, category_id: 2, oposite_transaction_id: 5 },
    ],
    '/categories': [{ id: 1, name: 'Salário' }, { id: 2, name: 'Mercado' }, { id: 3, name: 'Lazer' }],
  });
  const o = criarOrganizze({ email: 'e@x.com', token: 't' });
  const r = await o.resumoDoMes('2026-02');
  assert.equal(r.receitas, 500000);
  assert.equal(r.despesas, 60000);
  assert.equal(r.resultado, 440000);
  assert.deepEqual(r.topCategorias[0], { nome: 'Mercado', valor: 50000 });
});
