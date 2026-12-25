// On-device error log, so problems on a real iPhone can be reported without guesswork.
// Holds no names, phrases or progress: only app events and error messages.
export const VERSION = '0.6.1';
const KEY = 'kouventa.diag', MAX = 80;

function read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } }
export function log(kind, msg) {
  try {
    const a = read();
    a.push({ t: Date.now(), kind, msg: String(msg ?? '').slice(0, 300) });
    localStorage.setItem(KEY, JSON.stringify(a.slice(-MAX)));
  } catch {}
}
export const count = () => read().filter(e => e.kind === 'error' || e.kind === 'reject' || e.kind === 'mic').length;
export function clear() { try { localStorage.removeItem(KEY); } catch {} }

export function install() {
  addEventListener('error', e => log('error', `${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`));
  addEventListener('unhandledrejection', e => log('reject', e.reason?.message || e.reason));
  log('start', `v${VERSION} ${standalone() ? 'home-screen app' : 'browser'}`);
}

const standalone = () => navigator.standalone === true || matchMedia?.('(display-mode: standalone)').matches;

export async function report(extra = {}) {
  let persisted = 'unknown';
  try { persisted = String(await navigator.storage?.persisted?.()); } catch {}
  let quota = '';
  try { const q = await navigator.storage?.estimate?.(); if (q) quota = `${Math.round(q.usage / 1024)} KB used`; } catch {}
  const lines = [
    `Kouventa diagnostics, v${VERSION}`,
    `When: ${new Date().toISOString()}`,
    `Device: ${navigator.userAgent}`,
    `Mode: ${standalone() ? 'home-screen app' : 'browser'} · storage protected: ${persisted} · ${quota}`,
    ...Object.entries(extra).map(([k, v]) => `${k}: ${v}`),
    '', 'Events (oldest first):',
    ...read().map(e => `${new Date(e.t).toISOString().slice(5, 19)} ${e.kind}: ${e.msg}`)
  ];
  return lines.join('\n');
}
