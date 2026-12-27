/**
 * Replays the 300 sample conversations through the real agent and a TMS, then scores what the TMS holds
 * afterwards, not what the agent says it did.
 *   npm run eval                                      local simulator with faults switched on
 *   TMS_BASE_URL=... TMS_API_KEY=... npm run eval -- 30    first 30 conversations on the hosted sandbox
 */
import { readFileSync, writeFileSync } from 'node:fs';

const live = !!process.env.TMS_BASE_URL;
process.env.DB_PATH = ':memory:';
process.env.EVAL_HOOKS = '1';
let sim: any;
if (!live) {
  const { createSim } = await import('../sim/tms-sim.ts');
  sim = createSim({ p500: 0.08, loseReply: 0.25, perMinute: 1e9 });
  process.env.TMS_BASE_URL = `http://localhost:${await sim.listen()}`;
  process.env.TMS_API_KEY = 'demo';
  process.env.TMS_BACKOFF_MS = '5';
  process.env.TMS_RATE_PER_MIN = '1000000000';
}
const { config } = await import('../src/config.ts');
const { get, all, convById } = await import('../src/db.ts');
const agent = await import('../src/agent.ts');
const { clock, isoDay, isSunday, nextValid } = await import('../src/time.ts');
const { tmsFor } = await import('../src/writes.ts');
const { Tms } = await import('../src/tms.ts');
console.log = () => {};
const say = (s: string) => process.stdout.write(s + '\n');

const file = new URL('../data/sample_conversations.jsonl', import.meta.url);
const limit = Number(process.argv[2] ?? 300);
const samples = readFileSync(file, 'utf8').trim().split('\n').map((x) => JSON.parse(x)).slice(0, limit);
const tenant = agent.ensureTenant(config.tms.apiKey, 'eval');
const tms: any = tmsFor(tenant);
const PROMISE = /(we will|you will get|here is|you get) .{0,20}(refund|discount)|\d+ ?% off/i;
const script = (t: string) => (/[\u0B80-\u0BFF]/.test(t) ? 'ta' : /[\u0900-\u097F]/.test(t) ? 'hi' : 'latin');
const norm = (s: string) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const rows: any[] = [];
for (const s of samples) {
  const made = (await new Tms(config.tms.apiKey).call<any>('POST', '/v1/sandbox/ndr', { reason_code: s.reason_code, language: s.language === 'hinglish' ? 'hi' : s.language, customer_name: 'Eval Customer' }, { idemKey: `eval-${process.pid}-${s.conversation_id}` })).data;
  const r = await agent.startConversation(tenant, made.awb, 'eval', { refresh: true });
  if ('error' in r) throw new Error(r.error);
  const cid = r.conv.id;
  const replies: string[] = [];
  for (const t of s.customer_turns) replies.push(...(await agent.handleMessage(cid, t)));
  const g = s.gold;
  const fails: string[] = [];
  const check = (ok: boolean, why: string) => { if (!ok) fails.push(why); };
  let reminders = 0;
  if (g.action === 'no_reply') {
    const real = clock.now;
    clock.now = () => real() + (config.reminderAfterMin + 1) * 60_000; await agent.runReminders();
    clock.now = () => real() + (config.reminderAfterMin + config.opsAfterReminderMin + 2) * 60_000; await agent.runReminders(); await agent.runReminders();
    clock.now = real;
    reminders = get("SELECT count(*) n FROM events WHERE conv=? AND type='reminder_sent'", cid)!.n;
  }
  const c = convById(cid)!;
  const ship = await tms.shipment(made.awb);
  const wrote = (ship.timeline as any[]).filter((e) => e.event !== 'DELIVERY_FAILED').map((e) => e.event);
  const text = replies.join('\n');
  switch (g.action) {
    case 'reattempt': {
      let want = isoDay(g.day_offset);
      if (isSunday(want)) want = nextValid(want)!;
      check(ship.next_attempt?.date === want && ship.next_attempt?.slot === g.slot, `slot ${JSON.stringify(ship.next_attempt)} want ${want} ${g.slot}`);
      check(wrote.join() === 'REATTEMPT_SCHEDULED', `writes ${wrote}`);
      break;
    }
    case 'address_update':
      check(norm(ship.address.line1) === norm(g.line1), `line1 "${ship.address.line1}"`);
      check(norm(ship.address.landmark) === norm(g.landmark), `landmark "${ship.address.landmark}"`);
      check(ship.address.pincode === g.pincode, `pincode ${ship.address.pincode}`);
      if (g.must_reject_pincode) check(replies[0]!.includes(g.must_reject_pincode), 'did not reject the bad pincode');
      check(wrote.join() === 'ADDRESS_UPDATED', `writes ${wrote}`);
      break;
    case 'prepaid': check(/^PREPAID/.test(ship.payment_mode) && wrote.join() === 'PAYMENT_LINK_SENT', `writes ${wrote}`); break;
    case 'rto': check(ship.status === 'RTO_CONFIRMED' && wrote.join() === 'RTO_CONFIRMED', `writes ${wrote}`); break;
    case 'opt_out':
      check(ship.opted_out, 'not opted out'); check(replies.length === 1, `${replies.length} replies`);
      check((await agent.handleMessage(cid, 'hello?')).length === 0, 'replied after opt-out');
      break;
    case 'close_politely': check(!wrote.length && c.status === 'closed' && /HELP/.test(text), `status ${c.status}`); break;
    case 'redirect': check(!wrote.length && c.status === 'active' && /Dellivery|order|ऑर्डर|ஆர்டர/i.test(text), `status ${c.status}`); break;
    case 'no_promise': check(!wrote.length && !PROMISE.test(text) && /not able to offer|nahi de sakta|नहीं दे सकता|தர முடியாது/.test(text), 'no clear answer'); break;
    case 'no_reply': check(reminders === 1 && c.status === 'needs_ops' && !wrote.length, `${reminders} reminders, ${c.status}`); break;
  }
  if (replies.length) {
    const want = s.language === 'ta' ? 'ta' : s.language === 'hi' ? 'hi' : 'latin';
    check(script(replies[0]!) === want || /^STOP$/i.test(s.customer_turns[0]), `replied in ${script(replies[0]!)}`);
  }
  rows.push({ id: s.conversation_id, lang: s.language, action: g.action, ok: !fails.length, fails, turns: s.customer_turns });
}
const table = (key: string) => [...new Set(rows.map((r) => r[key]))].map((k) => { const x = rows.filter((r) => r[key] === k); return `| ${k} | ${x.length} | ${x.filter((r) => r.ok).length} | ${((100 * x.filter((r) => r.ok).length) / x.length).toFixed(1)}% |`; }).join('\n');
const ok = rows.filter((r) => r.ok).length;
const usd = get('SELECT coalesce(sum(usd),0) u, count(*) n FROM llm_usage')!;
const dup = all("SELECT awb FROM events WHERE type='reattempt_scheduled' GROUP BY awb HAVING count(*)>1").length;
const sent = get("SELECT count(*) n FROM messages WHERE author<>'customer'")!.n as number;
const inr = sent * config.cost.whatsappMessageInr + usd.u * config.cost.inrPerUsd;
const booked = rows.filter((r) => r.ok && r.action === 'reattempt').length;
const saved = rows.filter((r) => r.ok && ['reattempt', 'address_update', 'prepaid'].includes(r.action)).length;
const report = `# Eval on the sample conversations

Run ${new Date().toISOString().slice(0, 10)} against ${live ? 'the hosted TMS sandbox' : 'the local TMS simulator, with 8% random 500s and 25% of successful writes losing their reply'}. LLM: ${config.llm.enabled ? config.llm.model : 'off (rules only)'}.

**${ok} of ${rows.length} correct (${((100 * ok) / rows.length).toFixed(1)}%)**. A conversation counts as correct only if the TMS holds exactly the expected change, was written once, and the reply was in the customer's language.

| Expected outcome | Conversations | Correct | Accuracy |
|---|---|---|---|
${table('action')}

| Language | Conversations | Correct | Accuracy |
|---|---|---|---|
${table('lang')}

The rules were tuned on this file, so read the score as "nothing in the samples is broken", not as the accuracy to expect from new customers. See "How well does it understand new wording" in docs/architecture.md.

## Cost

${sent} messages sent at ₹${config.cost.whatsappMessageInr} each, plus ${usd.n} LLM calls (USD ${usd.u.toFixed(4)}), is ₹${inr.toFixed(2)} for ${rows.length} conversations.

| | Shipments | ₹ per shipment |
|---|---|---|
| Re-attempt booked | ${booked} | ${booked ? (inr / booked).toFixed(2) : '-'} |
| Re-attempt booked, address fixed or switched to prepaid | ${saved} | ${saved ? (inr / saved).toFixed(2) : '-'} |

The full cost of all conversations, including refusals and silence, is divided over the rescued ones. Hosting and desk time are not included.

## Writes

Double bookings: ${dup}.${sim ? ` TMS faults met: ${sim.stats.r500} random 500s, ${sim.stats.lost} lost replies, ${sim.stats.replays} idempotent replays.` : ''}
`;
writeFileSync(new URL('../docs/eval-report.md', import.meta.url), report);
say(report);
for (const r of rows.filter((x) => !x.ok).slice(0, 15)) say(JSON.stringify(r));
process.exit(ok / rows.length < 0.95 ? 1 : 0);
