#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { criarServidor } from './servidor.js';
import { criarGoogle } from './fontes/google.js';
import { criarTickTick } from './fontes/ticktick.js';
import { criarOrganizze } from './fontes/organizze.js';

// O Claude inicia o processo de outra pasta: carrega o .env ao lado do projeto.
try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {
  // sem .env: segue com as variáveis do ambiente
}

const env = process.env;
const fontes = {};

if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN) {
  fontes.google = criarGoogle({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    refreshToken: env.GOOGLE_REFRESH_TOKEN,
  });
  if (env.GOOGLE_CALENDARIOS) {
    fontes.calendarios = env.GOOGLE_CALENDARIOS.split(',').map((s) => s.trim()).filter(Boolean);
  }
}
if (env.TICKTICK_TOKEN) fontes.ticktick = criarTickTick({ token: env.TICKTICK_TOKEN });
if (env.ORGANIZZE_EMAIL && env.ORGANIZZE_TOKEN) {
  fontes.organizze = criarOrganizze({ email: env.ORGANIZZE_EMAIL, token: env.ORGANIZZE_TOKEN });
}

const server = criarServidor(fontes);
await server.connect(new StdioServerTransport());
// stdout é do protocolo: logs só em stderr.
console.error('[mcp-pessoal] servidor pronto (fontes: %s)', Object.keys(fontes).filter((k) => k !== 'calendarios').join(', ') || 'nenhuma');
