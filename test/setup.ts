process.env.DB_PATH = ':memory:';
process.env.EVAL_HOOKS = '1';
process.env.TMS_BACKOFF_MS = '5';
process.env.TMS_API_KEY = 'demo';
process.env.TMS_RATE_PER_MIN = '100000';
if (!process.env.LLM_STUB) delete process.env.ANTHROPIC_API_KEY;
export const { createSim, simClock } = await import('../sim/tms-sim.ts');
export const sim = createSim({ perMinute: 1e9 });
process.env.TMS_BASE_URL = `http://localhost:${await sim.listen()}`;
sim.server.unref();
export const agent = await import('../src/agent.ts');
export const dbm = await import('../src/db.ts');
export const time = await import('../src/time.ts');
export const tenant = agent.ensureTenant('demo', 'live');
console.log = () => {};

/** 2026-12-29 is a Tuesday, 10:00 IST: tomorrow and the day after are both bookable. */
export const TUESDAY = Date.parse('2026-12-29T04:30:00Z');
export function freeze(ms = TUESDAY) {
  time.clock.now = simClock.now = () => ms;
  return () => { time.clock.now = simClock.now = () => Date.now(); };
}
export async function ndr(reason: string, language: string | null = 'en', extra: Record<string, unknown> = {}) {
  const r = await fetch(process.env.TMS_BASE_URL + '/v1/sandbox/ndr', { method: 'POST', headers: { authorization: 'Bearer demo' }, body: JSON.stringify({ reason_code: reason, language, customer_name: 'Asha Rao', ...extra }) });
  return (await r.json() as any).awb as string;
}
export async function play(reason: string, language: string | null, turns: string[], extra: Record<string, unknown> = {}) {
  const awb = await ndr(reason, language, extra);
  const s = await agent.startConversation(tenant, awb, 'eval', { refresh: true });
  if ('error' in s) throw new Error(s.error);
  const replies: string[][] = [];
  for (const t of turns) replies.push(await agent.handleMessage(s.conv.id, t));
  const ship = sim.ships.get(awb);
  return { awb, id: s.conv.id, open: s.messages, replies, last: replies.at(-1)?.join('\n') ?? '', ship, conv: dbm.convById(s.conv.id)!, writes: ship.timeline.slice(1).map((e: any) => e.event) as string[] };
}
