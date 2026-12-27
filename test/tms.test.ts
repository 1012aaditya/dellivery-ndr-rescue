import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { dbm, freeze, ndr, play, sim, tenant, agent, TUESDAY } from './setup.ts';
const { Tms } = await import('../src/tms.ts');
const { writeBack, drainOutbox } = await import('../src/writes.ts');
const { config } = await import('../src/config.ts');

test('walks every page of the NDR feed', async () => {
  const seen = new Set<string>();
  for await (const p of new Tms('demo').allNdr('open')) for (const n of p.data) seen.add(n.awb);
  assert.equal(seen.size, sim.ndrs.size);
});
test('a write whose reply is lost is applied once', async () => {
  const un = freeze();
  sim.chaos.loseReplyFirst = true;
  const r = await play('CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening', 'yes']);
  sim.chaos.loseReplyFirst = false; un();
  assert.deepEqual(r.writes, ['REATTEMPT_SCHEDULED']);
  assert.match(r.last, /Booked/);
});
test('random 500s are retried', async () => {
  const un = freeze();
  const r = await play('CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening']);
  sim.chaos.p500 = 0.6;
  await agent.handleMessage(r.id, 'yes');
  sim.chaos.p500 = 0; un();
  assert.deepEqual(r.ship.timeline.slice(1).map((e: any) => e.event), ['REATTEMPT_SCHEDULED']);
});
test('429 waits for retry-after', async () => {
  let n = 0;
  const srv = createServer((_q, s) => { if (n++ === 0) s.writeHead(429, { 'retry-after': '1' }).end('{"error":{"code":"RATE_LIMITED"}}'); else s.end('{"ok":true}'); });
  await new Promise<void>((r) => srv.listen(0, () => r()));
  const old = config.tms.baseUrl;
  config.tms.baseUrl = `http://localhost:${(srv.address() as any).port}`;
  const t = Date.now();
  const r = await new Tms('other').call('GET', '/x');
  config.tms.baseUrl = old; srv.close();
  assert.equal(r.info.attempts, 2);
  assert.ok(Date.now() - t >= 1000);
});
test('a write without an idempotency key is never repeated', async () => {
  let n = 0;
  const srv = createServer((_q, s) => { n++; s.writeHead(500).end('{}'); });
  await new Promise<void>((r) => srv.listen(0, () => r()));
  const old = config.tms.baseUrl;
  config.tms.baseUrl = `http://localhost:${(srv.address() as any).port}`;
  await assert.rejects(new Tms('other').call('POST', '/x', {}));
  config.tms.baseUrl = old; srv.close();
  assert.equal(n, 1);
});
test('during an outage the customer is told it is not booked yet, and the outbox finishes it', async () => {
  const un = freeze();
  const old = config.tms.deadlineMs;
  const r = await play('CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening']);
  config.tms.deadlineMs = 50; sim.chaos.p500 = 1;
  const [reply] = await agent.handleMessage(r.id, 'yes');
  assert.match(reply!, /not booked yet/);
  sim.chaos.p500 = 0; config.tms.deadlineMs = old;
  freeze(TUESDAY + 10 * 60_000);
  await drainOutbox(agent.onOutboxDone);
  assert.equal(sim.ships.get(r.awb).next_attempt.slot, 'evening');
  assert.match(dbm.messagesOf(r.id).at(-1)!.text, /Booked/);
  assert.equal(dbm.convById(r.id)!.status, 'resolved');
  un();
});
test('a permanent refusal is not retried', async () => {
  const awb = await ndr('ADDRESS_ISSUE');
  dbm.upsertShipment(tenant, sim.ndrs.get(awb));
  const r = await writeBack(tenant, awb, null, 'address', { line1: '1 A Road', landmark: '', city: 'X', pincode: '999999' });
  assert.equal(r.state, 'rejected');
});
