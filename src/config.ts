import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const env = process.env;
const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));

export const config = {
  port: num(env.PORT, 3000),
  dbPath: env.DB_PATH ?? 'data/app.db',
  /** Render sets RENDER_EXTERNAL_URL by itself. */
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''),
  opsPassword: env.OPS_PASSWORD ?? '',
  /** A second console password that may be published, for a deployment that holds sandbox data only. Empty: off. */
  demoPassword: env.DEMO_PASSWORD ?? '',
  /** Hashed because it goes into a URL path, and hosts generate secrets with slashes in them. */
  webhookSecret: env.WEBHOOK_SECRET ? createHash('sha256').update(env.WEBHOOK_SECRET).digest('hex') : '',
  evalHooks: env.EVAL_HOOKS === '1',
  tms: {
    baseUrl: (env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
    apiKey: env.TMS_API_KEY ?? '',
    /** Without a key: create a sandbox tenant on first start and keep its key in the database. */
    autoTenant: env.TMS_AUTO_TENANT === '1',
    perMinute: num(env.TMS_RATE_PER_MIN, 30),
    timeoutMs: num(env.TMS_TIMEOUT_MS, 8000),
    backoffMs: num(env.TMS_BACKOFF_MS, 300),
    /** How long a customer-facing request waits for a TMS call before the write is parked in the outbox. */
    deadlineMs: num(env.TMS_DEADLINE_MS, 50000),
  },
  llm: {
    enabled: !!env.ANTHROPIC_API_KEY,
    model: env.LLM_MODEL ?? 'claude-haiku-5-5',
    usdPerMTokIn: num(env.LLM_USD_IN, 0.1),
    usdPerMTokOut: num(env.LLM_USD_OUT, 0.5),
  },
  cost: {
    inrPerUsd: num(env.INR_PER_USD, 93),
    /** Published India rate for utility and service messages. Since 1 October 2026 replies inside the 24 h window are charged too. */
    whatsappMessageInr: num(env.WHATSAPP_MESSAGE_INR, 0.145),
  },
  /** Photos and voice notes are deleted after this many days. */
  mediaKeepDays: num(env.MEDIA_KEEP_DAYS, 7),
  autoContact: env.AUTO_CONTACT !== '0',
  autoContactMaxAgeHours: num(env.AUTO_CONTACT_MAX_AGE_H, 12),
  reminderAfterMin: num(env.REMINDER_AFTER_MIN, 120),
  opsAfterReminderMin: num(env.OPS_AFTER_REMINDER_MIN, 120),
  /** From this failed attempt on, a parcel is a last chance: stricter read-back, and a person steps in sooner. */
  lastChanceFrom: num(env.LAST_CHANCE_FROM, 2),
  /** Silence before the reminder, and again before the desk, for a last-chance parcel. */
  lastChanceWaitMin: num(env.LAST_CHANCE_WAIT_MIN, 60),
  quietStart: num(env.QUIET_START, 21),
  quietEnd: num(env.QUIET_END, 8),
};

export type Lang = 'en' | 'hinglish' | 'hi' | 'ta';
export type Action = 'reattempt' | 'address' | 'prepaid' | 'rto';
export interface BrandConfig { tone: 'friendly' | 'formal'; allowed_actions: Action[]; languages: Lang[] }

const brands = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8')) as Record<string, Partial<BrandConfig>>;
export function brandConfig(brand: string): BrandConfig {
  return { ...brands.default, ...brands[brand] } as BrandConfig;
}
export const allBrands = brands;
