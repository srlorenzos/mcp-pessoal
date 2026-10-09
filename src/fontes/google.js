const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';

export function criarGoogle({ clientId, clientSecret, refreshToken }) {
  let acesso = null;
  let expira = 0;

  async function token() {
    if (acesso && Date.now() < expira - 60_000) return acesso;
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!res.ok) {
      throw new Error(`Google recusou o refresh token (HTTP ${res.status}). Se o app está em modo Teste, o token expira em 7 dias: rode "npm run autorizar -- google" de novo.`);
    }
    const dados = await res.json();
    acesso = dados.access_token;
    expira = Date.now() + (dados.expires_in ?? 3600) * 1000;
    return acesso;
  }

  async function chamar(url, opcoes = {}) {
    const res = await fetch(url, {
      ...opcoes,
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    });
    if (!res.ok) throw new Error(`Google Calendar respondeu HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }

  function normalizar(e, calendario) {
    const diaInteiro = Boolean(e.start?.date && !e.start?.dateTime);
    return {
      id: e.id,
      titulo: e.summary || '(sem título)',
      inicio: new Date(diaInteiro ? `${e.start.date}T00:00:00-03:00` : e.start.dateTime),
      fim: new Date(diaInteiro ? `${e.end.date}T00:00:00-03:00` : e.end.dateTime),
      diaInteiro,
      local: e.location || null,
      link: e.htmlLink || null,
      calendario,
    };
  }

  return {
    async eventos(inicio, fim, calendarios = ['primary']) {
      const lotes = await Promise.all(calendarios.map(async (cal) => {
        const params = new URLSearchParams({
          timeMin: inicio.toISOString(), timeMax: fim.toISOString(),
          singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
        });
        const dados = await chamar(`${API}/calendars/${encodeURIComponent(cal)}/events?${params}`);
        return (dados.items ?? []).filter((e) => e.status !== 'cancelled').map((e) => normalizar(e, cal));
      }));
      return lotes.flat().sort((a, b) => a.inicio - b.inicio);
    },

    async criarEvento({ titulo, inicio, fim, descricao, calendario = 'primary' }) {
      const corpo = {
        summary: titulo,
        description: descricao,
        start: { dateTime: inicio, timeZone: FUSO_API },
        end: { dateTime: fim, timeZone: FUSO_API },
      };
      const e = await chamar(`${API}/calendars/${encodeURIComponent(calendario)}/events`, {
        method: 'POST', body: JSON.stringify(corpo),
      });
      return normalizar(e, calendario);
    },
  };
}

const FUSO_API = 'America/Sao_Paulo';
