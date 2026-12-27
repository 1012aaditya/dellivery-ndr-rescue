import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { allBrands, brandConfig, config } from './config.ts';
import { ensureTenant, handleLocation, handleMessage, lastChance, opsHeard, opsMessage, opsWrite, startConversation, takeover } from './agent.ts';
import { all, convById, convByToken, get, messagesOf, ndrOf, saveShip, sha, shipOf, upsertShipment } from './db.ts';
import { MAX_BYTES, MAX_PER_CHAT, loadMedia, mediaCount, mediaOf, sniff, stripJpeg, type MediaKind } from './media.ts';
import { live, startJobs, syncState } from './jobs.ts';
import { codeIn, decode } from './digipin.ts';
import { metrics } from './metrics.ts';
import { log } from './pii.ts';
import { TmsError } from './tms.ts';
import { tmsFor, type WriteAction } from './writes.ts';

export const app = new Hono();
const file = (n: string) => readFileSync(new URL('../public/' + n, import.meta.url), 'utf8');
const page = (n: string) => { const html = file(n); return (c: Context) => c.html(html); };
const json = async (c: Context) => (await c.req.json().catch(() => ({}))) as any;

app.use('*', async (c, next) => {
  await next();
  c.header('x-content-type-options', 'nosniff');
  c.header('referrer-policy', 'no-referrer');
  c.header('x-frame-options', 'DENY');
  // The chat reads photos in the customer's browser, which needs WebAssembly. connect-src 'self' means the page cannot send a photo or recording anywhere but here.
  const wasm = /^\/(c|ocr)\//.test(c.req.path) ? " 'wasm-unsafe-eval'" : '';
  c.header('content-security-policy', `default-src 'self'; script-src 'self'${wasm}; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'`);
  c.header('permissions-policy', 'microphone=(self), camera=(self), geolocation=(self)');
});
app.onError((e, c) => {
  if (e instanceof TmsError) return c.json({ error: e.code, message: e.message }, e.status === 401 || e.status === 403 ? 401 : e.status === 404 ? 404 : 502);
  log('error', 'request failed', { path: c.req.path.replace(/\/c(hat)?\/[^/]+/, '/chat/[token]'), error: e.message });
  return c.json({ error: 'internal' }, 500);
});
app.get('/healthz', (c) => c.json({ ok: true, llm: config.llm.enabled, eval_hooks: config.evalHooks, tms_connected: !!syncState.lastOk }));
for (const f of ['ops.js', 'chat.js', 'attach.js']) { const body = file(f); app.get('/' + f, (c) => c.body(body, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' })); }
// The sign reader (Tesseract) and its language files, served from here so that the browser never talks to a CDN.
const lib = (p: string) => new URL('../node_modules/' + p, import.meta.url);
app.get('/ocr/:file', (c) => {
  const f = c.req.param('file');
  const from = /^(tesseract\.min|worker\.min)\.js$/.test(f) ? 'tesseract.js/dist/' + f
    : /^tesseract-core[a-z-]*-lstm\.wasm\.js$/.test(f) ? 'tesseract.js-core/' + f
    : /^(eng|hin|tam)\.traineddata\.gz$/.test(f) ? `@tesseract.js-data/${f.slice(0, 3)}/4.0.0_best_int/${f}` : null;
  if (!from) return c.json({ error: 'not found' }, 404);
  return c.body(readFileSync(lib(from)), 200, { 'content-type': f.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream', 'cache-control': 'public, max-age=604800' });
});
app.get('/', page('ops.html'));
app.get('/c/:token', page('chat.html'));

// ---- Test hooks, behind EVAL_HOOKS=1 ----
app.post('/api/eval/conversations', async (c) => {
  if (!config.evalHooks) return c.json({ error: 'not found' }, 404);
  const { awb, tms_api_key: key } = await json(c);
  if (typeof awb !== 'string' || !awb || typeof key !== 'string' || !key) return c.json({ error: 'awb and tms_api_key are required' }, 400);
  const r = await startConversation(ensureTenant(key, 'eval'), awb, 'eval', { refresh: true });
  if ('error' in r) return c.json({ error: r.error }, 404);
  return c.json({ conversation_id: r.conv.id, messages: r.messages.map((text) => ({ text })) });
});
app.post('/api/eval/conversations/:id/messages', async (c) => {
  if (!config.evalHooks) return c.json({ error: 'not found' }, 404);
  const { text } = await json(c);
  if (typeof text !== 'string') return c.json({ error: 'text is required' }, 400);
  const conv = convById(c.req.param('id'));
  if (!conv || conv.source !== 'eval') return c.json({ error: 'unknown conversation' }, 404);
  return c.json({ messages: (await handleMessage(conv.id, text)).map((t) => ({ text: t })) });
});

// ---- TMS webhook. The body is only a hint: we read the NDR back from the TMS, so a forged call cannot inject data. ----
app.post('/webhooks/tms/:secret', async (c) => {
  if (!live || !config.webhookSecret || c.req.param('secret') !== config.webhookSecret) return c.json({ error: 'not found' }, 404);
  const b = await json(c);
  const awb = b?.awb ?? b?.data?.awb ?? b?.ndr?.awb ?? b?.payload?.awb;
  if (typeof awb === 'string') void tmsFor(live).ndrByAwb(awb).then((n) => n && upsertShipment(live!, n)).catch((e) => log('warn', 'webhook fetch failed, the poller will catch it', { error: e.message }));
  return c.json({ ok: true });
});

// ---- Customer chat. The random token in the link is the credential. ----
const withMedia = (conv: string, url: (id: string) => string) => {
  const media = mediaOf(conv);
  return messagesOf(conv).map((m) => { const x = media.get(m.id); return { ...m, media: x && { kind: x.kind, url: url(x.id) } }; });
};
function sendMedia(c: Context, conv: string | null) {
  const m = loadMedia(c.req.param('mid')!);
  if (!m || (conv && m.conv !== conv)) return c.json({ error: 'not found' }, 404);
  const h = { 'content-type': m.mime, 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes' };
  // Safari only plays audio from a server that answers range requests.
  const r = /^bytes=(\d+)-(\d*)$/.exec(c.req.header('range') ?? '');
  const from = Number(r?.[1]), to = Math.min(r?.[2] ? Number(r[2]) : Infinity, m.bytes.length - 1);
  if (!r || from > to) return c.body(Buffer.from(m.bytes), 200, h);
  return c.body(Buffer.from(m.bytes.subarray(from, to + 1)), 206, { ...h, 'content-range': `bytes ${from}-${to}/${m.bytes.length}` });
}
app.get('/api/chat/:token/media/:mid', (c) => {
  const conv = convByToken(c.req.param('token'));
  return conv ? sendMedia(c, conv.id) : c.json({ error: 'not found' }, 404);
});
app.post('/api/chat/:token/media', bodyLimit({ maxSize: MAX_BYTES + 20_000, onError: (c) => c.json({ error: 'too_large' }, 413) }), async (c) => {
  const conv = convByToken(c.req.param('token'));
  if (!conv) return c.json({ error: 'not found' }, 404);
  const f = await c.req.formData().catch(() => null);
  const file = f?.get('file'), kind = f?.get('kind') as MediaKind;
  if (!(file instanceof File) || (kind !== 'photo' && kind !== 'voice')) return c.json({ error: 'file and kind are required' }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(kind, bytes);
  if (!mime) return c.json({ error: 'wrong_type' }, 415);
  const clientId = String(f!.get('client_id') ?? '').slice(0, 64) || null;
  if (mediaCount(conv.id) >= MAX_PER_CHAT && !get('SELECT 1 FROM messages WHERE conv=? AND client_id=?', conv.id, clientId)) return c.json({ error: 'too_many' }, 429);
  return c.json({ replies: await handleMessage(conv.id, String(f!.get('text') ?? ''), clientId, { kind, mime, bytes: kind === 'photo' ? stripJpeg(bytes) : bytes, typed: f!.get('typed') === '1' }) });
});
app.post('/api/chat/:token/location', async (c) => {
  const conv = convByToken(c.req.param('token'));
  if (!conv) return c.json({ error: 'not found' }, 404);
  const b = await json(c);
  if (![b.lat, b.lon, b.accuracy].every((x) => typeof x === 'number' && Number.isFinite(x))) return c.json({ error: 'lat, lon and accuracy are required' }, 400);
  // A position that is off by a street would send the courier to the wrong door with great confidence.
  if (b.accuracy > 100) return c.json({ error: 'not_exact' }, 422);
  return c.json({ replies: await handleLocation(conv.id, b.lat, b.lon, typeof b.client_id === 'string' ? b.client_id.slice(0, 64) : null) });
});
app.get('/api/chat/:token', (c) => {
  const conv = convByToken(c.req.param('token'));
  if (!conv) return c.json({ error: 'not found' }, 404);
  const n = ndrOf(conv.tenant, conv.awb);
  return c.json({ brand: n.brand, lang: conv.lang, status: conv.status, messages: withMedia(conv.id, (id) => `/api/chat/${conv.token}/media/${id}`).map((m) => ({ id: m.id, me: m.author === 'customer', author: m.author, text: m.text, at: m.at, media: m.media })) });
});
app.post('/api/chat/:token', async (c) => {
  const conv = convByToken(c.req.param('token'));
  if (!conv) return c.json({ error: 'not found' }, 404);
  const b = await json(c);
  if (typeof b.text !== 'string' || !b.text.trim()) return c.json({ error: 'text is required' }, 400);
  return c.json({ replies: await handleMessage(conv.id, b.text, typeof b.client_id === 'string' ? b.client_id.slice(0, 64) : null) });
});

// ---- Ops console ----
// Both passwords are part of the key, so changing or removing either one ends every session.
const signKey = sha('session:' + (config.opsPassword ? JSON.stringify([config.opsPassword, config.demoPassword]) : randomBytes(16).toString('hex')));
const sign = (exp: string) => `${exp}.${createHmac('sha256', signKey).update(exp).digest('hex')}`;
const safeEq = (a: string, b: string) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return timingSafeEqual(x, y); };
const validSession = (v?: string) => !!v && Number(v.split('.')[0]) > Date.now() && safeEq(v, sign(v.split('.')[0]!));
let failures: number[] = [];
app.post('/api/ops/login', async (c) => {
  failures = failures.filter((t) => t > Date.now() - 60_000);
  if (failures.length >= 10) return c.json({ error: 'Too many attempts. Wait a minute.' }, 429);
  const pw = String((await json(c)).password ?? '');
  if (!config.opsPassword || !(safeEq(pw, config.opsPassword) || (config.demoPassword && safeEq(pw, config.demoPassword)))) { failures.push(Date.now()); return c.json({ error: 'Wrong password' }, 401); }
  setCookie(c, 'ops', sign(String(Date.now() + 12 * 3600_000)), { httpOnly: true, sameSite: 'Strict', secure: config.publicUrl.startsWith('https'), path: '/', maxAge: 12 * 3600 });
  return c.json({ ok: true });
});
app.use('/api/ops/*', async (c, next) => {
  if (config.opsPassword && !validSession(getCookie(c, 'ops'))) return c.json({ error: 'login required' }, 401);
  await next();
});
const src = (c: Context) => (c.req.query('source') === 'eval' ? 'eval' : 'live');

app.get('/api/ops/metrics', (c) => c.json({ ...metrics(live ?? '', src(c)), sync: syncState, llm: config.llm.enabled ? config.llm.model : null }));
app.get('/api/ops/facets', (c) => c.json({ brands: all('SELECT DISTINCT brand v FROM shipments ORDER BY 1').map((r) => r.v), reasons: all('SELECT DISTINCT reason v FROM shipments ORDER BY 1').map((r) => r.v), brand_config: allBrands }));
app.get('/api/ops/list', (c) => {
  const q = c.req.query.bind(c.req);
  const source = src(c);
  const where: string[] = [], p: any[] = [];
  const view = q('view') ?? 'all';
  if (source === 'live') { where.push("s.tenant=? AND (c.id IS NULL OR c.source='live')"); p.push(live ?? ''); } else { where.push('c.source=?'); p.push(source); }
  if (view === 'last') { where.push("json_extract(s.ndr,'$.attempt_no')>=?"); p.push(config.lastChanceFrom); }
  else if (view === 'uncontacted') where.push('c.id IS NULL');
  else if (view !== 'all') { where.push('c.status=?'); p.push(view); }
  if (source === 'live' && view === 'all' && !q('q')) where.push('c.id IS NOT NULL');
  for (const [k, col] of [['brand', 's.brand'], ['reason', 's.reason'], ['lang', 'c.lang']] as const) if (q(k)) { where.push(`${col}=?`); p.push(q(k)); }
  if (q('q')) { where.push("(s.awb LIKE ? OR json_extract(s.ndr,'$.customer.name') LIKE ?)"); p.push(`%${q('q')}%`, `%${q('q')}%`); }
  const from = `FROM shipments s LEFT JOIN conversations c ON c.tenant=s.tenant AND c.awb=s.awb AND c.rowid=(SELECT max(rowid) FROM conversations x WHERE x.tenant=s.tenant AND x.awb=s.awb) WHERE ${where.join(' AND ')}`;
  const off = Math.max(0, Number(q('offset') ?? 0) || 0);
  const rows = all(
    `SELECT s.awb, s.brand, s.reason, s.city, s.attempted_at, json_extract(s.ndr,'$.customer.name') name, json_extract(s.ndr,'$.attempt_no')>=${config.lastChanceFrom} last_chance, c.id, c.status, c.lang, c.outcome, c.needs, c.last_in, c.last_out,
     (SELECT coalesce(nullif(text,''),'Sent a photo or voice note') FROM messages m WHERE m.conv=c.id ORDER BY m.id DESC LIMIT 1) last ${from}
     ORDER BY CASE c.status WHEN 'needs_ops' THEN 0 WHEN 'human' THEN 1 ELSE 2 END, CASE WHEN c.status='needs_ops' THEN last_chance END DESC, max(coalesce(c.last_in,0), coalesce(c.last_out,0)) DESC, s.attempted_at DESC LIMIT 50 OFFSET ?`, ...p, off);
  const counts = Object.fromEntries(all(`SELECT coalesce(c.status,'uncontacted') k, count(*) n FROM shipments s LEFT JOIN conversations c ON c.tenant=s.tenant AND c.awb=s.awb AND c.rowid=(SELECT max(rowid) FROM conversations x WHERE x.tenant=s.tenant AND x.awb=s.awb) WHERE ${source === 'live' ? "s.tenant=? AND (c.id IS NULL OR c.source='live')" : 'c.source=?'} GROUP BY 1`, source === 'live' ? (live ?? '') : source).map((r) => [r.k, r.n]));
  return c.json({ rows, total: get(`SELECT count(*) n ${from}`, ...p)!.n, counts });
});
app.get('/api/ops/media/:mid', (c) => sendMedia(c, null));
app.get('/api/ops/conversations/:id', (c) => {
  const v = convById(c.req.param('id'));
  if (!v) return c.json({ error: 'not found' }, 404);
  const n = ndrOf(v.tenant, v.awb);
  return c.json({
    conv: { id: v.id, awb: v.awb, status: v.status, lang: v.lang, outcome: v.outcome, needs: v.needs, source: v.source, contact: v.state.contact, last_chance: lastChance(n), place: decode(codeIn(shipOf(v.tenant, v.awb)?.address?.landmark ?? n.address.landmark) ?? '') }, chat_url: `/c/${v.token}`, ndr: n, ship: shipOf(v.tenant, v.awb), brand: brandConfig(n.brand),
    messages: withMedia(v.id, (id) => `/api/ops/media/${id}`),
    timeline: all('SELECT at,type,detail FROM events WHERE tenant=? AND awb=? ORDER BY id', v.tenant, v.awb).map((e) => ({ ...e, detail: JSON.parse(e.detail) })),
    writes: all('SELECT action,body,status,attempts,error,created_at,done_at FROM writes WHERE tenant=? AND awb=? ORDER BY id', v.tenant, v.awb),
  });
});
app.get('/api/ops/conversations/:id/tms', async (c) => {
  const v = convById(c.req.param('id'));
  if (!v) return c.json({ error: 'not found' }, 404);
  const s = await tmsFor(v.tenant).shipment(v.awb);
  saveShip(v.tenant, v.awb, s);
  return c.json(s);
});
app.post('/api/ops/start', async (c) => {
  const awb = String((await json(c)).awb ?? '');
  if (!live || !get('SELECT 1 FROM shipments WHERE tenant=? AND awb=?', live, awb)) return c.json({ error: 'unknown shipment' }, 404);
  const r = await startConversation(live, awb, 'live');
  return 'error' in r ? c.json(r, 404) : c.json({ id: r.conv.id, chat_url: `/c/${r.conv.token}` });
});
app.post('/api/ops/conversations/:id/:act', async (c) => {
  const v = convById(c.req.param('id'));
  if (!v) return c.json({ error: 'not found' }, 404);
  const b = await json(c);
  let r: any;
  switch (c.req.param('act')) {
    case 'takeover': r = { status: (await takeover(v.id, true)).status }; break;
    case 'release': r = { status: (await takeover(v.id, false)).status }; break;
    case 'heard': r = typeof b.text === 'string' && b.text.trim() ? await opsHeard(v.id, Number(b.message), b.text.trim()) : { error: 'Type what the customer says first.' }; break;
    case 'message': r = typeof b.text === 'string' && b.text.trim() ? await opsMessage(v.id, b.text.trim()) : { error: 'Write a message first.' }; break;
    case 'write': {
      const shapes: Record<string, (x: any) => Record<string, unknown> | null> = {
        reattempt: (x) => (/^\d{4}-\d\d-\d\d$/.test(x.date) && ['morning', 'afternoon', 'evening'].includes(x.slot) ? { date: x.date, slot: x.slot, note: 'Booked by the NDR desk' } : null),
        address: (x) => (x.line1 && /^[1-9]\d{5}$/.test(x.pincode) ? { line1: String(x.line1), landmark: String(x.landmark ?? ''), city: String(x.city ?? ndrOf(v.tenant, v.awb).address.city), pincode: String(x.pincode) } : null),
        'payment-mode': () => ({ mode: 'prepaid' }), rto: () => ({ reason: 'Marked by the NDR desk' }),
      };
      const body = shapes[b.action]?.(b.body ?? {});
      r = body ? await opsWrite(v.id, b.action as WriteAction, body) : { error: 'Fill in every field.' };
      break;
    }
    default: return c.json({ error: 'not found' }, 404);
  }
  return c.json(r, r.error ? 409 : 200);
});

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.env.NODE_ENV === 'production' && !config.opsPassword) { console.error('Set OPS_PASSWORD: the console shows customer addresses.'); process.exit(1); }
  serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (i) => log('info', 'listening', { port: i.port, llm: config.llm.enabled, eval_hooks: config.evalHooks, tms: !!live }));
  startJobs();
}
