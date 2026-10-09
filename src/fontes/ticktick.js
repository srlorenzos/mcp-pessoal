const API = 'https://api.ticktick.com/open/v1';
const PRIORIDADES = { 5: 'alta', 3: 'média', 1: 'baixa' };
const PRIORIDADE_NUM = { alta: 5, media: 3, 'média': 3, baixa: 1 };

const semAcento = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

export function normalizarData(s) {
  if (!s) return null;
  const d = new Date(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function normalizarTarefa(t, listaNome) {
  return {
    id: t.id,
    listaId: t.projectId,
    lista: listaNome ?? null,
    titulo: t.title,
    conteudo: t.content || t.desc || '',
    prazo: normalizarData(t.dueDate),
    diaInteiro: Boolean(t.isAllDay),
    prioridade: PRIORIDADES[t.priority] ?? null,
    tags: t.tags ?? [],
  };
}

export function criarTickTick({ token }) {
  async function chamar(caminho, opcoes = {}) {
    const res = await fetch(`${API}${caminho}`, {
      ...opcoes,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    if (res.status === 401) throw new Error('TickTick recusou o token (401). Ele dura ~180 dias: rode "npm run autorizar -- ticktick" de novo.');
    if (!res.ok) throw new Error(`TickTick respondeu HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const texto = await res.text();
    return texto ? JSON.parse(texto) : null;
  }

  const api = {
    listas: () => chamar('/project'),

    async tarefasDaLista(id) {
      const dados = await chamar(`/project/${id}/data`);
      return dados?.tasks ?? [];
    },

    async todasTarefas() {
      const listas = (await api.listas()).filter((l) => !l.closed);
      const alvos = [{ id: 'inbox', name: 'Entrada' }, ...listas.map((l) => ({ id: l.id, name: l.name }))];
      const resultados = await Promise.all(alvos.map(async (l) => {
        try {
          return (await api.tarefasDaLista(l.id)).map((t) => normalizarTarefa(t, l.name));
        } catch (erro) {
          if (l.id === 'inbox') return [];
          throw erro;
        }
      }));
      return resultados.flat().filter((t) => t.id);
    },

    async criar({ titulo, data, hora, prioridade, lista, tags, descricao }) {
      const corpo = { title: titulo, timeZone: 'America/Sao_Paulo' };
      if (descricao) corpo.content = descricao;
      if (tags?.length) corpo.tags = tags;
      corpo.priority = PRIORIDADE_NUM[prioridade] ?? 0;
      if (data) {
        corpo.isAllDay = !hora;
        corpo.dueDate = `${data}T${hora ?? '00:00'}:00-0300`;
      }
      if (lista) {
        const alvo = semAcento(lista);
        const achada = (await api.listas()).find((l) => semAcento(l.name) === alvo);
        if (!achada) throw new Error(`Lista "${lista}" não encontrada no TickTick.`);
        corpo.projectId = achada.id;
      }
      const t = await chamar('/task', { method: 'POST', body: JSON.stringify(corpo) });
      return normalizarTarefa(t, lista ?? null);
    },

    async concluir(listaId, tarefaId) {
      await chamar(`/project/${listaId}/task/${tarefaId}/complete`, { method: 'POST' });
    },
  };
  return api;
}
