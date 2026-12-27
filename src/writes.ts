import { all, event, get, id, run, saveShip, shipOf, type Shipment } from './db.ts';
import { clock } from './time.ts';
import { Tms, TmsError } from './tms.ts';
import { log } from './pii.ts';

export type WriteAction = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';
export type WriteResult = { state: 'done'; ship: Shipment } | { state: 'pending' } | { state: 'rejected'; code: string };

export const tenantKey = (tenant: string) => get('SELECT api_key FROM tenants WHERE id=?', tenant)!.api_key as string;
export const tmsFor = (tenant: string) => new Tms(tenantKey(tenant));

const same = (a?: string | null, b?: string | null) => (a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === (b ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Does the shipment already look the way this write would leave it? */
export function satisfied(action: WriteAction, body: any, s: Shipment | null): boolean {
  if (!s) return false;
  switch (action) {
    case 'reattempt': return s.status === 'REATTEMPT_SCHEDULED' && s.next_attempt?.date === body.date && s.next_attempt?.slot === body.slot;
    case 'address': return same(s.address?.line1, body.line1) && same(s.address?.landmark, body.landmark) && s.address?.pincode === body.pincode;
    case 'payment-mode': return /^PREPAID/.test(s.payment_mode ?? '');
    case 'rto': return s.status === 'RTO_CONFIRMED';
    case 'opt-out': return !!s.opted_out;
  }
}

const EVENT: Record<WriteAction, string> = {
  reattempt: 'reattempt_scheduled', address: 'address_updated', 'payment-mode': 'prepaid_link_sent', rto: 'rto_confirmed', 'opt-out': 'opted_out_in_tms',
};

/**
 * Records the intent first, then sends it. The idempotency key is stored with the row before the first
 * attempt, so every retry (this request, the outbox worker, or a restart after a crash) reuses it.
 *
 * The TMS scopes keys to the whole account and ignores the body on a replay, so a key is unique per
 * intent and is never derived from the AWB alone.
 */
export async function writeBack(tenant: string, awb: string, conv: string | null, action: WriteAction, body: Record<string, unknown>, newNote = false): Promise<WriteResult> {
  const seen = get('SELECT ship_at FROM shipments WHERE tenant=? AND awb=?', tenant, awb)?.ship_at ?? 0;
  if (clock.now() - seen > 5 * 60_000) {
    // The desk may have acted on this shipment since we last looked.
    try { saveShip(tenant, awb, await tmsFor(tenant).shipment(awb)); } catch { /* the write itself will tell */ }
  }
  // `newNote`: the same booking again, only to carry a backup number.
  if (!newNote && satisfied(action, body, shipOf(tenant, awb))) {
    event(tenant, awb, conv, 'tms_write_skipped', { action, why: 'TMS already has this' });
    return { state: 'done', ship: shipOf(tenant, awb)! };
  }
  const json = JSON.stringify(body);
  // An unfinished write for the same action: same body means resume it, a different body means the customer changed their mind.
  const open = get("SELECT * FROM writes WHERE tenant=? AND awb=? AND action=? AND status='pending' ORDER BY id DESC", tenant, awb, action);
  let row = open;
  if (open && open.body !== json) {
    const first = await attempt(open.id);
    if (first.state === 'pending') {
      // Still unknown whether the older write landed. Queue behind it so they apply in order.
      insert(tenant, awb, conv, action, json);
      return { state: 'pending' };
    }
    row = undefined;
  }
  return attempt(row ? row.id : insert(tenant, awb, conv, action, json));
}

function insert(tenant: string, awb: string, conv: string | null, action: string, json: string): number {
  const key = id(`ndr-${awb}-${action}-`, 12);
  const r = run("INSERT INTO writes(tenant,awb,conv,action,body,idem_key,status,created_at,next_at) VALUES(?,?,?,?,?,?,'pending',?,0)", tenant, awb, conv, action, json, key, clock.now());
  return Number(r.lastInsertRowid);
}

const inFlight = new Map<number, Promise<WriteResult>>();
export function attempt(writeId: number, background = false): Promise<WriteResult> {
  const cur = inFlight.get(writeId);
  if (cur) return cur;
  const p = send(writeId, background).finally(() => inFlight.delete(writeId));
  inFlight.set(writeId, p);
  return p;
}

async function send(writeId: number, background: boolean): Promise<WriteResult> {
  const w = get('SELECT * FROM writes WHERE id=?', writeId)!;
  const action = w.action as WriteAction;
  const body = JSON.parse(w.body);
  const tms = tmsFor(w.tenant);
  try {
    let { data, info } = await tms.write(w.awb, action, body, {
      idemKey: w.idem_key, background,
      onRetry: (n, why) => event(w.tenant, w.awb, w.conv, 'tms_retry', { action, attempt: n, why }),
    });
    if (data.awb !== w.awb || !satisfied(action, body, data)) {
      // Never trust a reply that does not describe this write. Ask the TMS what it really holds.
      data = await tms.shipment(w.awb);
      if (!satisfied(action, body, data)) throw new TmsError(502, 'NOT_APPLIED', 'TMS replied OK but the shipment did not change');
    }
    run("UPDATE writes SET status='done', attempts=attempts+?, response=?, done_at=?, error=NULL WHERE id=?", info.attempts, JSON.stringify(data), clock.now(), writeId);
    saveShip(w.tenant, w.awb, data);
    event(w.tenant, w.awb, w.conv, EVENT[action], { ...body, attempts: info.attempts, replay: info.replay });
    return { state: 'done', ship: data };
  } catch (e) {
    const err = e instanceof TmsError ? e : new TmsError(0, 'INTERNAL', String(e));
    if (err.permanent) {
      run("UPDATE writes SET status='rejected', attempts=attempts+1, error=?, done_at=? WHERE id=?", err.code, clock.now(), writeId);
      event(w.tenant, w.awb, w.conv, 'tms_write_rejected', { action, code: err.code, message: err.message });
      return { state: 'rejected', code: err.code };
    }
    run('UPDATE writes SET attempts=attempts+1, error=?, next_at=? WHERE id=?', err.code, clock.now() + Math.min(300_000, 5000 * 2 ** Math.min(w.attempts, 6)), writeId);
    event(w.tenant, w.awb, w.conv, 'tms_write_queued', { action, code: err.code });
    log('warn', 'write parked in outbox', { awb: w.awb, action, code: err.code });
    return { state: 'pending' };
  }
}

/** Resends parked writes, oldest first and one at a time per shipment. */
export async function drainOutbox(onDone: (conv: string | null, action: WriteAction, r: WriteResult) => Promise<void>) {
  const rows = all(
    `SELECT w.id, w.conv, w.action FROM writes w WHERE status='pending' AND next_at<=? AND created_at<=? AND NOT EXISTS
     (SELECT 1 FROM writes o WHERE o.tenant=w.tenant AND o.awb=w.awb AND o.status='pending' AND o.id<w.id) ORDER BY id LIMIT 10`,
    clock.now(), clock.now() - 2000,
  );
  for (const r of rows) {
    if (inFlight.has(r.id)) continue;
    const res = await attempt(r.id, true);
    if (res.state !== 'pending') await onDone(r.conv, r.action, res);
  }
}
export const pendingFor = (tenant: string, awb: string) => all("SELECT id FROM writes WHERE tenant=? AND awb=? AND status='pending' ORDER BY id", tenant, awb);
