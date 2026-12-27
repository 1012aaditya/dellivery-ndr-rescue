const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === 'class' ? (n.className = v) : k.startsWith('on') ? n.addEventListener(k.slice(2), v) : v === true ? n.setAttribute(k, '') : v !== false && v != null && n.setAttribute(k, v);
  n.append(...kids.flat().filter((k) => k != null && k !== false).map(String2Node));
  return n;
}
const String2Node = (k) => (k instanceof Node ? k : String(k));
const STATUS = { needs_ops: 'Needs the desk', human: 'With a person', active: 'Agent talking', resolved: 'Resolved', closed: 'Closed politely', opted_out: 'Opted out', uncontacted: 'Not contacted' };
const REASON = { CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready', FUTURE_DELIVERY_REQUESTED: 'Wants it later' };
const LANG = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
const OUT = { reattempt: 're-attempt booked', address_update: 'address updated', prepaid: 'switched to prepaid', rto: 'return to seller', opt_out: 'opted out' };
const EVENT = {
  ndr_received: 'NDR received', conversation_started: 'Agent sent the first message', customer_message: 'Customer replied', understood: 'Agent read the reply', proposal_sent: 'Agent read the details back', customer_confirmed: 'Customer confirmed',
  pincode_checked: 'Pincode checked', reattempt_scheduled: 'TMS: re-attempt booked', address_updated: 'TMS: address updated', prepaid_link_sent: 'TMS: payment link sent', rto_confirmed: 'TMS: return confirmed', opted_out_in_tms: 'TMS: opt-out recorded',
  location_shared: 'Customer shared a location', backup_contact: 'Customer gave a backup number', voice_note_typed: 'Desk typed the voice note', tms_retry: 'TMS call retried', tms_write_queued: 'TMS write waiting, will retry', tms_write_rejected: 'TMS refused the write', tms_write_skipped: 'Write skipped, TMS already had it', handed_to_ops: 'Handed to the desk', human_takeover: 'Person took over',
  returned_to_agent: 'Handed back to the agent', ops_message: 'Desk sent a message', ops_action: 'Desk action', reminder_sent: 'Reminder sent', opted_out: 'Customer opted out', closed_politely: 'Agent closed politely', contact_blocked: 'Not contacted', llm_used: 'Language model asked',
};
const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const when = (t) => (t ? fmt.format(new Date(t)) : '');
const outcome = (o) => (o ? o.split('+').map((x) => OUT[x] ?? x).join(', ') : '');
let open = null, offset = 0, lastConv = '', busy = false;

async function api(path, body) {
  const r = await fetch('/api/ops/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (r.status === 401 && path !== 'login') { showLogin(); throw new Error('login'); }
  return r.json();
}
function showLogin() { $('app').hidden = true; $('login').hidden = false; $('pw').focus(); }
$('lf').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await api('login', { password: $('pw').value });
  $('le').textContent = r.error ?? '';
  if (r.ok) { $('pw').value = ''; boot(); }
});

const opts = (sel, first, pairs) => { const v = sel.value; sel.replaceChildren(el('option', { value: '' }, first), ...pairs.map(([k, t]) => el('option', { value: k }, t))); sel.value = v; };

async function metrics() {
  const m = await api('metrics?source=' + $('source').value);
  const n = (v, d = 0) => (v == null ? '–' : v.toFixed(d));
  const t = m.median_resolve_min;
  const tile = (v, label, tip) => el('div', { title: tip }, el('strong', {}, v), el('span', {}, label));
  $('kpi').replaceChildren(
    tile(m.contacted, 'Contacted'), tile(m.contacted_within_30min_pct == null ? '–' : n(m.contacted_within_30min_pct) + '%', 'Contacted within 30 min', 'From the failed attempt to our first message'), tile(m.resolved, 'Resolved', 'A re-attempt or a return is recorded in the TMS'), tile(m.rescued, 'Rescued', 'We messaged the customer and the TMS now holds a re-attempt, booked by the agent or the desk. Whether it was then delivered is not visible in this TMS.'),
    tile(m.rescued_pct == null ? '–' : n(m.rescued_pct) + '%', 'Rescued of contacted'), tile(t == null ? '–' : t < 1 ? '<1 min' : t < 120 ? n(t) + ' min' : n(t / 60, 1) + ' h', 'Median time to resolve'),
    tile(m.cost_per_rescue_inr == null ? '–' : '₹' + n(m.cost_per_rescue_inr, 2), 'Cost per rescue', 'Language model plus what WhatsApp would charge for every message we sent (₹0.145 each)'), tile(m.needs_ops, 'Waiting for the desk'),
  );
  const s = m.sync;
  $('sync').textContent = [s.lastOk ? `${m.ndrs} NDRs, TMS synced ${when(s.lastOk)}` : 'TMS not synced yet', s.lastError ? 'last sync failed, retrying' : '', m.pending_writes ? `${m.pending_writes} writes waiting` : ''].filter(Boolean).join(' · ');
}

async function list() {
  const p = new URLSearchParams({ source: $('source').value, offset });
  for (const k of ['q', 'view', 'reason', 'brand', 'lang']) if ($(k).value) p.set(k, $(k).value);
  const r = await api('list?' + p);
  const v = $('view').value;
  opts($('view'), 'All conversations', [['last', 'Last chance (failed twice or more)'], ...Object.entries(STATUS).map(([k, t]) => [k, `${t} (${r.counts[k] ?? 0})`])]);
  $('view').value = v;
  $('range').textContent = r.total ? `${offset + 1} to ${offset + r.rows.length} of ${r.total}` : '';
  $('prev').disabled = !offset; $('next').disabled = offset + 50 >= r.total;
  const focused = document.activeElement?.dataset?.awb;
  $('rows').replaceChildren(...(r.rows.length ? r.rows.map((x) => {
    const b = el('button', { class: 'row' + (x.id && x.id === open ? ' on' : ''), 'data-awb': x.awb, onclick: () => pick(x) },
      el('div', { class: 'a' }, el('b', {}, x.name, x.last_chance ? el('span', { class: 'tag last' }, 'Last chance') : ''), el('time', {}, when(Math.max(x.last_in ?? 0, x.last_out ?? 0) || x.attempted_at))),
      el('div', { class: 'l' }, `${x.awb} · ${x.brand} · ${REASON[x.reason] ?? x.reason}`),
      el('div', { class: 'b' }, el('span', { class: 'l' }, x.needs || outcome(x.outcome) || x.last || x.city), el('span', { class: 'tag ' + (x.status ?? '') }, STATUS[x.status ?? 'uncontacted'])));
    return b;
  }) : [el('div', { class: 'empty' }, $('source').value === 'eval' ? 'No test-hook conversations yet.' : 'Nothing here. Choose "Not contacted" to see NDRs the agent has not messaged.')]));
  if (focused) $('rows').querySelector(`[data-awb="${CSS.escape(focused)}"]`)?.focus();
}
async function pick(x) {
  lastConv = '';
  if (x.id) { open = x.id; await conv(); return list(); }
  open = null;
  $('right').replaceChildren();
  const start = el('button', { class: 'p', onclick: async () => { start.disabled = true; const r = await api('start', { awb: x.awb }); if (r.id) { open = r.id; await conv(); refresh(); } else $('mid').append(el('div', { class: 'empty' }, r.error)); } }, 'Start conversation');
  $('mid').replaceChildren(el('div', { class: 'empty' }, el('p', {}, `${x.name}, ${x.awb}. ${REASON[x.reason] ?? x.reason}. The agent has not messaged this customer.`), start));
}
const act = async (path, body) => { const r = await api(`conversations/${open}/${path}`, body ?? {}); lastConv = ''; await conv(); if ($('msg')) $('msg').textContent = r.error ?? ''; refresh(); return r; };

function detail(e) {
  const d = e.detail;
  if (e.type === 'understood') return Object.entries(d).map(([k, v]) => (v === true ? k : `${k}: ${v}`)).join(', ');
  return Object.entries(d).filter(([, v]) => v !== false && v !== '' && v != null).map(([k, v]) => (v === true ? k : `${k.replaceAll('_', ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)).join(', ');
}
function heardForm(m) {
  const i = el('input', { 'aria-label': 'What the voice note says', placeholder: 'Type what the customer says' });
  return el('form', { class: 'heard', onsubmit: async (e) => { e.preventDefault(); if (i.value.trim()) { const text = i.value.trim(); i.blur(); await act('heard', { message: m.id, text }); } } }, i, el('button', { class: 'p' }, 'Give to agent'));
}
function attachment(m) {
  if (m.media.kind === 'voice') return el('div', { class: 'med' }, el('b', {}, 'Voice note'), el('audio', { controls: true, preload: 'none', src: m.media.url }), m.text ? 'Says: ' : heardForm(m));
  return el('div', { class: 'med' }, el('a', { href: m.media.url, target: '_blank', rel: 'noopener' }, el('img', { src: m.media.url, alt: 'Photo from the customer' })), m.text ? 'Sign: ' : 'No sign text came with it.');
}
async function conv() {
  if (!open) return;
  const id = open;
  const d = await api('conversations/' + id);
  if (id !== open || d.error) return;
  const key = JSON.stringify([d.conv, d.messages.length, d.timeline.length, d.ship]);
  if (key === lastConv) return;
  // Do not redraw a form the person is filling in.
  if (lastConv && document.activeElement.closest('#right, .heard') && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
  lastConv = key;
  const c = d.conv, n = d.ndr, s = d.ship ?? {}, a = s.address ?? n.address;
  const draft = $('rt')?.value ?? '';
  const done = c.status === 'opted_out';
  const human = c.status === 'human';
  $('mid').replaceChildren(
    el('div', { id: 'chead' }, el('h2', {}, n.customer.name), c.last_chance && el('span', { class: 'tag last' }, 'Last chance'), el('span', { class: 'tag ' + c.status }, STATUS[c.status]), el('span', {}, LANG[c.lang]), el('a', { href: d.chat_url, target: '_blank', rel: 'noopener' }, 'Open customer chat'),
      !done && el('button', { class: 'sp' + (human ? '' : ' p'), onclick: () => act(human ? 'release' : 'takeover') }, human ? 'Hand back to agent' : 'Take over')),
    c.needs ? el('div', { id: 'why' }, 'Why it is here: ' + c.needs) : '',
    el('div', { id: 'log' }, d.messages.map((m) => el('div', { class: 'm ' + m.author }, m.media && attachment(m), m.text, el('small', {}, `${{ agent: 'Agent', ops: 'Desk', customer: 'Customer' }[m.author]}, ${when(m.at)}`)))),
    el('div', { id: 'msg', role: 'alert' }),
    human ? el('form', { id: 'reply', onsubmit: async (e) => { e.preventDefault(); const text = $('rt').value.trim(); if (!text) return; $('rt').value = ''; const r = await act('message', { text }); if (r.error) $('rt').value = text; } }, el('textarea', { id: 'rt', 'aria-label': 'Message to customer', placeholder: 'Write to the customer' }), el('button', { class: 'p' }, 'Send')) : '',
  );
  if ($('rt')) $('rt').value = draft;
  $('log').scrollTop = $('log').scrollHeight;

  const days = [0, 1, 2, 3].map((i) => new Date(Date.now() + i * 864e5)).filter((x) => new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(x) !== 'Sun');
  const iso = (x) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(x);
  const day = el('select', { 'aria-label': 'Day' }, days.map((x) => el('option', { value: iso(x) }, new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(x))));
  const slot = el('select', { 'aria-label': 'Slot' }, ['morning', 'afternoon', 'evening'].map((x) => el('option', { value: x }, x)));
  const f = Object.fromEntries([['line1', 'House number and street'], ['landmark', 'Landmark'], ['city', 'City'], ['pincode', 'Pincode']].map(([k, t]) => [k, el('input', { 'aria-label': t, placeholder: t, value: a[k] ?? '' })]));
  const write = (action, body) => act('write', { action, body });
  const tmsBox = el('div');
  $('right').replaceChildren(
    el('div', { class: 'sec' }, el('h3', {}, 'Shipment ' + n.awb), el('dl', {}, ...[
      ['Brand', n.brand], ['Items', n.items.map((i) => `${i.name} x${i.qty}`).join(', ')], ['Failed because', REASON[n.reason_code] ?? n.reason_code], ['Courier note', n.courier_remark], ['Attempt', `${n.attempt_no}, ${when(n.attempted_at)}`],
      ['Payment', `${s.payment_mode ?? n.payment_mode}, ₹${n.cod_amount}`], ['Address', [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(', ')], ['Exact place', c.place ? `${c.place.lat.toFixed(5)}, ${c.place.lon.toFixed(5)} (from the DIGIPIN)` : 'not shared'], ['Backup number', c.contact ?? 'none'], ['TMS status', s.status ?? 'NDR'], ['Next attempt', s.next_attempt ? `${s.next_attempt.date}, ${s.next_attempt.slot}` : 'none'], ['Outcome', outcome(c.outcome) || 'none yet'],
    ].flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))),
    done ? '' : el('div', { class: 'sec' }, el('h3', {}, 'Write to the TMS'),
      el('div', { class: 'act' }, day, slot, el('button', { onclick: () => write('reattempt', { date: day.value, slot: slot.value }) }, 'Book re-attempt')),
      el('div', { class: 'act' }, el('button', { onclick: () => write('payment-mode') }, 'Send payment link'), el('button', { class: 'd', onclick: (e) => { if (e.target.dataset.sure) return write('rto'); e.target.dataset.sure = 1; e.target.textContent = 'Click again to confirm return'; } }, 'Return to seller')),
      el('details', {}, el('summary', {}, 'Correct the address'), Object.values(f), el('button', { onclick: () => write('address', Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value.trim()]))) }, 'Save address'))),
    el('div', { class: 'sec' }, el('h3', {}, 'Timeline'), el('ol', {}, d.timeline.slice().reverse().map((e) => el('li', { class: (EVENT[e.type] ?? '').startsWith('TMS:') ? 'tms' : /retry|queued|rejected|handed/.test(e.type) ? 'bad' : '' }, EVENT[e.type] ?? e.type, el('small', {}, [when(e.at), detail(e)].filter(Boolean).join(' · ')))))),
    el('div', { class: 'sec' }, el('h3', {}, 'What the TMS holds'), el('button', { onclick: async (e) => { e.target.disabled = true; const t = await api(`conversations/${id}/tms`); e.target.disabled = false; tmsBox.replaceChildren(t.timeline ? el('ol', {}, t.timeline.map((x) => el('li', { class: 'tms' }, x.event, el('small', {}, `${when(x.at)} · ${x.detail}`)))) : `Could not read the TMS: ${t.message ?? t.error}`); } }, 'Read it from the TMS now'), tmsBox),
  );
}

async function refresh() { if (busy || $('app').hidden) return; busy = true; try { await Promise.all([list(), metrics(), conv()]); } catch { /* next tick */ } finally { busy = false; } }
for (const k of ['q', 'view', 'reason', 'brand', 'lang']) $(k).addEventListener('input', () => { offset = 0; refresh(); });
$('source').addEventListener('input', () => { offset = 0; open = null; lastConv = ''; $('mid').replaceChildren(el('div', { class: 'empty' }, 'Pick a shipment on the left to see its conversation.')); $('right').replaceChildren(); refresh(); });
$('prev').addEventListener('click', () => { offset = Math.max(0, offset - 50); refresh(); });
$('next').addEventListener('click', () => { offset += 50; refresh(); });
async function facets() { const f = await api('facets'); opts($('brand'), 'All brands', f.brands.map((b) => [b, b])); opts($('reason'), 'All reasons', f.reasons.map((r) => [r, REASON[r] ?? r])); }
async function boot() { try { await facets(); $('login').hidden = true; $('app').hidden = false; opts($('view'), 'All conversations', []); await refresh(); } catch { /* login shown */ } }
boot();
setInterval(refresh, 4000);
setInterval(() => $('app').hidden || facets().catch(() => {}), 60000);
