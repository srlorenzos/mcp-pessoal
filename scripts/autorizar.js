#!/usr/bin/env node
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { exec } from 'node:child_process';

try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {
  // sem .env
}

const PORTA = 8765;
const REDIRECT = `http://localhost:${PORTA}/callback`;
const env = process.env;

const provedores = {
  google: {
    nome: 'Google Calendar',
    id: env.GOOGLE_CLIENT_ID,
    segredo: env.GOOGLE_CLIENT_SECRET,
    faltando: 'GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET',
    url: (state) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/calendar.events',
      access_type: 'offline',
      prompt: 'consent',
      state,
    }),
    async trocar(code) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: REDIRECT, grant_type: 'authorization_code',
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.refresh_token) {
        throw new Error(`Google não devolveu refresh token: ${JSON.stringify(d)}`);
      }
      return `GOOGLE_REFRESH_TOKEN=${d.refresh_token}`;
    },
  },
  ticktick: {
    nome: 'TickTick',
    id: env.TICKTICK_CLIENT_ID,
    segredo: env.TICKTICK_CLIENT_SECRET,
    faltando: 'TICKTICK_CLIENT_ID e TICKTICK_CLIENT_SECRET',
    url: (state) => 'https://ticktick.com/oauth/authorize?' + new URLSearchParams({
      scope: 'tasks:read tasks:write',
      client_id: env.TICKTICK_CLIENT_ID,
      state,
      redirect_uri: REDIRECT,
      response_type: 'code',
    }).toString().replace(/\+/g, '%20'),
    async trocar(code) {
      const basico = Buffer.from(`${env.TICKTICK_CLIENT_ID}:${env.TICKTICK_CLIENT_SECRET}`).toString('base64');
      const res = await fetch('https://ticktick.com/oauth/token', {
        method: 'POST',
        headers: { Authorization: `Basic ${basico}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, grant_type: 'authorization_code', scope: 'tasks:read tasks:write', redirect_uri: REDIRECT,
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.access_token) throw new Error(`TickTick não devolveu token: ${JSON.stringify(d)}`);
      const dias = d.expires_in ? Math.round(d.expires_in / 86400) : '~180';
      return `TICKTICK_TOKEN=${d.access_token}\n# validade: ${dias} dias; depois rode o autorizar de novo`;
    },
  },
};

const alvo = process.argv[2];
const prov = provedores[alvo];
if (!prov) {
  console.error('Uso: npm run autorizar -- google|ticktick');
  process.exit(1);
}
if (!prov.id || !prov.segredo) {
  console.error(`Faltam ${prov.faltando} no .env. Crie o app de desenvolvedor, use ${REDIRECT} como URL de redirecionamento e preencha o .env.`);
  process.exit(1);
}

const state = randomBytes(16).toString('hex');
const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORTA}`);
  if (url.pathname !== '/callback') {
    res.writeHead(404).end();
    return;
  }
  const responder = (status, msg) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<p>${msg}</p>`);
  };
  if (url.searchParams.get('state') !== state) {
    responder(400, 'State inválido. Tente de novo.');
    return;
  }
  const code = url.searchParams.get('code');
  if (!code) {
    responder(400, `Autorização negada: ${url.searchParams.get('error') ?? 'sem código'}.`);
    console.error('Autorização negada.');
    servidor.close();
    process.exitCode = 1;
    return;
  }
  try {
    const linhas = await prov.trocar(code);
    responder(200, 'Pronto! Pode fechar esta aba e voltar ao terminal.');
    console.log(`\nColoque isto no seu .env:\n\n${linhas}\n`);
  } catch (erro) {
    responder(500, 'Falhou. Veja o terminal.');
    console.error(erro.message);
    process.exitCode = 1;
  }
  servidor.close();
});

servidor.listen(PORTA, '127.0.0.1', () => {
  const url = prov.url(state);
  console.log(`Autorizando ${prov.nome}. Abra este endereço no navegador:\n\n${url}\n`);
  const abrir = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(abrir, () => {}); // falha silenciosa
});
