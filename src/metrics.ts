import { config } from './config.ts';
import { all, get } from './db.ts';

const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };

/**
 * "Rescued" means we messaged the customer and the TMS holds a re-attempt, booked by the agent or the desk.
 * Whether that parcel was then delivered is not visible in the sandbox, so the console never says "delivered".
 */
export function metrics(tenant: string, source: string) {
  const c = all(
    `SELECT c.*, s.reason, s.attempted_at, json_extract(s.ship,'$.status') ship_status FROM conversations c JOIN shipments s ON s.tenant=c.tenant AND s.awb=c.awb
     WHERE c.source=? AND (?='eval' OR c.tenant=?)`, source, source, tenant);
  const contacted = c.filter((x) => x.last_out);
  const rescuedOf = (x: any) => x.ship_status === 'REATTEMPT_SCHEDULED' && (x.outcome ?? '').includes('reattempt');
  const rescued = contacted.filter(rescuedOf);
  const resolved = contacted.filter((x) => x.resolved_at);
  const sent = get(`SELECT count(*) n FROM messages m JOIN conversations c ON c.id=m.conv WHERE c.source=? AND m.author<>'customer'`, source)!.n as number;
  const llm = get(`SELECT coalesce(sum(u.usd),0) usd, count(*) n FROM llm_usage u JOIN conversations c ON c.id=u.conv WHERE c.source=?`, source)!;
  const inr = llm.usd * config.cost.inrPerUsd + sent * config.cost.whatsappMessageInr;
  const byReason = Object.fromEntries([...new Set(contacted.map((x) => x.reason as string))].sort().map((r) => { const g = contacted.filter((x) => x.reason === r); return [r, { contacted: g.length, resolved: g.filter((x) => x.resolved_at).length, rescued: g.filter(rescuedOf).length }]; }));
  const lag = contacted.map((x) => x.created_at - Date.parse(x.attempted_at)).filter((x) => x >= 0);
  return {
    ndrs: get('SELECT count(*) n FROM shipments WHERE tenant=?', tenant)!.n, contacted: contacted.length, replied: contacted.filter((x) => x.last_in).length, resolved: resolved.length, rescued: rescued.length,
    rescued_pct: contacted.length ? (100 * rescued.length) / contacted.length : null, rto: contacted.filter((x) => x.outcome === 'rto').length,
    opted_out: contacted.filter((x) => x.status === 'opted_out').length, needs_ops: contacted.filter((x) => x.status === 'needs_ops').length,
    median_resolve_min: resolved.length ? median(resolved.map((x) => (x.resolved_at - x.created_at) / 60_000)) : null,
    contacted_within_30min_pct: lag.length ? (100 * lag.filter((x) => x <= 30 * 60_000).length) / lag.length : null,
    pending_writes: get("SELECT count(*) n FROM writes WHERE status='pending'")!.n,
    llm_calls: llm.n, messages_sent: sent, cost_inr: inr, cost_per_rescue_inr: rescued.length ? inr / rescued.length : null, by_reason: byReason,
  };
}
