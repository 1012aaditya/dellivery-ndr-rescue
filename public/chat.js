const api = '/api/chat/' + location.pathname.split('/').pop();
const $ = (id) => document.getElementById(id);
const time = (ms) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(ms);
let shown = '';
let sending = false;
let lang = 'en';

function bubble(m) {
  const d = document.createElement('div');
  d.className = 'm' + (m.me ? ' me' : '');
  if (m.author === 'ops') { const w = document.createElement('span'); w.className = 'who'; w.textContent = 'Dellivery team'; d.append(w, '\n'); }
  if (m.media) {
    const x = document.createElement(m.media.kind === 'photo' ? 'img' : 'audio');
    x.src = m.media.url;
    if (m.media.kind === 'photo') x.alt = 'Your photo'; else { x.controls = true; x.preload = 'metadata'; }
    d.append(x);
  }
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
  lang = c.lang;
  $('brand').textContent = 'About your ' + c.brand + ' order';
  const key = c.status + c.messages.length;
  if (key === shown) return;
  shown = key;
  $('log').replaceChildren(...c.messages.map(bubble), ...(c.status === 'opted_out' ? [note('You opted out. No more messages will be sent here.')] : []));
  for (const k of ['t', 's', 'cam', 'mic', 'loc']) $(k).disabled = c.status === 'opted_out';
  $('log').scrollTop = $('log').scrollHeight;
}

/** Sends one message. The same client id is sent again on a retry, so a lost response never delivers the message twice. */
async function send(bubbleOf, url, options, restore) {
  sending = true; $('s').disabled = true;
  const mine = bubble({ me: true, at: Date.now(), ...bubbleOf });
  $('log').append(mine);
  $('log').scrollTop = $('log').scrollHeight;
  $('typing').textContent = 'typing…';
  let ok = false;
  for (let i = 0; i < 3 && !ok; i++) {
    try {
      const r = await fetch(url, { method: 'POST', ...options });
      ok = r.ok;
      if (r.status === 429 || r.status === 413 || r.status === 415 || r.status === 422) break;
    } catch { /* retry */ }
    if (!ok) await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  $('typing').textContent = ok ? '' : 'Not sent. Check your connection and try again.';
  if (!ok) { mine.remove(); restore(); }
  sending = false; $('s').disabled = false;
  await load().catch(() => {});
}
$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('t').value.trim();
  if (!text || sending) return;
  $('t').value = '';
  await send({ text }, api, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, client_id: crypto.randomUUID() }) }, () => { $('t').value = text; });
  $('t').focus();
});
load().catch(() => {});
setInterval(() => { if (!sending) load().catch(() => {}); }, 3000);
