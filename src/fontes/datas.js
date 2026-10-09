export const FUSO = 'America/Sao_Paulo';
const OFFSET_MS = 3 * 3600 * 1000; // Brasil sem horário de verão: UTC-3 fixo

export function hojeISO(date = new Date()) {
  return new Date(date.getTime() - OFFSET_MS).toISOString().slice(0, 10);
}

export function somarDias(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function inicioDoDia(iso) {
  return new Date(`${iso}T00:00:00-03:00`);
}

export function horaLocal(date) {
  return new Date(date.getTime() - OFFSET_MS).toISOString().slice(11, 16);
}

export function dataPorExtenso(iso) {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${iso}T12:00:00Z`));
}

export function brl(cents) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
    .format(cents / 100).replace(/ /g, ' ');
}

export function diasEntre(deIso, ateIso) {
  return Math.round((new Date(`${ateIso}T12:00:00Z`) - new Date(`${deIso}T12:00:00Z`)) / 86400000);
}
