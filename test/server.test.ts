import assert from 'node:assert/strict';
import { test } from 'node:test';
process.env.OPS_PASSWORD = 'pw';
const { ndr, sim, freeze, agent, tenant, dbm } = await import('./setup.ts');
const { app } = await import('../src/server.ts');
const { config } = await import('../src/config.ts');
const post = async (p: string, b: unknown, h: Record<string, string> = {}) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });

test('test hooks follow the contract', async () => {
  const un = freeze();
  const awb = await ndr('CUSTOMER_NOT_REACHABLE');
  const r = await post('/api/eval/conversations', { awb, tms_api_key: 'demo' });
  assert.equal(r.status, 200);
  const j: any = await r.json();
  assert.deepEqual(Object.keys(j).sort(), ['conversation_id', 'messages']);
  assert.equal(typeof j.messages[0].text, 'string');
  const m = (t: string) => post(`/api/eval/conversations/${j.conversation_id}/messages`, { text: t }).then((x) => x.json() as any);
  assert.deepEqual(Object.keys(await m('tomorrow evening')), ['messages']);
  await m('yes');
  un();
  // The write is in the TMS by the time the reply arrives.
  assert.equal(sim.ships.get(awb).next_attempt.slot, 'evening');
});
test('hooks are off without the flag, and reject bad input', async () => {
  assert.equal((await post('/api/eval/conversations', { awb: 'x' })).status, 400);
  assert.equal((await post('/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'demo' })).status, 404);
  config.evalHooks = false;
  assert.equal((await post('/api/eval/conversations', { awb: 'x', tms_api_key: 'demo' })).status, 404);
  config.evalHooks = true;
});
test('the console needs a login', async () => {
  for (const p of ['metrics', 'list', 'facets', 'conversations/x']) assert.equal((await app.request('/api/ops/' + p)).status, 401);
  assert.equal((await post('/api/ops/login', { password: 'no' })).status, 401);
  assert.equal((await app.request('/api/ops/list', { headers: { cookie: 'ops=9999999999999.abc' } })).status, 401);
  const r = await post('/api/ops/login', { password: 'pw' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
  for (const p of ['metrics', 'list?q=a&view=uncontacted', 'facets', 'list?source=eval']) assert.equal((await app.request('/api/ops/' + p, { headers: { cookie } })).status, 200);
});
test('the demo password works only while it is set, and never replaces the main one', async () => {
  assert.equal((await post('/api/ops/login', { password: '' })).status, 401);
  assert.equal((await post('/api/ops/login', { password: 'demo' })).status, 401);
  config.demoPassword = 'demo';
  assert.equal((await post('/api/ops/login', { password: 'demo' })).status, 200);
  assert.equal((await post('/api/ops/login', { password: 'pw' })).status, 200);
  assert.equal((await post('/api/ops/login', { password: 'no' })).status, 401);
  config.demoPassword = '';
});
test('customer chat: unknown link is 404, a resent message is handled once', async () => {
  assert.equal((await app.request('/api/chat/nope')).status, 404);
  const awb = await ndr('CUSTOMER_NOT_REACHABLE');
  const s = await agent.startConversation(tenant, awb, 'eval', { refresh: true });
  if ('error' in s) throw new Error(s.error);
  for (let i = 0; i < 2; i++) assert.equal((await post('/api/chat/' + s.conv.token, { text: 'hello', client_id: 'same' })).status, 200);
  assert.equal(dbm.messagesOf(s.conv.id).filter((m) => m.author === 'customer').length, 1);
});
