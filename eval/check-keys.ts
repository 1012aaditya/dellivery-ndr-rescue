/**
 * npm run check-keys: tries the keys in .env (or the shell) and says in plain words if they work.
 * It only reads from the TMS. The Claude check is one tiny request without any customer data. No key is printed.
 */
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../src/config.ts';

let bad = false;
const say = (ok: boolean, what: string) => { if (!ok) bad = true; console.log(`${ok ? 'OK  ' : 'FAIL'}  ${what}`); };

if (!config.tms.apiKey) console.log(`--    TMS_API_KEY is empty. ${config.tms.autoTenant ? 'The app will create its own sandbox tenant.' : 'The console will stay empty. The test hooks still work, because each call brings its own key.'}`);
else {
  try {
    const r = await fetch(`${config.tms.baseUrl}/v1/ndr?status=open&page=1&per_page=1`, { headers: { authorization: `Bearer ${config.tms.apiKey}` }, signal: AbortSignal.timeout(15_000) });
    const b = (await r.json().catch(() => ({}))) as { total?: number };
    say(r.ok, r.ok ? `TMS key works: ${b.total} open NDRs at ${config.tms.baseUrl}`
      : r.status === 401 || r.status === 403 ? 'The TMS refused TMS_API_KEY'
      : `The TMS answered HTTP ${r.status}. The sandbox fails now and then, so try again`);
  } catch { say(false, `No answer from the TMS at ${config.tms.baseUrl}`); }
}

if (!config.llm.enabled) console.log('--    ANTHROPIC_API_KEY is empty. The agent runs on its rules alone, which is fine.');
else {
  const model = config.llm.model;
  try {
    await new Anthropic({ timeout: 20_000, maxRetries: 1 }).messages.create({ model, max_tokens: 500, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Reply with OK.' }] });
    say(true, `Claude key works with ${model}`);
  } catch (e) {
    say(false, e instanceof Anthropic.AuthenticationError ? 'Claude refused ANTHROPIC_API_KEY. Copy it again, or create a new one'
      : e instanceof Anthropic.NotFoundError ? `Claude does not know the model ${model}, or this key may not use it`
      : e instanceof Anthropic.RateLimitError ? 'The Claude key is over its rate limit. Try again in a minute'
      : e instanceof Anthropic.APIConnectionError ? 'No connection to the Claude API'
      : e instanceof Anthropic.APIError ? `Claude answered HTTP ${e.status}: ${e.message}`
      : (e as Error).message);
  }
}
process.exitCode = bad ? 1 : 0;
