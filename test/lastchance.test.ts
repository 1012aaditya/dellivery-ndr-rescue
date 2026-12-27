import assert from 'node:assert/strict';
import { test } from 'node:test';
process.env.OPS_PASSWORD = 'pw';
const { play, ndr, sim, freeze, agent, tenant, dbm } = await import('./setup.ts');
const { app } = await import('../src/server.ts');
const { decode, encode, farFrom, findCode, codeIn, withCode, withoutCode } = await import('../src/digipin.ts');
const { maskPii } = await import('../src/pii.ts');
const NR = 'CUSTOMER_NOT_REACHABLE';
const open = async (reason = NR) => { const awb = await ndr(reason); const s = await agent.startConversation(tenant, awb, 'eval', { refresh: true }); if ('error' in s) throw new Error(s.error); return { awb, id: s.conv.id, token: s.conv.token }; };
const share = (token: string, b: object) => app.request(`/api/chat/${token}/location`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const booking = (awb: string) => sim.ships.get(awb).timeline.filter((e: any) => e.event === 'REATTEMPT_SCHEDULED');

test('DIGIPIN gives the same codes as the official India Post code', () => {
  // Made with https://github.com/INDIAPOST-gov/digipin on 27 December 2026. The second is Dak Bhawan, the example in India Post's own document.
  const official: [number, number, string][] = [[13.11179621, 80.20264269, '4T396F42L7'], [28.622788, 77.213033, '39J49LL8T4'], [19.0176, 72.8562, '4FK55F5K46'], [12.9716, 77.5946, '4P3JK852C9'], [26.8467, 80.9462, '378KLJT684'], [8.0883, 77.5385, 'M2K87CCKMF']];
  for (const [lat, lon, code] of official) {
    assert.equal(encode(lat, lon), code);
    const p = decode(code)!;
    assert.ok(Math.abs(p.lat - lat) < 0.00002 && Math.abs(p.lon - lon) < 0.00002);
  }
  assert.equal(encode(51.5, -0.1), null);
  assert.equal(decode('ABCDEFGHIJ'), null);
  assert.equal(findCode('my digipin is 39j-49l-l8t4 ok')!.code, '39J49LL8T4');
  assert.equal(findCode('order 2345678923'), null);
  assert.equal(codeIn(withCode('Shiv temple', '39J49LL8T4')), '39J49LL8T4');
  assert.equal(withoutCode('Shiv temple, DIGIPIN 39J49LL8T4'), 'Shiv temple');
  assert.equal(farFrom('Mumbai', 18.52, 73.86), true);
  assert.equal(farFrom('Mumbai', 19.2, 72.97), false);
});
test('a shared location reaches the TMS as a code after a yes, and stays when a landmark follows', async () => {
  const un = freeze();
  const c = await open();
  await agent.handleMessage(c.id, 'tomorrow evening');
  const r = await share(c.token, { lat: 19.0176, lon: 72.8562, accuracy: 12 });
  assert.match(((await r.json()) as any).replies.join(), /DIGIPIN 4FK55F5K46/);
  assert.equal(sim.ships.get(c.awb).address.landmark ?? '', '');
  await agent.handleMessage(c.id, 'yes');
  assert.equal(sim.ships.get(c.awb).address.landmark, 'DIGIPIN 4FK55F5K46');
  assert.equal(sim.ships.get(c.awb).next_attempt.slot, 'evening');
  await agent.handleMessage(c.id, 'opposite Shiv temple');
  await agent.handleMessage(c.id, 'yes');
  un();
  assert.equal(sim.ships.get(c.awb).address.landmark, 'Opposite Shiv temple, DIGIPIN 4FK55F5K46');
  // Coordinates are not kept anywhere.
  for (const t of ['messages', 'events', 'conversations']) assert.doesNotMatch(JSON.stringify(dbm.all(`SELECT * FROM ${t}`)), /19\.0176|72\.8562/);
});
test('a location in another city, a rough one or a broken one is not used', async () => {
  const c = await open();
  assert.match(((await (await share(c.token, { lat: 28.62, lon: 77.21, accuracy: 10 })).json()) as any).replies.join(), /far from Mumbai/);
  assert.equal((await share(c.token, { lat: 19.0176, lon: 72.8562, accuracy: 900 })).status, 422);
  assert.equal((await share(c.token, { lat: 'x' })).status, 400);
  assert.equal((await share('nope', { lat: 1, lon: 1, accuracy: 1 })).status, 404);
  assert.equal(dbm.convById(c.id)!.state.draft.address, undefined);
});
test('last chance: a plain reschedule still books on the first yes, and the extras come after', async () => {
  const un = freeze();
  const r = await play(NR, 'en', ['tomorrow evening', 'yes']);
  assert.match(r.replies[0]!.join(), /Address: 108, Civil Lines.*\n.*evening.*\n[^]*failed 2 times[^]*98X/);
  assert.equal(r.ship.next_attempt.slot, 'evening');
  assert.match(r.last, /Booked[^]*landmark/);
  assert.equal(r.conv.status, 'resolved');
  for (const [t, want] of [['no', /welcome|glad|thank/i], ['ok thanks', /welcome|glad|thank/i]] as const) assert.match((await agent.handleMessage(r.id, t)).join(), want);
  assert.match((await agent.handleMessage(r.id, 'shiv mandir')).join(), /landmark: shiv mandir/);
  un();
  assert.equal(booking(r.awb).length, 1);
});
test('last chance: the backup number goes into the booking note, never into the chat, and never doubles a booking', async () => {
  const un = freeze();
  const one = await play(NR, 'en', ['tomorrow evening', 'yes, my brother Ravi 98765 43210']);
  assert.equal(booking(one.awb).length, 1);
  assert.match(booking(one.awb)[0].detail, /Backup contact: 9876543210/);
  const two = await play(NR, 'en', ['tomorrow evening', '+91 9876543210', 'yes']);
  assert.match(two.replies[1]!.join(), /ending 3210[^]*Backup number/);
  assert.doesNotMatch(two.replies.flat().join(), /9876543210/);
  assert.match(booking(two.awb)[0].detail, /9876543210/);
  const late = await play(NR, 'en', ['tomorrow evening', 'yes', 'call my wife on 9876543210']);
  un();
  assert.match(late.last, /3210/);
  assert.equal(late.conv.status, 'resolved');
  assert.deepEqual([late.ship.next_attempt.date, late.ship.next_attempt.slot], ['2026-12-30', 'evening']);
  assert.match(booking(late.awb).at(-1).detail, /9876543210/);
});
test('last chance: having no second number does not cancel the booking', async () => {
  const un = freeze();
  assert.equal((await play(NR, 'en', ['tomorrow evening', 'yes, no other number'])).ship.next_attempt?.slot, 'evening');
  assert.equal((await play(NR, 'hinglish', ['kal shaam ko', 'haan, doosra number nahi hai'])).ship.next_attempt?.slot, 'evening');
  const r = await play(NR, 'en', ["tomorrow evening", "I don't have another number", 'yes']);
  un();
  assert.doesNotMatch(r.replies[1]!.join(), /98X/);
  assert.equal(r.ship.next_attempt?.slot, 'evening');
});
test('last chance works in Hindi, Hinglish and Tamil', async () => {
  const un = freeze();
  for (const [lang, turns] of [['hi', ['कल शाम को आना', 'हाँ 9876543210']], ['hinglish', ['kal shaam ko', 'haan 9876543210']], ['ta', ['நாளை மாலை', 'ஆம் 9876543210']]] as const) {
    const r = await play(NR, lang, [...turns]);
    assert.equal(r.ship.next_attempt?.slot, 'evening', lang);
    assert.match(booking(r.awb)[0].detail, /9876543210/);
  }
  un();
});
test('silence on a last chance brings a reminder after one hour and a person after two', async () => {
  const t0 = Date.parse('2026-12-29T04:30:00Z');
  let un = freeze(t0);
  const c = await open();
  un(); un = freeze(t0 + 61 * 60_000);
  await agent.runReminders();
  assert.ok(dbm.convById(c.id)!.reminded_at);
  un(); un = freeze(t0 + 123 * 60_000);
  await agent.runReminders();
  assert.equal(dbm.convById(c.id)!.needs, 'last chance and no reply: please call');
  await agent.handleMessage(c.id, 'tomorrow evening');
  un();
  assert.equal(dbm.convById(c.id)!.status, 'active');
});
test('codes and coordinates are masked like an address', () => {
  assert.equal(maskPii('I am at 39J-49L-L8T4'), 'I am at [LOCATION]');
  assert.equal(maskPii('DIGIPIN 4FK55F5K46.'), 'DIGIPIN [LOCATION].');
  assert.equal(maskPii('19.0176, 72.8562'), '[LOCATION]');
});
