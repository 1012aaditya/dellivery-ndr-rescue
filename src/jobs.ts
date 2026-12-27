import { config } from './config.ts';
import { ensureTenant, onOutboxDone, runReminders, startConversation, isOptedOut } from './agent.ts';
import { all, db, get, run, upsertShipment } from './db.ts';
import { purgeMedia } from './media.ts';
import { clock, quietNow } from './time.ts';
import { drainOutbox, tmsFor } from './writes.ts';
import { log } from './pii.ts';

export let live = config.tms.apiKey ? ensureTenant(config.tms.apiKey, 'live') : null;
const kv = (k: string) => get('SELECT v FROM kv WHERE k=?', k)?.v as string | undefined;
const setKv = (k: string, v: string) => run('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v);
export const syncState = { page: 0, total: 0, lastOk: 0, lastError: '' };

function ingest(rows: any[]) {
  db.exec('BEGIN');
  try { for (const n of rows) upsertShipment(live!, n); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/**
 * The feed is polled even though a webhook exists, because the TMS team said the webhook drops events.
 * A full sweep walks every page. Between sweeps only the first and last page are read, where new NDRs appear.
 */
export async function poll() {
  if (!live) return;
  const tms = tmsFor(live);
  try {
    const swept = Number(kv('sweep_done') ?? 0);
    const from = Number(kv('sweep_page') ?? 0);
    if (from > 0 || clock.now() - swept > 30 * 60_000) {
      for await (const r of tms.allNdr('open', from || 1)) {
        ingest(r.data);
        syncState.page = r.page; syncState.total = r.total; syncState.lastOk = clock.now();
        setKv('sweep_page', String(r.next_page ?? 0));
      }
      setKv('sweep_page', '0');
      setKv('sweep_done', String(clock.now()));
    } else {
      const first = await tms.listNdr('open', 1);
      ingest(first.data);
      const last = Math.max(1, Math.ceil(first.total / 50));
      if (last > 1) ingest((await tms.listNdr('open', last)).data);
      syncState.total = first.total; syncState.lastOk = clock.now();
    }
    syncState.lastError = '';
  } catch (e) {
    syncState.lastError = (e as Error).message;
    log('warn', 'poll failed, will resume from the same page', { error: syncState.lastError });
  }
}

/** Contacts every fresh NDR. Older ones wait for the desk, so a restart never messages a stale backlog. */
export async function autoContact() {
  if (!live || !config.autoContact || quietNow(config.quietStart, config.quietEnd)) return;
  const since = new Date(clock.now() - config.autoContactMaxAgeHours * 3600_000).toISOString();
  const rows = all(
    `SELECT s.awb FROM shipments s WHERE s.tenant=? AND s.attempted_at>=? AND s.opted_out=0
     AND NOT EXISTS(SELECT 1 FROM conversations c WHERE c.tenant=s.tenant AND c.awb=s.awb) ORDER BY json_extract(s.ndr,'$.attempt_no')>=${config.lastChanceFrom} DESC, s.attempted_at LIMIT 100`, live, since);
  for (const r of rows) if (!isOptedOut({ tenant: live, awb: r.awb, source: 'live' })) await startConversation(live, r.awb, 'live');
}

function every(ms: number, name: string, fn: () => Promise<unknown>) {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try { await fn(); } catch (e) { log('error', name + ' failed', { error: (e as Error).message }); }
    setTimeout(tick, ms).unref();
  };
  void tick();
  return () => { stopped = true; };
}
/** Finds the sandbox tenant this deployment works on, or creates it on the very first start. Only the poll job calls this. */
export async function connect() {
  if (live || !config.tms.autoTenant) return;
  let key = kv('sandbox_key');
  if (!key) {
    const r = await fetch(config.tms.baseUrl + '/v1/sandbox/tenants', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'ndr-rescue-live' }), signal: AbortSignal.timeout(20_000) });
    key = ((await r.json().catch(() => ({}))) as { api_key?: string }).api_key;
    if (!key) throw new Error(`the TMS did not create a tenant (HTTP ${r.status})`);
    setKv('sandbox_key', key);
    log('info', 'sandbox tenant created');
  }
  live = ensureTenant(key, 'live');
}
let hooked = false;
async function registerWebhook() {
  if (hooked || !live || !config.publicUrl || !config.webhookSecret) return;
  hooked = true;
  try { await tmsFor(live).registerWebhook(`${config.publicUrl}/webhooks/tms/${config.webhookSecret}`); } catch (e) { hooked = false; throw e; }
}
export function startJobs() {
  every(3000, 'outbox', () => drainOutbox(onOutboxDone));
  every(20_000, 'reminders', async () => { if (!quietNow(config.quietStart, config.quietEnd)) await runReminders(); });
  every(60_000, 'poll', async () => {
    await connect();
    void registerWebhook().catch((e) => log('warn', 'webhook registration failed, polling continues', { error: e.message }));
    await poll();
  });
  every(15_000, 'auto contact', autoContact);
  every(3600_000, 'media cleanup', async () => { purgeMedia(); });
}
