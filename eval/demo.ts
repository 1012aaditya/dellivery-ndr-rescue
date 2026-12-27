/**
 * Plays scripted customers against a running deployment so the console has something to show.
 *   OPS_PASSWORD=... npm run demo -- http://localhost:3000 24
 * It uses only the ops API and the public chat API. Every customer in it is scripted.
 */
const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const want = Number(process.argv[3] ?? 24);
let cookie = '';
const call = async (path: string, body?: unknown): Promise<any> => {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie')!.split(';')[0]!;
  const j: any = await r.json();
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${j.error}`);
  return j;
};
const SCRIPTS: Record<string, string[][]> = {
  CUSTOMER_NOT_REACHABLE: [['tomorrow evening', 'yes'], ['kal nahi, parso subah aana', 'haan'], ['நாளை காலை வாங்க', 'ஆம்'], [], ['Can I get a discount?', 'ok tomorrow morning', 'yes']],
  FUTURE_DELIVERY_REQUESTED: [['परसों दोपहर को', 'हाँ'], ['Sunday morning', 'yes']],
  ADDRESS_ISSUE: [['Flat 12, Rose Villa, MG Road, near City Mall, 411021', 'yes', 'tomorrow afternoon', 'yes'], ['ghar number 45, Gandhi Nagar, mandir ke paas, 302001', 'haan', 'kal shaam', 'haan']],
  CUSTOMER_REFUSED: [['I never ordered this', 'yes'], ['nahi chahiye', 'haan'], ['It was damaged so I did not take it']],
  COD_NOT_READY: [['UPI se kar dunga, kal shaam ko bhej dena', 'haan'], ['cash is ready now, come tomorrow morning', 'yes'], ['STOP']],
};
if (process.env.OPS_PASSWORD) await call('/api/ops/login', { password: process.env.OPS_PASSWORD });
let done = 0;
const used: Record<string, number> = {};
for (const reason of Object.keys(SCRIPTS)) {
  const { rows } = await call(`/api/ops/list?view=uncontacted&reason=${reason}`);
  for (const row of rows.slice(0, Math.ceil(want / Object.keys(SCRIPTS).length))) {
    const { chat_url } = await call('/api/ops/start', { awb: row.awb });
    const set = SCRIPTS[reason]!;
    used[reason] = (used[reason] ?? -1) + 1;
    for (const text of set[used[reason]! % set.length]!) await call('/api/chat/' + chat_url.split('/').pop(), { text });
    done++;
  }
}
console.log(`${done} scripted conversations played.`);
