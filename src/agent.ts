import { brandConfig, config, type Action, type Lang } from './config.ts';
import { all, convById, event, get, id, messagesOf, ndrOf, run, saveConv, saveShip, sha, shipOf, upsertShipment, withLock, type Address, type Conv, type Draft, type Ndr, type State } from './db.ts';
import { CITY_BY_PREFIX, NO_LANDMARK, hasLandmarkCue, isPlace, looksLikeAddress, mergeLine1, parseAddress, type AddrParts } from './address.ts';
import { classify } from './llm.ts';
import { cleanSign, saveMedia, type Media } from './media.ts';
import { isScheduling, understand, type Nlu } from './nlu.ts';
import { addressText, opening, proposal, say, vars, whenText, type Key, dayName, slotName } from './templates.ts';
import { checkSlot, clock, isoDay, nextValid } from './time.ts';
import { tmsFor, writeBack, type WriteAction, type WriteResult } from './writes.ts';
import { findPhone, log } from './pii.ts';
import { codeIn, encode, farFrom, findCode, withCode, withoutCode } from './digipin.ts';

const TAMIL_CITIES = ['Chennai', 'Coimbatore'];
const HINDI_CITIES = ['Delhi', 'Lucknow', 'Patna', 'Jaipur', 'Mumbai'];

/** The kick-off call is the source for the city defaults: Hinglish in the north, Tamil in Tamil Nadu. */
export function firstLanguage(n: Ndr): Lang {
  const allowed = brandConfig(n.brand).languages;
  const p = n.customer.preferred_language;
  const guess: Lang = p === 'ta' || p === 'hi' || p === 'en' || p === 'hinglish' ? p : TAMIL_CITIES.includes(n.address.city) ? 'ta' : HINDI_CITIES.includes(n.address.city) ? 'hinglish' : 'en';
  return allowed.includes(guess) ? guess : allowed[0]!;
}

function post(c: Conv, author: 'agent' | 'ops' | 'customer', text: string, clientId: string | null = null) {
  run('INSERT INTO messages(conv,author,text,at,client_id) VALUES(?,?,?,?,?)', c.id, author, text, clock.now(), clientId);
  if (author === 'customer') c.last_in = clock.now(); else c.last_out = clock.now();
}
const isOptedOut = (c: { tenant: string; awb: string; source: string }) => {
  const s = get('SELECT phone_hash, opted_out FROM shipments WHERE tenant=? AND awb=?', c.tenant, c.awb);
  if (s?.opted_out) return true;
  // Every NDR made by the sandbox shares one phone number, so the test hook opts out per shipment. Live traffic opts out per phone.
  return c.source !== 'eval' && !!get('SELECT 1 FROM optouts WHERE tenant=? AND phone_hash=?', c.tenant, s?.phone_hash);
};
export { isOptedOut };

export async function startConversation(tenant: string, awb: string, source: Conv['source'], opts: { refresh?: boolean } = {}): Promise<{ conv: Conv; messages: string[] } | { error: string }> {
  return withLock(`start:${tenant}:${awb}`, async () => {
    if (opts.refresh) {
      const tms = tmsFor(tenant);
      const [n, ship] = await Promise.all([tms.ndrByAwb(awb), tms.shipment(awb)]);
      if (!n) return { error: 'no NDR for this AWB' };
      upsertShipment(tenant, n);
      saveShip(tenant, awb, ship);
    }
    const n = ndrOf(tenant, awb);
    const prev = get('SELECT id FROM conversations WHERE tenant=? AND awb=? ORDER BY created_at DESC, rowid DESC', tenant, awb);
    if (prev) {
      const p = convById(prev.id)!;
      // Starting twice must not greet the customer twice.
      if (p.status === 'active' && !p.last_in) return { conv: p, messages: messagesOf(p.id).filter((m) => m.author === 'agent').map((m) => m.text) };
    }
    const lang = firstLanguage(n);
    const c: Conv = {
      id: id('conv_'), token: id('', 18), tenant, awb, source, lang, status: 'active', outcome: null, needs: null,
      state: { stage: 'open', draft: {}, misses: 0, commits: 0 }, created_at: clock.now(), last_in: null, last_out: null, reminded_at: null, resolved_at: null,
    };
    const blocked = isOptedOut({ tenant, awb, source });
    if (blocked) c.status = 'opted_out';
    run('INSERT INTO conversations(id,token,tenant,awb,source,lang,status,state,created_at) VALUES(?,?,?,?,?,?,?,?,?)', c.id, c.token, tenant, awb, source, lang, c.status, JSON.stringify(c.state), c.created_at);
    if (blocked) {
      event(tenant, awb, c.id, 'contact_blocked', { why: 'customer opted out' });
      return { conv: c, messages: [] };
    }
    const text = opening(lang, n, brandConfig(n.brand).tone);
    post(c, 'agent', text);
    saveConv(c);
    event(tenant, awb, c.id, 'conversation_started', { reason: n.reason_code, lang });
    return { conv: c, messages: [text] };
  });
}

/**
 * Handles one customer message completely, including any TMS write, and returns the agent's replies.
 * `media` is a photo (text = the words on the sign) or a voice note (text = what was said, empty if nobody could read it).
 * `typed` says the customer wrote or changed that text, so a sign that reads STOP is not an opt-out but a typed STOP is.
 */
export function handleMessage(convId: string, text: string, clientId: string | null = null, media?: Media & { typed: boolean }): Promise<string[]> {
  return withLock(convId, async () => {
    const c = convById(convId);
    if (!c) throw new Error('unknown conversation');
    if (clientId && get('SELECT 1 FROM messages WHERE conv=? AND client_id=?', convId, clientId)) return [];
    const full = text.slice(0, 2000).trim();
    const sign = media?.kind === 'photo' && !(media.typed && understand(full).optOut);
    const body = sign ? cleanSign(full) : full;
    if (!body && !media) return [];
    // Nothing more is kept from a customer who opted out.
    if (media && c.status === 'opted_out') return [];
    const lastAgent = messagesOf(c.id).filter((m) => m.author === 'agent').at(-1)?.text ?? '';
    post(c, 'customer', body, clientId);
    if (media) saveMedia(c, get('SELECT max(id) id FROM messages WHERE conv=?', c.id)!.id, media);
    event(c.tenant, c.awb, c.id, 'customer_message', { chars: body.length, sent: media && (media.kind === 'photo' ? 'photo' : 'voice note') });
    if (c.status === 'opted_out') { saveConv(c); return []; }
    // The desk only had this one because the customer was silent. They are back, so the agent continues.
    if (c.status === 'needs_ops' && (c.needs === SILENT || c.needs === SILENT_LAST)) { c.status = 'active'; c.needs = null; }
    let replies: string[];
    try {
      replies = sign ? fromPhoto(c, body) : body ? await respond(c, body, lastAgent) : unheard(c);
    } catch (e) {
      log('error', 'agent failed', { conv: c.id, error: (e as Error).message });
      flag(c, 'agent error');
      replies = [say(c.lang, 'failed')];
    }
    replies = replies.filter(Boolean);
    for (const r of replies) post(c, 'agent', r);
    saveConv(c);
    return replies;
  });
}

/** The customer tapped "share my location". Only the code is kept: the coordinates are not stored or logged. */
export const handleLocation = (convId: string, lat: number, lon: number, clientId: string | null = null): Promise<string[]> => withLock(convId, async () => {
  const c = convById(convId)!;
  const code = encode(lat, lon);
  if (c.status === 'opted_out' || (clientId && get('SELECT 1 FROM messages WHERE conv=? AND client_id=?', convId, clientId))) return [];
  const n = ndrOf(c.tenant, c.awb);
  const city = c.state.draft.address?.city ?? current(c, n).city;
  const far = !code || farFrom(city, lat, lon);
  post(c, 'customer', far ? '📍' : `📍 ${code}`, clientId);
  event(c.tenant, c.awb, c.id, 'location_shared', { used: !far });
  if (c.status === 'needs_ops' && (c.needs === SILENT || c.needs === SILENT_LAST)) { c.status = 'active'; c.needs = null; }
  let replies: string[];
  if (c.status === 'human') replies = [];
  else if (c.outcome === 'rto') replies = [say(c.lang, 'doneRto', vars(n))];
  else if (!allowed(n, 'address')) { flag(c, 'brand does not allow address changes on chat'); replies = [say(c.lang, 'notAllowed')]; }
  else if (far) replies = [say(c.lang, 'locationFar', { city })];
  else {
    if (c.status === 'closed') { c.status = 'active'; c.needs = null; }
    delete c.state.draft.rto;
    (c.state.draft.address ??= {}).digipin = code;
    c.state.misses = 0;
    replies = next(c, n, [say(c.lang, 'locationRead', { v: code })]);
  }
  for (const r of replies) post(c, 'agent', r);
  saveConv(c);
  return replies;
});

function flag(c: Conv, why: string) {
  if (c.status !== 'human') c.status = 'needs_ops';
  c.needs = why;
  event(c.tenant, c.awb, c.id, 'handed_to_ops', { why });
}
const UNHEARD = 'voice note to listen to';
const SILENT = 'no reply after reminder';
const SILENT_LAST = 'last chance and no reply: please call';
export const lastChance = (n: Ndr) => n.attempt_no >= config.lastChanceFrom;
const close = (c: Conv, why: string) => { c.status = 'closed'; c.needs = why; event(c.tenant, c.awb, c.id, 'closed_politely', { why }); };

/** The words on a gate or street sign become the landmark. They skip the NLU and the LLM: a sign is an address, not a request. */
function fromPhoto(c: Conv, sign: string): string[] {
  if (c.status === 'human') return [];
  const n = ndrOf(c.tenant, c.awb);
  const s = c.state, l = c.lang;
  if (c.outcome === 'rto') return [say(l, 'doneRto', vars(n))];
  if (!allowed(n, 'address')) { flag(c, 'brand does not allow address changes on chat'); return [say(l, 'notAllowed')]; }
  if (c.status === 'closed') { c.status = 'active'; c.needs = null; }
  delete s.draft.rto;
  s.draft.address ??= {};
  s.misses = 0;
  if (!sign) { s.stage = 'open'; s.ask = 'landmark'; return [say(l, 'photoNoText')]; }
  s.draft.address.landmark = sign;
  return next(c, n, [say(l, 'photoRead', { v: sign })]);
}

/** A voice note that came without text. Guessing would be worse than waiting, so a person listens to it. */
function unheard(c: Conv): string[] {
  if (c.status === 'human') return [];
  flag(c, UNHEARD);
  return [say(c.lang, 'voiceToDesk')];
}

async function respond(c: Conv, text: string, lastAgent: string): Promise<string[]> {
  const n = ndrOf(c.tenant, c.awb);
  const s = c.state;
  const brand = brandConfig(n.brand);
  // A second number and a location code are taken out first, so neither is read as an address or reaches the LLM.
  const tel = findPhone(text);
  if (tel) text = tel.rest;
  const pin = findCode(text);
  if (pin) text = pin.rest;
  const none = s.stage === 'confirm' && lastChance(n) && NO_CONTACT.test(text);
  if (none) { text = text.replace(NO_CONTACT, ' '); s.noContact = true; }
  const contact = tel && tel.phone !== n.customer.phone.replace(/\D/g, '').slice(-10) ? tel.phone : undefined;
  let u = understand(text);
  // "Call my wife on 98..." answers our question. It does not ask for a person.
  if (contact && s.stage !== 'open') u = { ...u, human: false };

  if (!u.optOut) {
    const addrText = addressLike(text, s, n, u);
    if (!addrText && unsure(u, s)) u = await classify(c, text, u, lastAgent);
  }
  const english = u.lang === 'en' && looksLikeAddress(text) && !/\b(is|the|it|my|please|i|want|wrong|missing|you)\b/i.test(text);
  if (u.lang && !english && brand.languages.includes(u.lang) && u.lang !== c.lang) c.lang = u.lang;
  const l = c.lang;
  const v = vars(n);
  event(c.tenant, c.awb, c.id, 'understood', summary(u));

  // 1. Opt-out always wins, also during a human takeover.
  if (u.optOut) return optOut(c);
  if (c.status === 'human') return [];

  const hasSchedule = !!(u.date || u.slot || u.far);
  const actionable = hasSchedule || u.refuse || u.notOrdered || u.prepaid || u.promise || addressLike(text, s, n, u);

  // 2. Cases that end the conversation or need a person.
  if ((u.abuse || u.annoyed) && !actionable) {
    if (c.status === 'closed') return [];
    if (c.status === 'resolved') return [say(l, 'closeAbuse')];
    s.stage = 'open'; s.draft = {};
    close(c, 'customer upset');
    return [say(l, 'closeAbuse')];
  }
  if (u.wrongNumber) { flag(c, 'wrong number, find another contact'); s.draft = {}; return [say(l, 'wrongNumber')]; }
  if (u.received) { flag(c, 'customer says already delivered'); s.draft = {}; s.stage = 'open'; return [say(l, 'received')]; }
  if (u.quality) { flag(c, 'customer reports a damaged or wrong item'); s.draft = {}; s.stage = 'open'; return [say(l, 'quality')]; }
  if (u.human && !hasSchedule && !u.refuse && !u.prepaid) { flag(c, 'customer asked for a person'); return [say(l, 'human')]; }

  if (c.status === 'closed') { c.status = 'active'; c.needs = null; }
  const pre: string[] = [];
  if (u.abuse) pre.push(say(l, 'sorry'));
  if (u.promise) pre.push(say(l, 'noPromise'));

  // 3. Refusal. It is confirmed before anything is written, because an RTO costs the brand money.
  if (u.refuse || u.notOrdered) {
    if (s.stage === 'confirm' && s.draft.rto) return commit(c, n);
    if (s.stage === 'done' && c.outcome?.includes('rto')) return [say(l, 'doneRto', v)];
    if (!brand.allowed_actions.includes('rto')) { flag(c, 'brand does not allow RTO on chat'); return [say(l, 'notAllowed')]; }
    s.draft = { rto: u.notOrdered ? 'not_ordered' : 'refused' };
    return propose(c, n, pre);
  }

  // 4. New details: address, payment, slot.
  if (contact) { s.contact = contact; event(c.tenant, c.awb, c.id, 'backup_contact', {}); }
  if (s.nudged && s.stage === 'done' && (u.noLandmark || (u.no && u.words <= 3)) && !u.date && !u.slot) return [say(l, 'thanks')];
  const before = JSON.stringify(s.draft);
  const wasConfirming = s.stage === 'confirm';
  if (u.addressOk) s.addressChecked = true;
  const problem = await collect(c, n, text, u);
  if (pin && !problem.stop && allowed(n, 'address')) (s.draft.address ??= {}).digipin = pin.code;
  if (problem.stop) return join(pre, problem.lines);
  if (JSON.stringify(s.draft) !== before) {
    delete s.draft.rto;
    s.misses = 0;
    return next(c, n, [...pre, ...problem.lines]);
  }

  // 5. Answers to our question.
  if (u.addressOk && s.draft.address && !Object.keys(s.draft.address).length) delete s.draft.address;
  if (wasConfirming) {
    if (u.promise) return join(pre, [readBack(c, n)]);
    if (u.yes && !u.question) return commit(c, n);
    if (u.no) {
      const wasRto = !!s.draft.rto;
      s.stage = 'open';
      s.draft = {};
      if (wasRto) { s.ask = 'slot'; return [say(l, 'askSlot')]; }
      s.ask = 'change';
      return [say(l, 'whatChange')];
    }
  }
  // The customer stands by the address on file after we asked about it: go on with the slot they gave.
  if (s.ask === 'landmark' && s.addressChecked && !s.draft.address && s.draft.date && (u.addressOk || u.yes) && !u.question) return next(c, n, pre);
  if (none && !u.question) return [pending(c, n)];
  if (contact && !u.question) {
    const saved = say(l, 'contactSaved', { v: contact.slice(-4) });
    const booked = shipOf(c.tenant, c.awb)?.next_attempt;
    if (s.stage !== 'done') return [`${saved}\n${pending(c, n)}`];
    // The booking stays the same. Only its note changes, so that the courier sees the number.
    if (booked) {
      const r = await writeBack(c.tenant, c.awb, c.id, 'reattempt', { date: booked.date, slot: booked.slot, note: note(c) }, true);
      if (r.state === 'rejected') { flag(c, 'backup number is not in the TMS, tell the courier'); }
    }
    return [saved];
  }
  if (u.promise) return join(pre, [say(l, 'whichOne')]);
  if (u.question) return [answer(c, n, u.question), ...(s.stage === 'done' ? [] : [pending(c, n)])];
  if (s.stage === 'done') {
    if (u.thanks || u.yes) return [say(l, 'thanks')];
  } else {
    if (u.addressIssue) { s.ask = 'address'; s.draft.address ??= {}; return [say(l, 'askAddress')]; }
    if (u.addressOk || u.wants || u.cash || (u.yes && n.reason_code !== 'COD_NOT_READY')) {
      if (n.reason_code === 'ADDRESS_ISSUE' && !u.addressOk && !c.outcome) return [pending(c, n)];
      s.ask = 'slot';
      return [say(l, 'askSlot')];
    }
    if (u.no && s.stage === 'open' && s.ask !== 'change' && u.words <= 3) { s.draft = { rto: 'refused' }; return propose(c, n, pre); }
    if (u.thanks || u.yes) return [pending(c, n)];
  }

  // 6. An excuse needs an answer, not a lecture. Then off topic or not understood.
  if ((u.excuse || u.gripe) && !u.question && s.stage !== 'done' && s.misses === 0) { s.misses++; return [`${say(l, u.gripe ? 'sorry' : 'noWorry')} ${pending(c, n)}`]; }
  if (++s.misses >= 3) { flag(c, 'agent could not understand'); return [say(l, 'toOps')]; }
  return [`${say(l, 'redirect', v)} ${s.stage === 'done' ? '' : pending(c, n)}`.trim()];
}

const summary = (u: Nlu) => Object.fromEntries(Object.entries(u).filter(([k, v]) => v && k !== 'words'));
const join = (pre: string[], lines: string[]) => [[...pre, ...lines].filter(Boolean).join('\n')];

/** True when the rules found nothing, or found signals that contradict each other. */
function unsure(u: Nlu, s: State): boolean {
  if (u.received || u.wrongNumber || u.quality) return false;
  const sched = !!(u.date || u.slot);
  if ((u.refuse || u.notOrdered) && (sched || u.wants || u.prepaid || (s.stage === 'confirm' && u.yes && !s.draft.rto))) return true;
  if (u.yes && u.no) return true;
  const clear = u.refuse || u.notOrdered || u.prepaid || u.promise || u.human || u.abuse || u.annoyed || u.addressIssue || u.question || u.thanks || u.wants || u.cash || u.far || (u.date && u.slot);
  if (clear) return false;
  if (sched) return u.words > 6;
  return !((u.yes || u.no) && u.words <= 4);
}

function addressLike(text: string, s: State, n: Ndr, u: Nlu): boolean {
  const flow = (n.reason_code === 'ADDRESS_ISSUE' && s.stage !== 'done') || !!s.draft.address || ['address', 'landmark', 'pincode'].includes(s.ask ?? '') || u.addressIssue;
  if (s.ask === 'pincode' && /\d{3}/.test(text)) return true;
  if (s.ask === 'landmark' && s.stage === 'open') return u.noLandmark || (u.no && u.words <= 2) || (!u.question && !u.refuse && !u.notOrdered && !u.promise && !u.human && !u.abuse && !(u.date || u.slot) && !(u.yes && u.words <= 5) && u.words <= 12);
  // The answer to our question about a landmark, which comes after the booking of a last-chance parcel.
  if (s.nudged && s.stage === 'done' && u.words <= 8 && isPlace(text) && !(u.question || u.refuse || u.notOrdered || u.promise || u.human || u.abuse || u.received || u.wrongNumber || u.quality || u.date || u.slot)) return true;
  const p = parseAddress(text, { expectPin: false, isNoise: isScheduling });
  if (p.pincode) return true;
  // "Near the water tank, opposite Shiv temple" is a landmark at any point, also after the booking. "Call me when you are near" is not.
  const clue = !!p.landmark && !p.line1 && /\p{L}{3,}\s+\p{L}{3,}/u.test(p.landmark) && !/schedule|time/i.test(p.landmark) && !(u.question || u.refuse || u.notOrdered || u.promise || u.human || u.abuse || u.received || u.wrongNumber || u.quality);
  if (!flow) return clue || (looksLikeAddress(text) && /\d/.test(text) && text.includes(','));
  return !!p.badPincode || (looksLikeAddress(text) && /\d/.test(text)) || hasLandmarkCue(text) || (s.ask === 'address' && /\d/.test(text) && text.includes(','));
}

const current = (c: Conv, n: Ndr): Address => shipOf(c.tenant, c.awb)?.address ?? n.address;
const allowed = (n: Ndr, a: Action) => brandConfig(n.brand).allowed_actions.includes(a);

/** Moves whatever this message contains into the draft. `stop` means a question or problem already answers the customer. */
async function collect(c: Conv, n: Ndr, text: string, u: Nlu): Promise<{ stop?: boolean; lines: string[] }> {
  const s = c.state, l = c.lang, d = s.draft;
  const lines: string[] = [];

  if (addressLike(text, s, n, u)) {
    if (!allowed(n, 'address')) { flag(c, 'brand does not allow address changes on chat'); return { stop: true, lines: [say(l, 'notAllowed')] }; }
    if (s.ask === 'landmark' && (u.noLandmark || (u.no && u.words <= 2))) { s.noLandmark = true; (d.address ??= {}).landmark = ''; }
    else {
      const p: AddrParts = parseAddress(text, { expectPin: s.ask === 'pincode', isNoise: isScheduling });
      const a = (d.address ??= {});
      // "Blue gate next to Shiv temple" answers the landmark question as a whole.
      if ((s.ask === 'landmark' || (s.nudged && s.stage === 'done')) && p.line1 && !looksLikeAddress(p.line1) && !/\d/.test(text)) { p.landmark = p.landmark ? text.slice(0, 80).trim() : p.line1; delete p.line1; }
      // While we wait for a pincode, stray words around the number are not a new address.
      if ((p.pincode || p.badPincode) && p.line1 && a.line1 && !looksLikeAddress(p.line1) && !/\d/.test(p.line1)) delete p.line1;
      if (p.line1) a.line1 = mergeLine1(p.line1, a.line1 ?? current(c, n).line1);
      if (p.landmark) a.landmark = p.landmark;
      else if (NO_LANDMARK.test(text)) a.landmark = '';
      if (p.city) a.city = p.city;
      const pin = p.pincode ?? p.badPincode;
      if (pin) {
        delete a.pincode;
        const chk = p.badPincode ? { valid: false, serviceable: false } : await tmsFor(c.tenant).pincode(pin).catch(() => null);
        event(c.tenant, c.awb, c.id, 'pincode_checked', { pincode: pin, valid: chk?.valid ?? 'unknown', serviceable: chk?.serviceable ?? 'unknown' });
        if (chk && !chk.serviceable) {
          s.ask = 'pincode'; s.stage = 'open';
          if (u.date) d.date = u.date;
          if (u.slot) d.slot = u.slot;
          return { stop: true, lines: [say(l, chk.valid ? 'notServiceable' : 'badPincode', { pin })] };
        }
        a.pincode = pin;
        if (!p.city) a.city = CITY_BY_PREFIX[pin.slice(0, 3)] ?? current(c, n).city;
      }
    }
  }

  if (u.prepaid && !d.prepaid && !/^PREPAID/.test(shipOf(c.tenant, c.awb)?.payment_mode ?? '')) {
    if (!allowed(n, 'prepaid')) { flag(c, 'brand does not allow prepaid on chat'); return { stop: true, lines: [say(l, 'notAllowed')] }; }
    d.prepaid = true;
  }
  if (u.cash && d.prepaid) delete d.prepaid;

  if (u.far && !u.date) { delete d.date; if (u.slot) d.slot = u.slot; s.ask = 'slot'; s.stage = 'open'; return { stop: true, lines: [say(l, 'too_far'), say(l, d.slot ? 'askDay' : 'askSlot', { slot: d.slot ? slotName(l, d.slot) : '' })] }; }
  if (u.date || u.slot || u.anyTime || u.soon) {
    const booked = s.stage === 'done' ? shipOf(c.tenant, c.awb)?.next_attempt : null;
    let date = u.date ?? d.date ?? (booked && !checkSlot(booked.date, u.slot) ? booked.date : undefined);
    if (!date && u.soon) date = nextValid(isoDay(1)) ?? undefined;
    let slot = u.slot ?? d.slot ?? booked?.slot;
    if (!slot && u.anyTime) slot = 'morning';
    if (date) {
      const bad = checkSlot(date, slot);
      if (bad === 'sunday') { lines.push(say(l, 'sunday')); date = nextValid(date) ?? undefined; }
      else if (bad) {
        delete d.date;
        if (bad === 'too_far' && slot) d.slot = slot; else delete d.slot;
        s.ask = 'slot'; s.stage = 'open';
        return { stop: true, lines: [say(l, bad), d.slot ? say(l, 'askDay', { slot: slotName(l, d.slot) }) : say(l, 'askSlot')] };
      }
    }
    if (booked && date === booked.date && slot === booked.slot) return { stop: true, lines: [say(l, 'statusBooked', { v: whenText(l, date, slot) })] };
    if (date) d.date = date; else delete d.date;
    if (slot) d.slot = slot;
  }
  return { lines };
}

/** Asks for the next missing detail, or reads everything back for a yes. */
function next(c: Conv, n: Ndr, pre: string[]): string[] {
  const s = c.state, l = c.lang, d = s.draft, cur = current(c, n);
  s.stage = 'open';
  // "No landmark" and nothing else new: the address on file stays, so there is nothing to write.
  if (s.addressChecked && d.address && !d.address.digipin && !d.address.line1 && !d.address.pincode && d.address.landmark === '') delete d.address;
  // A slot alone would send the courier back to the address they could not find.
  if (n.reason_code === 'ADDRESS_ISSUE' && d.date && !d.address && !s.addressChecked && !c.outcome?.includes('address')) {
    s.addressChecked = true; s.ask = 'landmark'; s.noLandmark = true;
    return join(pre, [say(l, 'checkAddress', { v: addressText(cur, l) })]);
  }
  if (d.address) {
    const a = d.address;
    // A location code is enough to go on. The landmark we already hold stays with it, and an old code stays with the same address.
    if (a.digipin && !a.line1) a.landmark ??= withoutCode(cur.landmark);
    else if (!a.digipin && !a.line1 && !a.pincode && a.landmark !== undefined) a.digipin = codeIn(cur.landmark);
    if (!a.line1 && !a.pincode && a.landmark === undefined) { s.ask = 'address'; return join(pre, [say(l, 'askAddress')]); }
    const newLine = !!a.line1;
    if (!a.pincode && (newLine || /pincode/i.test(n.courier_remark))) { s.ask = 'pincode'; return join(pre, [say(l, 'askPincode')]); }
    if (a.landmark === undefined && !s.noLandmark) { s.ask = 'landmark'; s.noLandmark = true; return join(pre, [say(l, 'askLandmark')]); }
    a.line1 ??= cur.line1; a.pincode ??= cur.pincode; a.city ??= cur.city; a.landmark ??= '';
  }
  if (d.slot && !d.date) { s.ask = 'day'; return join(pre, [say(l, 'askDay', { slot: slotName(l, d.slot) })]); }
  if (d.date && !d.slot) { s.ask = 'time'; return join(pre, [say(l, 'askTime', { day: dayName(l, d.date) })]); }
  return propose(c, n, pre);
}

const readBack = (c: Conv, n: Ndr) => proposal(c.lang, n, shown(c, n), c.state.contact, lastChance(n) && !c.state.noContact ? n.attempt_no : undefined);
/** "Yes, no other number" must not be read as a no to the booking. */
const NO_CONTACT = /(?:i )?(?:(?:don'?t|do not) have|have no|there is no|no) (?:any |an ?|a )?(?:other|second|backup|extra|alternate) (?:phone )?(?:number|phone|contact|no\.?)|(?:doosra|dusra|aur koi|koi aur|koi doosra) (?:phone )?(?:number|no\.?) (?:nahi|nahin|nhi)(?: hai)?|(?:दूसरा|कोई और|और कोई) (?:फ़ोन |फोन )?नंबर नहीं(?: है)?|(?:வேறு|மாற்று) (?:எண்|நம்பர்) இல்லை/iu;
const note = (c: Conv) => `Confirmed by customer on chat${c.state.contact ? `. Backup contact: ${c.state.contact}` : ''}`;

/** For an address failure or a last chance with no new address, show the one we hold so the customer confirms it too. */
const shown = (c: Conv, n: Ndr): Draft => (c.state.draft.date && !c.state.draft.address && (n.reason_code === 'ADDRESS_ISSUE' || lastChance(n)) ? { ...c.state.draft, address: current(c, n) } : c.state.draft);

function propose(c: Conv, n: Ndr, pre: string[]): string[] {
  c.state.stage = 'confirm';
  delete c.state.ask;
  event(c.tenant, c.awb, c.id, 'proposal_sent', { ...c.state.draft, address: c.state.draft.address ? 'new address' : undefined });
  return join(pre, [readBack(c, n)]);
}

/** The question the customer still has to answer. */
function pending(c: Conv, n: Ndr): string {
  const s = c.state, l = c.lang;
  if (s.stage === 'confirm') return readBack(c, n);
  if (s.ask === 'pincode') return say(l, 'askPincode');
  if (s.ask === 'landmark') return s.draft.address ? say(l, 'askLandmark') : say(l, 'checkAddress', { v: addressText(current(c, n), l) });
  if (s.ask === 'address') return say(l, 'askAddress');
  if (s.ask === 'time' && s.draft.date) return say(l, 'askTime', { day: dayName(l, s.draft.date) });
  if (s.ask) return say(l, 'askSlot');
  const k = `open_${n.reason_code}` as Key;
  return say(l, k, vars(n));
}

function answer(c: Conv, n: Ndr, q: NonNullable<Nlu['question']>): string {
  const next = shipOf(c.tenant, c.awb)?.next_attempt;
  if (q === 'status' && next && c.outcome?.includes('reattempt')) return say(c.lang, 'statusBooked', { v: whenText(c.lang, next.date, next.slot) });
  return say(c.lang, q, vars(n));
}

const addOutcome = (c: Conv, o: string) => {
  const cur = c.outcome && c.outcome !== 'rto' && o !== 'rto' ? c.outcome.split('+') : [];
  c.outcome = [...new Set([...cur, o])].join('+');
};
const settle = (c: Conv) => { c.status = 'resolved'; c.needs = null; c.resolved_at ??= clock.now(); };

async function commit(c: Conv, n: Ndr): Promise<string[]> {
  const s = c.state, l = c.lang, d = s.draft, v = vars(n);
  s.stage = 'done'; s.commits++; s.misses = 0; s.noLandmark = false;
  delete s.ask;
  s.draft = {};
  event(c.tenant, c.awb, c.id, 'customer_confirmed', { address: !!d.address, prepaid: !!d.prepaid, date: d.date, slot: d.slot, rto: d.rto });
  const jobs: [WriteAction, Record<string, unknown>, string][] = [];
  if (d.rto) jobs.push(['rto', { reason: d.rto === 'not_ordered' ? 'Customer says not ordered (confirmed on chat)' : 'Customer refused (confirmed on chat)' }, 'rto']);
  else {
    if (d.address) jobs.push(['address', { line1: d.address.line1, landmark: withCode(d.address.landmark || '', d.address.digipin), city: d.address.city, pincode: d.address.pincode }, 'address_update']);
    if (d.prepaid) jobs.push(['payment-mode', { mode: 'prepaid' }, 'prepaid']);
    if (d.date && d.slot) jobs.push(['reattempt', { date: d.date, slot: d.slot, note: note(c) }, 'reattempt']);
  }
  const lines: string[] = [];
  let waiting = false;
  for (const [action, body, outcome] of jobs) {
    const r = await writeBack(c.tenant, c.awb, c.id, action, body);
    if (r.state === 'rejected') return [...(lines.length ? [lines.join('\n')] : []), ...rejected(c, r.code, d)];
    addOutcome(c, outcome);
    if (r.state === 'pending') { waiting = true; continue; }
    lines.push(doneLine(c, n, action, body, r));
  }
  if (waiting) {
    c.needs = 'waiting for TMS';
    return [[...lines, say(l, 'pending')].join('\n')];
  }
  const booked = shipOf(c.tenant, c.awb);
  if (d.rto || (booked?.status === 'REATTEMPT_SCHEDULED' && booked.next_attempt)) {
    settle(c);
    // Asked only after the booking is safe in the TMS, so a customer who stops here still gets the parcel.
    if (!d.rto && lastChance(n) && !s.nudged && !booked?.address?.landmark && allowed(n, 'address')) { s.nudged = true; lines.push(say(l, 'nudge')); }
  }
  else {
    // The TMS keeps the NDR open after an address or payment change, so a slot is still needed.
    s.stage = 'open'; s.ask = 'slot'; c.status = 'active';
    lines.push(say(l, 'askSlot'));
  }
  void v;
  return [lines.join('\n')];
}

function doneLine(c: Conv, n: Ndr, action: WriteAction, body: any, r: Extract<WriteResult, { state: 'done' }>): string {
  const l = c.lang;
  switch (action) {
    case 'address': return say(l, 'doneAddress', { v: addressText(body, l) });
    case 'payment-mode': return say(l, 'donePrepaid', { v: n.cod_amount, link: r.ship.payment_link ?? '' });
    case 'reattempt': return say(l, 'doneSlot', { v: whenText(l, body.date, body.slot) });
    case 'rto': return say(l, 'doneRto', vars(n));
    default: return '';
  }
}

function rejected(c: Conv, code: string, d: Draft): string[] {
  const s = c.state, l = c.lang;
  s.stage = 'open';
  if (code === 'OPTED_OUT') { c.status = 'opted_out'; saveShip(c.tenant, c.awb, { opted_out: true }); return []; }
  if (/PINCODE|SERVICEABLE/.test(code)) {
    s.draft = { ...d, address: { ...d.address, pincode: undefined } }; s.ask = 'pincode';
    return [say(l, code === 'NOT_SERVICEABLE' ? 'notServiceable' : 'badPincode', { pin: d.address?.pincode ?? '' })];
  }
  if (/DATE|SUNDAY|SLOT/.test(code)) { s.ask = 'slot'; return [`${say(l, code === 'SUNDAY' ? 'sunday' : 'too_far')} ${say(l, 'askSlot')}`]; }
  flag(c, `TMS rejected the change (${code})`);
  return [say(l, 'failed')];
}

async function optOut(c: Conv): Promise<string[]> {
  const s = get('SELECT phone_hash FROM shipments WHERE tenant=? AND awb=?', c.tenant, c.awb)!;
  // Local block first: it holds even if the TMS is down.
  run('UPDATE shipments SET opted_out=1 WHERE tenant=? AND awb=?', c.tenant, c.awb);
  if (c.source !== 'eval') run('INSERT OR IGNORE INTO optouts(tenant,phone_hash,at) VALUES(?,?,?)', c.tenant, s.phone_hash, clock.now());
  c.status = 'opted_out'; c.state.draft = {}; c.state.stage = 'done';
  c.outcome ??= 'opt_out';
  event(c.tenant, c.awb, c.id, 'opted_out', {});
  if (c.source !== 'eval') for (const o of all("SELECT id FROM conversations WHERE tenant=? AND id<>? AND status<>'opted_out' AND awb IN (SELECT awb FROM shipments WHERE tenant=? AND phone_hash=?)", c.tenant, c.id, c.tenant, s.phone_hash)) run("UPDATE conversations SET status='opted_out' WHERE id=?", o.id);
  const r = await writeBack(c.tenant, c.awb, c.id, 'opt-out', {});
  if (r.state === 'rejected') c.needs = 'TMS rejected the opt-out';
  return [say(c.lang, 'optOut')];
}

/** Called when a parked write finally lands or is refused. */
export async function onOutboxDone(convId: string | null, action: WriteAction, r: WriteResult) {
  if (!convId) return;
  await withLock(convId, async () => {
    const c = convById(convId);
    if (!c || c.status === 'opted_out' || action === 'opt-out') return;
    if (get("SELECT 1 FROM writes WHERE conv=? AND status='pending'", convId)) return;
    const n = ndrOf(c.tenant, c.awb);
    const ship = shipOf(c.tenant, c.awb);
    if (r.state === 'rejected') { flag(c, `TMS rejected ${action} (${r.code})`); post(c, 'agent', say(c.lang, 'failed')); }
    else if (r.state === 'done') {
      c.needs = null;
      const last = get('SELECT action, body FROM writes WHERE conv=? ORDER BY id DESC', convId)!;
      let text = doneLine(c, n, last.action, JSON.parse(last.body), r);
      if (last.action === 'rto' || ship?.next_attempt) settle(c);
      else { c.state.stage = 'open'; c.state.ask = 'slot'; text += '\n' + say(c.lang, 'askSlot'); }
      if (c.state.stage !== 'confirm') post(c, 'agent', text);
    }
    saveConv(c);
  });
}

// ---- Ops actions ----
export const takeover = (cid: string, on: boolean) => withLock(cid, async () => {
  const c = convById(cid)!;
  if (c.status === 'opted_out') return c;
  const booked = shipOf(c.tenant, c.awb)?.next_attempt;
  c.status = on ? 'human' : c.outcome === 'rto' || (c.outcome?.includes('reattempt') && booked) ? 'resolved' : 'active';
  if (on) c.needs = null;
  event(c.tenant, c.awb, c.id, on ? 'human_takeover' : 'returned_to_agent');
  saveConv(c);
  return c;
});
export const opsMessage = (cid: string, text: string) => withLock(cid, async () => {
  const c = convById(cid)!;
  if (isOptedOut(c)) return { error: 'This customer opted out. No message was sent.' };
  if (c.status !== 'human') return { error: 'Take over the conversation first.' };
  post(c, 'ops', text.slice(0, 2000));
  event(c.tenant, c.awb, c.id, 'ops_message', {});
  saveConv(c);
  return { ok: true };
});
/** The desk typed what a voice note says. From here it is the customer's own message: STOP, a new slot or a landmark all work as if typed. */
export const opsHeard = (cid: string, msg: number, text: string) => withLock(cid, async () => {
  const c = convById(cid)!;
  if (c.status === 'opted_out') return { error: 'This customer opted out. No message was sent.' };
  const m = get("SELECT m.id FROM messages m JOIN media d ON d.msg=m.id AND d.kind='voice' WHERE m.id=? AND m.conv=? AND m.text=''", msg, cid);
  if (!m) return { error: 'This voice note already has its text.' };
  const lastAgent = messagesOf(cid).filter((x) => x.author === 'agent' && x.id < msg).at(-1)?.text ?? '';
  run('UPDATE messages SET text=? WHERE id=?', text.slice(0, 2000), msg);
  event(c.tenant, c.awb, c.id, 'voice_note_typed', { chars: text.length });
  if (c.status === 'needs_ops' && c.needs === UNHEARD) { c.status = 'active'; c.needs = null; }
  for (const r of await respond(c, text.slice(0, 2000), lastAgent)) if (r) post(c, 'agent', r);
  saveConv(c);
  return { ok: true };
});
export const opsWrite = (cid: string, action: WriteAction, body: Record<string, unknown>) => withLock(cid, async () => {
  const c = convById(cid)!;
  if (action === 'reattempt') {
    const bad = checkSlot(String(body.date), body.slot as any);
    if (bad) return { error: { sunday: 'No deliveries on Sunday.', too_far: 'The date must be within 3 days.', past: 'That slot has passed.' }[bad] };
  }
  if (action === 'reattempt') body = { note: `Booked by the desk${c.state.contact ? `. Backup contact: ${c.state.contact}` : ''}`, ...body };
  event(c.tenant, c.awb, c.id, 'ops_action', { action });
  const r = await writeBack(c.tenant, c.awb, c.id, action, body);
  if (r.state === 'rejected') return { error: `The TMS refused this: ${r.code}` };
  addOutcome(c, { reattempt: 'reattempt', address: 'address_update', 'payment-mode': 'prepaid', rto: 'rto', 'opt-out': 'opt_out' }[action]);
  if (r.state === 'done' && (action === 'reattempt' || action === 'rto')) { settle(c); c.state = { stage: 'done', draft: {}, misses: 0, commits: c.state.commits }; }
  saveConv(c);
  return { ok: true, state: r.state };
});

/** Conversations where we spoke last and nobody answered in time. A last-chance parcel gets less time. */
const SILENCE = `FROM conversations c JOIN shipments s ON s.tenant=c.tenant AND s.awb=c.awb WHERE c.status='active' AND coalesce(c.last_out,0) >= coalesce(c.last_in,0)
  AND c.last_out <= CASE WHEN json_extract(s.ndr,'$.attempt_no')>=? THEN ? ELSE ? END`;

/** One reminder, ever. Then the desk. */
export async function runReminders() {
  const now = clock.now();
  const due = all(
    `SELECT c.id ${SILENCE} AND c.reminded_at IS NULL AND c.needs IS NULL LIMIT 50`,
    config.lastChanceFrom, now - config.lastChanceWaitMin * 60_000, now - config.reminderAfterMin * 60_000,
  );
  for (const { id: cid } of due)
    await withLock(cid, async () => {
      const c = convById(cid)!;
      if (c.status !== 'active' || c.reminded_at || (c.last_in ?? 0) > (c.last_out ?? 0) || isOptedOut(c)) return;
      const n = ndrOf(c.tenant, c.awb);
      post(c, 'agent', `${say(c.lang, 'reminder', vars(n))}\n${pending(c, n)}`);
      c.reminded_at = clock.now();
      event(c.tenant, c.awb, c.id, 'reminder_sent');
      saveConv(c);
    });
  const silent = all(
    `SELECT c.id ${SILENCE} AND c.reminded_at IS NOT NULL LIMIT 50`,
    config.lastChanceFrom, now - config.lastChanceWaitMin * 60_000, now - config.opsAfterReminderMin * 60_000,
  );
  for (const { id: cid } of silent)
    await withLock(cid, async () => {
      const c = convById(cid)!;
      if (c.status !== 'active' || (c.last_in ?? 0) > (c.last_out ?? 0)) return;
      flag(c, lastChance(ndrOf(c.tenant, c.awb)) ? SILENT_LAST : SILENT);
      saveConv(c);
    });
}
export const tenantId = (key: string) => 't_' + sha('tenant:' + key).slice(0, 16);
export function ensureTenant(key: string, source: string) {
  run('INSERT INTO tenants(id,api_key,source) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING', tenantId(key), key, source);
  return tenantId(key);
}
