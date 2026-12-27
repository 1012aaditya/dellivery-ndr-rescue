/**
 * Local stand-in for the TMS sandbox, for tests and offline work. Its behaviour was copied from calls made to
 * the real sandbox on 2026-12-27, including the parts the docs leave out:
 *  - idempotency keys are global to the API key and a replay ignores the new body and even the AWB
 *  - /address and /payment-mode leave the NDR open
 *  - after opt-out every other write answers 409
 * The chaos options add the faults the brief describes: random 500s, and writes that succeed but lose their reply.
 */
import { createServer, type IncomingMessage } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface Chaos { p500?: number; loseReply?: number; loseReplyFirst?: boolean; perMinute?: number }
const CITIES: Record<string, string> = { Delhi: '110016', Lucknow: '226010', Mumbai: '400021', Pune: '411021', Hyderabad: '500032', Bengaluru: '560038', Chennai: '600020', Coimbatore: '641012', Patna: '800012', Jaipur: '302001' };
const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
/** Tests move this clock together with the app's. */
export const simClock = { now: () => Date.now() };
const ist = (o = 0) => new Date(simClock.now() + 5.5 * 3600_000 + o * 86400_000).toISOString().slice(0, 10);

function seed(): any[] {
  const f = new URL('../data/ndr_events.jsonl', import.meta.url);
  if (existsSync(f)) {
    const rows = readFileSync(f, 'utf8').trim().split('\n').map((x) => JSON.parse(x));
    const newest = Math.max(...rows.map((r) => Date.parse(r.attempted_at)));
    for (const r of rows) r.attempted_at = new Date(Date.parse(r.attempted_at) + Date.now() - newest).toISOString();
    return rows;
  }
  const names = ['Asha', 'Ravi', 'Meena', 'Arjun', 'Divya', 'Karan'];
  const cities = Object.entries(CITIES);
  return Array.from({ length: 160 }, (_, i) => ({
    ndr_id: `NDRSIM${String(i).padStart(5, '0')}`, awb: `DLVSIM${100000 + i}`, brand: ['Plum', 'boAt', 'Snitch', 'Wakefit'][i % 4], reason_code: REASONS[i % 5], courier_remark: 'Simulated', attempt_no: 1 + (i % 2),
    attempted_at: new Date(Date.now() - i * 600_000).toISOString(), payment_mode: 'COD', cod_amount: 499, customer: { name: names[i % 6] + ' Test', phone: String(9000000000 + i), preferred_language: ['en', 'hi', 'ta', null][i % 4] },
    address: { line1: `${i + 1}, Test Nagar`, city: cities[i % 10]![0], pincode: cities[i % 10]![1] }, items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
  }));
}

export function createSim(chaos: Chaos = {}) {
  const ndrs = new Map<string, any>();
  const ships = new Map<string, any>();
  const idem = new Map<string, { status: number; body: any }>();
  const lost = new Set<string>();
  const hits: number[] = [];
  const stats = { requests: 0, writes: 0, r429: 0, r500: 0, lost: 0, replays: 0 };
  const add = (n: any) => {
    ndrs.set(n.awb, n);
    ships.set(n.awb, { awb: n.awb, brand: n.brand, status: 'NDR', payment_mode: 'COD', cod_amount: n.cod_amount, address: { ...n.address }, next_attempt: null, opted_out: false, timeline: [{ at: n.attempted_at, event: 'DELIVERY_FAILED', detail: n.reason_code }] });
  };
  seed().forEach(add);
  let seq = 0;
  const err = (status: number, code: string, message = code) => ({ status, body: { error: { code, message } } });
  const view = (s: any) => ({ awb: s.awb, status: s.status, next_attempt: s.next_attempt, address: s.address, payment_mode: s.payment_mode, payment_link: s.payment_link ?? null, opted_out: s.opted_out });
  const served = (p: string) => /^[1-9]\d{5}$/.test(p) && p !== '999999' && /^(110|226|302|400|411|500|560|600|641|800)/.test(p);

  function write(awb: string, action: string, b: any) {
    const s = ships.get(awb);
    if (!s) return err(404, 'NOT_FOUND');
    if (s.opted_out && action !== 'opt-out') return err(409, 'OPTED_OUT');
    const log = (event: string, detail = '') => s.timeline.push({ at: new Date().toISOString(), event, detail });
    if (action === 'reattempt') {
      if (!['morning', 'afternoon', 'evening'].includes(b.slot)) return err(422, 'BAD_SLOT');
      if (!(b.date >= ist(0) && b.date <= ist(3))) return err(422, 'BAD_DATE');
      if (new Date(b.date + 'T00:00:00Z').getUTCDay() === 0) return err(422, 'SUNDAY');
      s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: b.date, slot: b.slot }; ndrs.get(awb).status = 'closed';
      log('REATTEMPT_SCHEDULED', `${b.date} ${b.slot}: ${b.note ?? ''}`);
    } else if (action === 'address') {
      if (!b.line1) return err(422, 'BAD_ADDRESS');
      if (!/^[1-9]\d{5}$/.test(b.pincode ?? '')) return err(422, 'BAD_PINCODE');
      if (!served(b.pincode)) return err(422, 'NOT_SERVICEABLE');
      s.address = { line1: b.line1, landmark: b.landmark || null, city: b.city, pincode: b.pincode };
      log('ADDRESS_UPDATED', `${b.line1}, ${b.pincode}`);
    } else if (action === 'payment-mode') {
      s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.dellivery.example/${awb}`; log('PAYMENT_LINK_SENT', s.payment_link);
    } else if (action === 'rto') { s.status = 'RTO_CONFIRMED'; ndrs.get(awb).status = 'closed'; log('RTO_CONFIRMED', b.reason ?? '');
    } else if (action === 'opt-out') { s.opted_out = true; log('CUSTOMER_OPTED_OUT');
    } else return err(404, 'NOT_FOUND');
    stats.writes++;
    return { status: 200, body: view(s) };
  }

  const read = async (req: IncomingMessage) => { let d = ''; for await (const c of req) d += c; return d ? JSON.parse(d) : {}; };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    const send = (status: number, body: unknown, h: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(body)); };
    const body = req.method === 'POST' ? await read(req) : {};
    if (u.pathname === '/v1/sandbox/tenants') return send(201, { tenant_id: 'tsim', api_key: 'demo', ndr_events: ndrs.size });
    if (!req.headers.authorization) return send(401, { error: { code: 'UNAUTHORIZED', message: 'missing key' } });
    stats.requests++;
    const now = Date.now();
    while (hits.length && hits[0]! < now - 60_000) hits.shift();
    if (hits.length >= (chaos.perMinute ?? 30)) { stats.r429++; return send(429, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { 'retry-after': String(Math.ceil((hits[0]! + 60_000 - now) / 1000)) }); }
    hits.push(now);
    if (Math.random() < (chaos.p500 ?? 0)) { stats.r500++; return send(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } }); }
    let m;
    if (req.method === 'GET') {
      if ((m = /^\/v1\/pincodes\/(.+)$/.exec(u.pathname))) return send(200, { pincode: m[1], valid: /^[1-9]\d{5}$/.test(m[1]!), serviceable: served(m[1]!) });
      if ((m = /^\/v1\/shipments\/(.+)$/.exec(u.pathname))) return ships.has(m[1]!) ? send(200, ships.get(m[1]!)) : send(404, { error: { code: 'NOT_FOUND', message: 'No such shipment' } });
      if (u.pathname === '/v1/ndr') {
        const awb = u.searchParams.get('awb');
        const st = u.searchParams.get('status');
        const page = +(u.searchParams.get('page') ?? 1), per = Math.min(50, +(u.searchParams.get('per_page') ?? 50));
        const rows = [...ndrs.values()].filter((n) => (awb ? n.awb === awb : !st || (n.status ?? 'open') === st));
        return send(200, { data: rows.slice((page - 1) * per, page * per).map((n) => ({ ...n, status: n.status ?? 'open' })), page, per_page: per, total: rows.length, next_page: page * per < rows.length ? page + 1 : null });
      }
    } else {
      if (u.pathname === '/v1/webhooks') return send(201, { ok: true });
      if (u.pathname === '/v1/sandbox/ndr') {
        const i = ++seq;
        const n = { ndr_id: `NDRS${i}`, awb: `DLVS${String(i).padStart(6, '0')}`, brand: body.brand ?? 'Wakefit', reason_code: body.reason_code, courier_remark: 'Phone switched off, no answer at door', attempt_no: 2, attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 399, customer: { name: body.customer_name ?? 'Kavya Sharma', phone: '9000000000', preferred_language: body.language ?? null }, address: body.address ?? { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'SKU8413', name: 'Kurta', qty: 1 }] };
        add(n);
        return send(201, n);
      }
      if ((m = /^\/v1\/shipments\/([^/]+)\/([a-z-]+)$/.exec(u.pathname))) {
        const key = req.headers['idempotency-key'] as string | undefined;
        if (key && idem.has(key)) { stats.replays++; const r = idem.get(key)!; return send(r.status, r.body, { 'idempotent-replay': 'true' }); }
        const r = write(m[1]!, m[2]!, body);
        if (key && r.status < 300) idem.set(key, r);
        const lose = r.status < 300 && ((chaos.loseReplyFirst && !lost.has(key ?? '')) || Math.random() < (chaos.loseReply ?? 0));
        if (lose) { lost.add(key ?? ''); stats.lost++; return Math.random() < 0.5 ? req.socket.destroy() : send(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } }); }
        return send(r.status, r.body);
      }
    }
    send(404, { error: { code: 'NOT_FOUND', message: 'No such route' } });
  });
  return { server, ndrs, ships, stats, chaos, listen: (port = 0) => new Promise<number>((r) => server.listen(port, () => r((server.address() as any).port))) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const n = (k: string, d: number) => Number(process.env[k] ?? d);
  const sim = createSim({ p500: n('P500', 0.08), loseReply: n('LOSE_REPLY', 0.15), perMinute: n('PER_MINUTE', 30) });
  const port = await sim.listen(n('PORT', 4010));
  console.log(`TMS simulator on http://localhost:${port} (any key works)`);
}
