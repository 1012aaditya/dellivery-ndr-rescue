const api = '/api/chat/' + location.pathname.split('/').pop();
const $ = (id) => document.getElementById(id);
const time = (ms) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(ms);
let shown = '';
let sending = false;

function bubble(m) {
  const d = document.createElement('div');
  d.className = 'm' + (m.me ? ' me' : '');
  if (m.author === 'ops') { const w = document.createElement('span'); w.className = 'who'; w.textContent = 'Dellivery team'; d.append(w, '\n'); }
  for (const part of m.text.split(/(https:\/\/\S+)/)) {
    if (part.startsWith('https://')) { const a = document.createElement('a'); a.href = part; a.textContent = part; a.rel = 'noopener noreferrer'; a.target = '_blank'; d.append(a); } else d.append(part);
  }
  const t = document.createElement('small'); t.textContent = time(m.at); d.append(t);
  return d;
}
function note(text) { const d = document.createElement('div'); d.className = 'note'; d.textContent = text; return d; }

async function load() {
  const r = await fetch(api);
  if (r.status === 404) { $('log').replaceChildren(note('This chat link is not valid.')); $('f').hidden = true; return; }
  const c = await r.json();
  $('brand').textContent = 'About your ' + c.brand + ' order';
  const key = c.status + c.messages.length;
  if (key === shown) return;
  shown = key;
  $('log').replaceChildren(...c.messages.map(bubble), ...(c.status === 'opted_out' ? [note('You opted out. No more messages will be sent here.')] : []));
  $('t').disabled = $('s').disabled = c.status === 'opted_out';
  $('log').scrollTop = $('log').scrollHeight;
}

$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('t').value.trim();
  if (!text || sending) return;
  sending = true; $('s').disabled = true;
  const mine = bubble({ me: true, text, at: Date.now() });
  $('log').append(mine);
  $('log').scrollTop = $('log').scrollHeight;
  $('t').value = '';
  $('typing').textContent = 'typing…';
  // The same id is sent again on a retry, so a lost response never delivers the message twice.
  const body = JSON.stringify({ text, client_id: crypto.randomUUID() });
  let ok = false;
  for (let i = 0; i < 3 && !ok; i++) {
    try { ok = (await fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).ok; } catch { /* retry */ }
    if (!ok) await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  $('typing').textContent = ok ? '' : 'Not sent. Check your connection and try again.';
  if (!ok) { mine.remove(); $('t').value = text; }
  sending = false; $('s').disabled = false;
  await load().catch(() => {});
  $('t').focus();
});
load().catch(() => {});
setInterval(() => { if (!sending) load().catch(() => {}); }, 3000);
