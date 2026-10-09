import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { criarServidor } from '../src/servidor.js';

async function conectar(fontes) {
  const server = criarServidor({ hoje: () => new Date('2026-10-09T15:00:00Z'), ...fontes });
  const client = new Client({ name: 'teste', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const nomes = async (client) => (await client.listTools()).tools.map((t) => t.name).sort();

const google = {
  eventos: async () => [{ id: '1', titulo: 'Dentista', inicio: new Date('2026-10-09T17:00:00Z'), fim: new Date('2026-10-09T18:00:00Z'), diaInteiro: false, local: null, link: null, calendario: 'primary' }],
  criarEvento: async () => { throw new Error('quota estourada'); },
};
const tarefa = (id, titulo, prazo) => ({ id, listaId: 'p1', lista: 'Casa', titulo, conteudo: '', prazo: prazo && new Date(prazo), diaInteiro: true, prioridade: 'alta', tags: [] });
const ticktick = {
  todasTarefas: async () => [
    tarefa('a', 'Atrasada', '2026-10-07T03:00:00Z'),
    tarefa('b', 'De hoje', '2026-10-09T03:00:00Z'),
    tarefa('c', 'Amanhã', '2026-10-10T03:00:00Z'),
  ],
};
const organizze = {
  contasAPagar: async () => [
    { tipo: 'conta', descricao: 'Aluguel', vencimento: '2026-10-10', valor: 150000, atrasada: false },
    { tipo: 'fatura', descricao: 'Fatura Nubank', vencimento: '2026-10-20', valor: 50000, atrasada: false },
  ],
};

test('sem fontes: só a ferramenta status', async () => {
  const client = await conectar({});
  assert.deepEqual(await nomes(client), ['status']);
  const r = await client.callTool({ name: 'status', arguments: {} });
  assert.match(r.content[0].text, /nenhuma fonte/);
});

test('ferramentas aparecem conforme as fontes configuradas', async () => {
  assert.deepEqual(await nomes(await conectar({ google })), ['agenda_do_dia', 'criar_evento', 'listar_eventos']);
  assert.deepEqual(await nomes(await conectar({ organizze })), ['agenda_do_dia', 'contas_a_pagar', 'resumo_financeiro']);
  const todas = await nomes(await conectar({ google, ticktick, organizze }));
  assert.equal(todas.length, 9);
  assert.ok(todas.includes('concluir_tarefa') && todas.includes('listar_listas'));
});

test('prompts registrados', async () => {
  const client = await conectar({ google });
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name).sort(), ['planejar_dia', 'revisao_semanal']);
  const p = await client.getPrompt({ name: 'revisao_semanal' });
  assert.match(p.messages[0].content.text, /contas_a_pagar/);
});

test('agenda_do_dia cruza agenda, tarefas e contas', async () => {
  const client = await conectar({ google, ticktick, organizze });
  const r = await client.callTool({ name: 'agenda_do_dia', arguments: {} });
  assert.ok(!r.isError);
  const t = r.content[0].text;
  assert.match(t, /sexta-feira, 9 de outubro/);
  assert.match(t, /14:00-15:00: Dentista/);
  assert.match(t, /Atrasada.*atrasada 2d/);
  assert.match(t, /De hoje/);
  assert.doesNotMatch(t, /Amanhã/);
  assert.match(t, /Aluguel: R\$ 1\.500,00/);
  assert.doesNotMatch(t, /Fatura Nubank/); // fora da janela de 3 dias
  assert.equal(r.structuredContent.eventos.length, 1);
});

test('agenda_do_dia segue funcionando quando uma fonte falha', async () => {
  const quebrado = { eventos: async () => { throw new Error('Google fora do ar'); } };
  const client = await conectar({ google: quebrado, ticktick });
  const r = await client.callTool({ name: 'agenda_do_dia', arguments: { data: '2026-10-09' } });
  assert.ok(!r.isError);
  assert.match(r.content[0].text, /Google fora do ar/);
  assert.match(r.content[0].text, /De hoje/);
});

test('erros das fontes viram resultado com isError', async () => {
  const client = await conectar({ google });
  const r = await client.callTool({
    name: 'criar_evento',
    arguments: { titulo: 'X', inicio: '2026-10-10T10:00:00', fim: '2026-10-10T11:00:00' },
  });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /quota estourada/);
});

test('listar_tarefas aplica filtros', async () => {
  const client = await conectar({ ticktick });
  const r = await client.callTool({ name: 'listar_tarefas', arguments: { filtro: 'semana' } });
  assert.match(r.content[0].text, /De hoje/);
  assert.match(r.content[0].text, /Amanhã/);
  assert.doesNotMatch(r.content[0].text, /Atrasada/);
});
