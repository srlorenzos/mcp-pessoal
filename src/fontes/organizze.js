import { hojeISO, somarDias } from './datas.js';

const API = 'https://api.organizze.com.br/rest/v2';

export function criarOrganizze({ email, token }) {
  const auth = `Basic ${btoa(`${email}:${token}`)}`;

  async function chamar(caminho, params = {}) {
    const qs = new URLSearchParams(params).toString();
    const res = await fetch(`${API}${caminho}${qs ? `?${qs}` : ''}`, {
      headers: { Authorization: auth, 'User-Agent': `mcp-pessoal (${email})`, Accept: 'application/json' },
    });
    if (res.status === 401) throw new Error('Organizze recusou as credenciais (401). Confira ORGANIZZE_EMAIL e ORGANIZZE_TOKEN.');
    if (!res.ok) throw new Error(`Organizze respondeu HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }

  const api = {
    transacoes: (inicio, fim) => chamar('/transactions', { start_date: inicio, end_date: fim }),
    categorias: () => chamar('/categories'),
    contas: () => chamar('/accounts'),
    cartoes: () => chamar('/credit_cards'),
    faturas: (cartaoId, inicio, fim) =>
      chamar(`/credit_cards/${cartaoId}/invoices`, { start_date: inicio, end_date: fim }),

    // Somente leitura. Compras de cartão não são contas a pagar: o que vence é a fatura.
    // Inclui também atrasadas dos últimos 30 dias.
    async contasAPagar(dias = 7, hoje = hojeISO()) {
      const fim = somarDias(hoje, dias);
      const inicio = somarDias(hoje, -30);
      const itens = [];

      const transacoes = await api.transacoes(inicio, fim);
      for (const t of transacoes) {
        if (t.paid || !(t.amount_cents < 0) || t.credit_card_id || t.oposite_transaction_id) continue;
        itens.push({ tipo: 'conta', descricao: t.description, vencimento: t.date, valor: Math.abs(t.amount_cents), atrasada: t.date < hoje });
      }

      const cartoes = (await api.cartoes()).filter((c) => !c.archived);
      const porCartao = await Promise.all(cartoes.map(async (c) => ({ c, faturas: await api.faturas(c.id, inicio, fim) })));
      for (const { c, faturas } of porCartao) {
        for (const f of faturas) {
          const aberto = Math.abs(f.amount_cents) - Math.abs(f.payment_amount_cents || 0);
          if (aberto <= 0 || f.date < inicio || f.date > fim) continue;
          itens.push({ tipo: 'fatura', descricao: `Fatura ${c.name}`, vencimento: f.date, valor: aberto, atrasada: f.date < hoje });
        }
      }
      return itens.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    },

    async resumoDoMes(mes) {
      const [ano, m] = mes.split('-').map(Number);
      const ultimo = new Date(Date.UTC(ano, m, 0)).getUTCDate();
      const [transacoes, categorias] = await Promise.all([
        api.transacoes(`${mes}-01`, `${mes}-${String(ultimo).padStart(2, '0')}`),
        api.categorias(),
      ]);
      const nomes = new Map(categorias.map((c) => [c.id, c.name]));
      let receitas = 0;
      let despesas = 0;
      const porCategoria = new Map();
      for (const t of transacoes) {
        if (t.oposite_transaction_id) continue; // transferência
        if (t.amount_cents > 0) receitas += t.amount_cents;
        else if (t.amount_cents < 0) {
          const v = Math.abs(t.amount_cents);
          despesas += v;
          const nome = nomes.get(t.category_id) ?? 'Sem categoria';
          porCategoria.set(nome, (porCategoria.get(nome) ?? 0) + v);
        }
      }
      const topCategorias = [...porCategoria].map(([nome, valor]) => ({ nome, valor }))
        .sort((a, b) => b.valor - a.valor).slice(0, 5);
      return { mes, receitas, despesas, resultado: receitas - despesas, topCategorias };
    },
  };
  return api;
}
