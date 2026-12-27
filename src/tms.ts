import { config } from './config.ts';
import type { Ndr, Shipment } from './db.ts';
import { log } from './pii.ts';

export class TmsError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
  /** The TMS understood the request and said no. Retrying cannot help. */
  get permanent() { return this.status >= 400 && this.status < 500 && this.status !== 429 && this.status !== 408; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sliding-window limiter. Background work may only use part of the window, so customers never wait behind polling. */
class Limiter {
  private sent: number[] = [];
  private blockedUntil = 0;
  private perMinute: number;
  constructor(perMinute: number) { this.perMinute = perMinute; }
  penalise(ms: number) { this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms); }
  async take(background: boolean, deadline: number) {
    const cap = background ? Math.max(1, Math.floor(this.perMinute * 0.5)) : this.perMinute;
    for (;;) {
      const now = Date.now();
      while (this.sent.length && this.sent[0]! <= now - 60_000) this.sent.shift();
      let wait = this.blockedUntil - now;
      if (this.sent.length >= cap) wait = Math.max(wait, this.sent[this.sent.length - cap]! + 60_050 - now);
      if (wait <= 0) { this.sent.push(now); return; }
      if (now + wait > deadline) throw new TmsError(429, 'LOCAL_RATE_LIMIT', 'No TMS capacity before the deadline');
      await sleep(Math.min(wait, 1000));
    }
  }
}
const limiters = new Map<string, Limiter>();

export interface CallInfo { attempts: number; replay: boolean }
interface Opts { background?: boolean; idemKey?: string; deadlineMs?: number; onRetry?: (attempt: number, why: string) => void }

export class Tms {
  private key: string; private limiter: Limiter;
  constructor(apiKey: string) {
    this.key = apiKey;
    if (!limiters.has(apiKey)) limiters.set(apiKey, new Limiter(config.tms.perMinute));
    this.limiter = limiters.get(apiKey)!;
  }

  async call<T>(method: string, path: string, body?: unknown, o: Opts = {}): Promise<{ data: T; info: CallInfo }> {
    const deadline = Date.now() + (o.deadlineMs ?? (o.background ? 180_000 : config.tms.deadlineMs));
    let last = new TmsError(0, 'NO_ATTEMPT', 'not attempted');
    for (let attempt = 1; ; attempt++) {
      await this.limiter.take(!!o.background, deadline);
      let wait = Math.min(8000, config.tms.backoffMs * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2);
      try {
        const res = await fetch(config.tms.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.key}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            ...(o.idemKey ? { 'idempotency-key': o.idemKey } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(config.tms.timeoutMs),
        });
        const text = await res.text();
        let json: any;
        try { json = JSON.parse(text); } catch { throw new TmsError(res.ok ? 502 : res.status, 'BAD_BODY', 'TMS returned a body that is not JSON'); }
        if (res.ok) return { data: json as T, info: { attempts: attempt, replay: res.headers.get('idempotent-replay') === 'true' } };
        last = new TmsError(res.status, json?.error?.code ?? 'HTTP_' + res.status, json?.error?.message ?? res.statusText);
        if (res.status === 429) {
          wait = Math.max(1, Number(res.headers.get('retry-after')) || 5) * 1000 + 250;
          this.limiter.penalise(wait);
        }
      } catch (e) {
        last = e instanceof TmsError ? e : new TmsError(0, 'NETWORK', (e as Error).name === 'TimeoutError' ? 'timed out' : 'connection lost');
      }
      if (last.permanent) throw last;
      // A write without an idempotency key must never be repeated: the first try may have worked.
      if (method !== 'GET' && !o.idemKey) throw last;
      if (Date.now() + wait > deadline) throw last;
      o.onRetry?.(attempt, last.code);
      log('warn', 'tms retry', { method, path: path.split('?')[0], attempt, code: last.code });
      await sleep(wait);
    }
  }

  listNdr = (status: 'open' | 'closed', page: number, background = true) =>
    this.call<{ data: Ndr[]; page: number; total: number; next_page: number | null }>('GET', `/v1/ndr?status=${status}&page=${page}&per_page=50`, undefined, { background }).then((r) => r.data);
  /** Walks every page. */
  async *allNdr(status: 'open' | 'closed' = 'open', from = 1) {
    for (let page: number | null = from; page; ) {
      const r = await this.listNdr(status, page);
      yield r;
      page = r.next_page;
    }
  }
  ndrByAwb = (awb: string) => this.call<{ data: Ndr[] }>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`).then((r) => r.data.data[0] ?? null);
  shipment = (awb: string) => this.call<Shipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`).then((r) => r.data);
  registerWebhook = (url: string) => this.call('POST', '/v1/webhooks', { url }, { idemKey: 'webhook:' + url, background: true });
  write = (awb: string, path: string, body: unknown, o: Opts & { idemKey: string }) =>
    this.call<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${path}`, body, o);

  private static pins = new Map<string, { at: number; v: { valid: boolean; serviceable: boolean } }>();
  async pincode(pin: string) {
    const hit = Tms.pins.get(pin);
    if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.v;
    const v = (await this.call<{ valid: boolean; serviceable: boolean }>('GET', `/v1/pincodes/${pin}`)).data;
    Tms.pins.set(pin, { at: Date.now(), v });
    return v;
  }
}
