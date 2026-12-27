import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSim } from '../sim/tms-sim.ts';

test('first start as on Render: creates one tenant, registers a routable webhook, and reuses the tenant after a restart', async () => {
  const sim = createSim({ perMinute: 1e9 });
  let tenants = 0;
  const hooks: string[] = [];
  sim.server.prependListener('request', (req) => {
    if (req.url === '/v1/sandbox/tenants') tenants++;
    if (req.url === '/v1/webhooks') { let b = ''; req.on('data', (d) => { b += d; }).on('end', () => hooks.push(JSON.parse(b).url)); }
  });
  const tms = await sim.listen();
  const port = 20_000 + Math.floor(Math.random() * 20_000), base = `http://localhost:${port}`;
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production', PORT: String(port), DB_PATH: join(mkdtempSync(join(tmpdir(), 'ndr-')), 'app.db'), TMS_BASE_URL: `http://localhost:${tms}`, TMS_API_KEY: '', TMS_AUTO_TENANT: '1', TMS_RATE_PER_MIN: '100000', OPS_PASSWORD: 'a+b/c=', WEBHOOK_SECRET: 'x+y/z=', PUBLIC_URL: '', RENDER_EXTERNAL_URL: base, AUTO_CONTACT: '0' };
  delete env.ANTHROPIC_API_KEY;
  try {
    for (let start = 1; start <= 2; start++) {
      const app = spawn(process.execPath, ['src/server.ts'], { env, stdio: 'ignore' });
      try {
        for (let i = 0; ; i++) {
          const up = await fetch(base + '/healthz').then((r) => r.json() as any).catch(() => null);
          if (up?.tms_connected && hooks.length >= start) break;
          assert.ok(i < 100, 'never connected');
          await new Promise((r) => setTimeout(r, 200));
        }
        assert.equal(tenants, 1);
      } finally { const gone = new Promise((r) => app.once('exit', r)); app.kill(); await gone; }
    }
  } finally { sim.server.close(); sim.server.closeAllConnections(); }
  assert.equal(hooks.length, 2);
  for (const h of hooks) assert.match(h, /\/webhooks\/tms\/[0-9a-f]{64}$/);
});
