/**
 * One command to click through the product on your own machine: npm run try
 * It starts a local copy of the TMS and the app, plays scripted customers, and opens the console and one open chat.
 * Everything is made-up data. Nothing leaves this machine: the model key is ignored here on purpose.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSim } from '../sim/tms-sim.ts';

const opens = (port: number, host: string) => new Promise<boolean>((ok) => {
  const s = createServer();
  s.once('error', (e: NodeJS.ErrnoException) => ok(e.code !== 'EADDRINUSE'));
  s.listen({ port, host, exclusive: true }, () => s.close(() => ok(true)));
});
/** The next port nobody uses, on any of the addresses "localhost" can mean. */
async function free(port: number): Promise<number> {
  for (; ; port++) if (await opens(port, '0.0.0.0') && await opens(port, '127.0.0.1') && await opens(port, '::1')) return port;
}
const dir = mkdtempSync(join(tmpdir(), 'ndr-try-'));
const sim = createSim({ p500: 0.05, loseReply: 0.2, perMinute: 1e9 });
const tms = await sim.listen(0);
const port = await free(3000);
const base = `http://localhost:${port}`;
const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'development', DB_PATH: join(dir, 'app.db'), PORT: String(port), TMS_BASE_URL: `http://localhost:${tms}`, TMS_API_KEY: 'demo', TMS_RATE_PER_MIN: '100000', EVAL_HOOKS: '1', AUTO_CONTACT: '0', PUBLIC_URL: '', RENDER_EXTERNAL_URL: '', OPS_PASSWORD: '' };
delete env.ANTHROPIC_API_KEY;
const app = spawn(process.execPath, ['src/server.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
const stop = () => { app.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(); };
process.on('SIGINT', stop).on('SIGTERM', stop);
app.on('exit', (code) => { if (code) { console.error('The app stopped. See the message above.'); process.exit(1); } });

console.log('Starting...');
const get = async (path: string, body?: unknown): Promise<any> => (await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
const list = '/api/ops/list?view=uncontacted&reason=CUSTOMER_NOT_REACHABLE';
for (let i = 0; ; i++) {
  try { if ((await get(list)).rows.length) break; } catch { /* not up yet */ }
  if (i > 60) { console.error('The app did not start within 30 seconds.'); stop(); }
  await new Promise((r) => setTimeout(r, 500));
}
await new Promise<void>((ok) => spawn(process.execPath, ['eval/demo.ts', base, '24'], { env, stdio: 'inherit' }).on('exit', () => ok()));
const { chat_url } = await get('/api/ops/start', { awb: (await get(list)).rows[0].awb });
const chat = new URL(chat_url, base).href;
console.log(`\nOps console:   ${base}/\nCustomer chat: ${chat}\n\nWrite in the chat as the customer and watch the console. Press Ctrl+C to stop.`);
if (process.platform === 'darwin' && !process.argv.includes('--no-open')) spawn('open', [`${base}/`, chat]);
