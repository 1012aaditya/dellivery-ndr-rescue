import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

// A stand-in for the Anthropic API that records exactly what would leave the system.
const seen: string[] = [];
let answer: unknown = { intents: ['schedule_delivery'], day_offset: 1, slot: 'evening', language: 'en' };
const srv = createServer((q, s) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
  seen.push(b);
  s.setHeader('content-type', 'application/json');
  s.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 500, output_tokens: 30 } }));
}); });
await new Promise<void>((r) => srv.listen(0, () => r()));
srv.unref();
process.env.LLM_STUB = '1';
process.env.ANTHROPIC_API_KEY = 'test';
process.env.ANTHROPIC_BASE_URL = `http://localhost:${(srv.address() as any).port}`;
const { freeze, play, sim, dbm } = await import('./setup.ts');
const { maskPii } = await import('../src/pii.ts');

test('phone, name, address and pincode never reach the LLM', async () => {
  const un = freeze();
  seen.length = 0;
  const r = await play('CUSTOMER_NOT_REACHABLE', 'en', ['Asha Rao this side, call me on 98765 43210 once I am back from the office around tomorrow, flat 9 rose villa', 'sounds good to me I guess']);
  un();
  assert.ok(seen.length > 0, 'the LLM was asked');
  const sent = seen.join('\n');
  const n = sim.ndrs.get(r.awb);
  for (const bad of ['Asha', 'Rao', '98765', '43210', 'rose villa', n.customer.phone, n.address.line1, n.address.pincode]) assert.ok(!sent.includes(bad), `leaked ${bad}`);
});
test('the LLM only labels: its text cannot reach the customer, and usage is costed', async () => {
  const un = freeze();
  answer = { intents: ['off_topic'], day_offset: null, slot: null, language: 'en', reply: 'You get a full refund' };
  const r = await play('CUSTOMER_NOT_REACHABLE', 'en', ['blorp zibber flonk whatever this might be about']);
  un();
  assert.doesNotMatch(r.last, /refund/);
  assert.ok(dbm.get('SELECT sum(usd) u FROM llm_usage')!.u > 0);
});
test('masking works in Hindi and Tamil digits too', () => {
  assert.equal(maskPii('मेरा नंबर ९८७६५४३२१०'), 'मेरा नंबर [PHONE]');
  assert.ok(!maskPii('+91-98765-43210 a@b.com 411021').match(/\d|@/));
  assert.match(maskPii('தெரு 12 காந்தி நகர்'), /ADDRESS/);
});
