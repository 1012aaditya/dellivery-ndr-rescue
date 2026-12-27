import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config, type Lang } from './config.ts';
import { clock, type Slot } from './time.ts';

if (config.dbPath !== ':memory:') mkdirSync(dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY, api_key TEXT NOT NULL, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shipments(
  tenant TEXT, awb TEXT, ndr_id TEXT, brand TEXT, reason TEXT, city TEXT, attempted_at TEXT, phone_hash TEXT,
  ndr TEXT NOT NULL, ship TEXT, ship_at INTEGER, opted_out INTEGER DEFAULT 0, seen_at INTEGER,
  PRIMARY KEY(tenant, awb));
CREATE TABLE IF NOT EXISTS conversations(
  id TEXT PRIMARY KEY, token TEXT UNIQUE, tenant TEXT, awb TEXT, source TEXT, lang TEXT, status TEXT, outcome TEXT,
  needs TEXT, state TEXT, created_at INTEGER, last_in INTEGER, last_out INTEGER, reminded_at INTEGER, resolved_at INTEGER);
CREATE INDEX IF NOT EXISTS conv_awb ON conversations(tenant, awb);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, conv TEXT, author TEXT, text TEXT, at INTEGER, client_id TEXT, UNIQUE(conv, client_id));
CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, conv TEXT, msg INTEGER, kind TEXT, mime TEXT, bytes BLOB, at INTEGER);
CREATE INDEX IF NOT EXISTS media_conv ON media(conv);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, tenant TEXT, awb TEXT, conv TEXT, at INTEGER, type TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS ev_awb ON events(tenant, awb);
CREATE TABLE IF NOT EXISTS writes(
  id INTEGER PRIMARY KEY, tenant TEXT, awb TEXT, conv TEXT, action TEXT, body TEXT, idem_key TEXT UNIQUE,
  status TEXT, attempts INTEGER DEFAULT 0, error TEXT, response TEXT, created_at INTEGER, done_at INTEGER, next_at INTEGER);
CREATE TABLE IF NOT EXISTS optouts(tenant TEXT, phone_hash TEXT, at INTEGER, PRIMARY KEY(tenant, phone_hash));
CREATE TABLE IF NOT EXISTS llm_usage(id INTEGER PRIMARY KEY, conv TEXT, at INTEGER, model TEXT, tok_in INTEGER, tok_out INTEGER, usd REAL, ms INTEGER, ok INTEGER);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
`);

type Row = Record<string, any>;
export const all = <T = Row>(sql: string, ...p: SQLInputValue[]) => db.prepare(sql).all(...p) as T[];
export const get = <T = Row>(sql: string, ...p: SQLInputValue[]) => db.prepare(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: SQLInputValue[]) => db.prepare(sql).run(...p);
export const id = (prefix: string, bytes = 9) => prefix + randomBytes(bytes).toString('base64url');
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface Address { line1: string; landmark?: string | null; city: string; pincode: string }
export interface Ndr {
  ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark: string; attempt_no: number; attempted_at: string;
  payment_mode: string; cod_amount: number; customer: { name: string; phone: string; preferred_language: string | null };
  address: Address; items: { sku: string; name: string; qty: number }[]; status?: string;
}
export interface Shipment {
  awb: string; status: string; payment_mode: string; address: Address; next_attempt: { date: string; slot: Slot } | null;
  opted_out: boolean; payment_link?: string | null; timeline?: { at: string; event: string; detail: string }[];
}
export type ConvStatus = 'active' | 'needs_ops' | 'human' | 'resolved' | 'closed' | 'opted_out';
export interface Draft { address?: Partial<Address> & { digipin?: string }; date?: string; slot?: Slot; prepaid?: boolean; rto?: string }
export interface State {
  stage: 'open' | 'confirm' | 'done';
  ask?: 'address' | 'landmark' | 'pincode' | 'slot' | 'day' | 'time' | 'change' | 'choice';
  draft: Draft;
  misses: number;
  noLandmark?: boolean;
  /** A second number for the courier. It goes to the TMS with the booking. */
  contact?: string;
  /** The customer said there is no second number, so we do not ask again. */
  noContact?: boolean;
  /** Set once we asked for a landmark after the booking of a last-chance parcel. */
  nudged?: boolean;
  /** Set once the customer was asked about the address the courier could not find. */
  addressChecked?: boolean;
  /** Proposals the customer has confirmed so far; used to tell a new request from a repeated "yes". */
  commits: number;
}
export interface Conv {
  id: string; token: string; tenant: string; awb: string; source: 'live' | 'eval'; lang: Lang; status: ConvStatus;
  outcome: string | null; needs: string | null; state: State; created_at: number; last_in: number | null;
  last_out: number | null; reminded_at: number | null; resolved_at: number | null;
}

export function upsertShipment(tenant: string, n: Ndr): boolean {
  const had = get('SELECT ndr_id FROM shipments WHERE tenant=? AND awb=?', tenant, n.awb);
  run(
    `INSERT INTO shipments(tenant,awb,ndr_id,brand,reason,city,attempted_at,phone_hash,ndr,seen_at) VALUES(?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant,awb) DO UPDATE SET ndr_id=excluded.ndr_id, reason=excluded.reason, attempted_at=excluded.attempted_at, ndr=excluded.ndr`,
    tenant, n.awb, n.ndr_id, n.brand, n.reason_code, n.address.city, n.attempted_at, sha('phone:' + n.customer.phone), JSON.stringify(n), clock.now(),
  );
  if (!had || had.ndr_id !== n.ndr_id) {
    event(tenant, n.awb, null, 'ndr_received', { reason: n.reason_code, remark: n.courier_remark, attempt_no: n.attempt_no, attempted_at: n.attempted_at });
    return true;
  }
  return false;
}
export const ndrOf = (tenant: string, awb: string): Ndr => JSON.parse(get('SELECT ndr FROM shipments WHERE tenant=? AND awb=?', tenant, awb)!.ndr);
export function saveShip(tenant: string, awb: string, patch: Partial<Shipment>) {
  const r = get('SELECT ship FROM shipments WHERE tenant=? AND awb=?', tenant, awb);
  const ship = { ...(r?.ship ? JSON.parse(r.ship) : {}), ...patch };
  run('UPDATE shipments SET ship=?, ship_at=?, opted_out=max(opted_out, ?) WHERE tenant=? AND awb=?', JSON.stringify(ship), clock.now(), ship.opted_out ? 1 : 0, tenant, awb);
}
export const shipOf = (tenant: string, awb: string): Shipment | null => {
  const r = get('SELECT ship FROM shipments WHERE tenant=? AND awb=?', tenant, awb);
  return r?.ship ? JSON.parse(r.ship) : null;
};
export function event(tenant: string, awb: string, conv: string | null, type: string, detail: unknown = {}) {
  run('INSERT INTO events(tenant,awb,conv,at,type,detail) VALUES(?,?,?,?,?,?)', tenant, awb, conv, clock.now(), type, JSON.stringify(detail));
}
const hydrate = (r?: Row): Conv | undefined => r && ({ ...r, state: JSON.parse(r.state) } as Conv);
export const convById = (cid: string) => hydrate(get('SELECT * FROM conversations WHERE id=?', cid));
export const convByToken = (t: string) => hydrate(get('SELECT * FROM conversations WHERE token=?', t));
export function saveConv(c: Conv) {
  run(
    'UPDATE conversations SET lang=?,status=?,outcome=?,needs=?,state=?,last_in=?,last_out=?,reminded_at=?,resolved_at=? WHERE id=?',
    c.lang, c.status, c.outcome, c.needs, JSON.stringify(c.state), c.last_in, c.last_out, c.reminded_at, c.resolved_at, c.id,
  );
}
export const messagesOf = (cid: string) => all<{ id: number; author: string; text: string; at: number }>('SELECT id,author,text,at FROM messages WHERE conv=? ORDER BY id', cid);

const locks = new Map<string, Promise<unknown>>();
/** Runs `fn` after every earlier call with the same key has finished. */
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = next.catch(() => {});
  locks.set(key, tail);
  tail.then(() => locks.get(key) === tail && locks.delete(key));
  return next;
}
