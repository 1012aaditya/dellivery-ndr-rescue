import assert from 'node:assert/strict';
import { test } from 'node:test';
process.env.OPS_PASSWORD = 'pw';
const { ndr, sim, freeze, agent, tenant, dbm } = await import('./setup.ts');
const { app } = await import('../src/server.ts');
const { cleanSign, purgeMedia, stripJpeg } = await import('../src/media.ts');

const exif = Buffer.from('Exif\0\0GPS 12.9716N');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2]), exif, Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const start = async (reason = 'ADDRESS_ISSUE') => {
  const awb = await ndr(reason);
  const s = await agent.startConversation(tenant, awb, 'eval', { refresh: true });
  if ('error' in s) throw new Error(s.error);
  return { awb, id: s.conv.id, token: s.conv.token };
};
const send = (token: string, kind: string, bytes: Uint8Array, text = '', extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ kind, text, ...extra })) f.append(k, v);
  f.append('file', new Blob([Buffer.from(bytes)]), 'x');
  return app.request(`/api/chat/${token}/media`, { method: 'POST', body: f });
};
const replies = async (r: Response) => ((await r.json()) as any).replies.join('\n') as string;
const login = async () => (await app.request('/api/ops/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"pw"}' })).headers.get('set-cookie')!.split(';')[0]!;
const heard = async (id: string, message: number, text: string) => (await app.request(`/api/ops/conversations/${id}/heard`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: await login() }, body: JSON.stringify({ message, text }) })).json() as any;

test('a photo of a sign becomes the landmark, but only after the customer says yes', async () => {
  const un = freeze();
  const c = await start();
  const said = await replies(await send(c.token, 'photo', JPEG, 'Ganesh Medical Store\nPh: 98765 43210'));
  assert.match(said, /landmark: Ganesh Medical Store,/);
  assert.doesNotMatch(said, /98765/);
  assert.notEqual(sim.ships.get(c.awb).address.landmark, 'Ganesh Medical Store');
  await agent.handleMessage(c.id, 'yes');
  assert.equal(sim.ships.get(c.awb).address.landmark, 'Ganesh Medical Store');
  await agent.handleMessage(c.id, 'tomorrow evening');
  await agent.handleMessage(c.id, 'yes');
  un();
  assert.equal(sim.ships.get(c.awb).status, 'REATTEMPT_SCHEDULED');
});
test('a photo works next to a slot, and an unreadable one asks for words', async () => {
  const un = freeze();
  const c = await start('CUSTOMER_NOT_REACHABLE');
  await agent.handleMessage(c.id, 'tomorrow evening');
  assert.match(await replies(await send(c.token, 'photo', JPEG)), /could not read a name/);
  const said = (await agent.handleMessage(c.id, 'blue gate next to Shiv temple')).join('\n');
  un();
  assert.match(said, /landmark: .*Shiv temple/);
  assert.match(said, /evening/);
});
test('a sign that reads STOP is not an opt-out, a typed STOP is, and then nothing is stored', async () => {
  const c = await start();
  await send(c.token, 'photo', JPEG, 'STOP', { typed: '0' });
  assert.equal(dbm.convById(c.id)!.status, 'active');
  await send(c.token, 'photo', JPEG, 'STOP', { typed: '1' });
  assert.equal(dbm.convById(c.id)!.status, 'opted_out');
  const count = () => dbm.get('SELECT count(*) n FROM media WHERE conv=?', c.id)!.n;
  const before = count();
  assert.deepEqual((await (await send(c.token, 'voice', WEBM)).json() as any).replies, []);
  assert.equal(count(), before);
});
test('a voice note with words is handled at once, one without words goes to the desk', async () => {
  const un = freeze();
  const c = await start('CUSTOMER_NOT_REACHABLE');
  assert.match(await replies(await send(c.token, 'voice', WEBM)), /listen/);
  assert.equal(dbm.convById(c.id)!.needs, 'voice note to listen to');
  const id = dbm.messagesOf(c.id).find((m) => m.author === 'customer')!.id;
  assert.equal((await heard(c.id, id, 'tomorrow evening')).ok, true);
  assert.equal(dbm.convById(c.id)!.status, 'active');
  assert.match(dbm.messagesOf(c.id).at(-1)!.text, /evening/);
  assert.match((await heard(c.id, id, 'again')).error, /already/);
  await agent.handleMessage(c.id, 'yes');
  assert.equal(sim.ships.get(c.awb).next_attempt.slot, 'evening');
  const d = await start('CUSTOMER_NOT_REACHABLE');
  assert.match(await replies(await send(d.token, 'voice', WEBM, 'tomorrow morning')), /morning/);
  un();
});
test('a landmark counts at any point, also after the booking', async () => {
  const un = freeze();
  const c = await start('CUSTOMER_NOT_REACHABLE');
  for (const t of ['tomorrow evening', 'yes']) await agent.handleMessage(c.id, t);
  assert.doesNotMatch((await agent.handleMessage(c.id, 'the delivery boy is behind schedule again')).join(), /landmark/);
  assert.match((await agent.handleMessage(c.id, 'near the water tank, opposite Shiv temple')).join(), /landmark: water tank, Opposite Shiv temple/);
  await agent.handleMessage(c.id, 'yes');
  un();
  assert.match(sim.ships.get(c.awb).address.landmark, /water tank/);
  assert.equal(sim.ships.get(c.awb).next_attempt.slot, 'evening');
});
test('a STOP spoken in a voice note counts once the desk has heard it', async () => {
  const c = await start();
  await send(c.token, 'voice', WEBM);
  await heard(c.id, dbm.messagesOf(c.id).find((m) => m.author === 'customer')!.id, 'stop messaging me');
  assert.equal(dbm.convById(c.id)!.status, 'opted_out');
});
test('files: only real photos and recordings, once each, and only for the right people', async () => {
  const c = await start(), other = await start();
  assert.equal((await send(c.token, 'photo', Buffer.from('<script>'))).status, 415);
  assert.equal((await send(c.token, 'photo', Buffer.concat([JPEG, Buffer.alloc(1_600_000)]))).status, 413);
  assert.equal((await send('nope', 'photo', JPEG)).status, 404);
  for (let i = 0; i < 2; i++) await send(c.token, 'photo', JPEG, 'Rose Villa', { client_id: 'same' });
  const m = ((await (await app.request('/api/chat/' + c.token)).json()) as any).messages.filter((x: any) => x.media);
  assert.equal(m.length, 1);
  const r = await app.request(m[0].media.url);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.doesNotMatch(Buffer.from(await r.arrayBuffer()).toString('latin1'), /GPS/);
  assert.equal((await app.request(m[0].media.url, { headers: { range: 'bytes=0-1' } })).status, 206);
  const mid = m[0].media.url.split('/').pop();
  assert.equal((await app.request(`/api/chat/${other.token}/media/${mid}`)).status, 404);
  assert.equal((await app.request('/api/ops/media/' + mid)).status, 401);
  assert.equal((await app.request('/api/ops/media/' + mid, { headers: { cookie: await login() } })).status, 200);
  for (let i = 0; i < 11; i++) await send(c.token, 'photo', JPEG, 'Rose Villa');
  assert.equal((await send(c.token, 'photo', JPEG, 'Rose Villa')).status, 429);
  const un = freeze(Date.now() + 8 * 86_400_000);
  purgeMedia();
  un();
  assert.equal((await app.request(m[0].media.url)).status, 404);
});
test('sign text is cleaned, and the reader is served from our own server only', async () => {
  assert.equal(cleanSign('गणेश मेडिकल स्टोर\nमो. 98765 43210'), 'गणेश मेडिकल स्टोर');
  assert.equal(cleanSign('SRI STORES, www.sri.in, 080-2345 6789'), 'SRI STORES');
  assert.equal(cleanSign('14, 2nd Cross <b>'), '14, 2nd Cross b');
  assert.equal(stripJpeg(JPEG).length, JPEG.length - exif.length - 4);
  assert.equal((await app.request('/ocr/hin.traineddata.gz')).status, 200);
  assert.equal((await app.request('/ocr/..%2f..%2fpackage.json')).status, 404);
  const csp = (await app.request('/c/x')).headers.get('content-security-policy')!;
  assert.match(csp, /connect-src 'self';/);
});
