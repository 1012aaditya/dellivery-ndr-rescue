/** Masking for anything that leaves the system (LLM prompts) or lands in logs. */
export interface Known { name?: string; phone?: string; line1?: string; landmark?: string | null; landmark_on_file?: string | null; pincode?: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ADDRESS_WORD =
  /(?<![\p{L}\p{M}])(flat|house|h\.?\s?no|plot|lane|sector|road|rd|street|st|nagar|colony|apartments?|apts?|floor|block|gali|galli|makan|makaan|cross|main|villa|tower|society|phase|extension|layout|chowk|marg|bazaar|enclave|vihar|puram|landmark|near|opposite|behind|मकान|फ्लैट|प्लॉट|गली|सड़क|रोड|नगर|कॉलोनी|मंज़िल|வீடு|தெரு|பிளாட்|சாலை|நகர்|எண்)(?![\p{L}\p{M}])/iu;

export function toAsciiDigits(s: string): string {
  return s.replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[\u0BE6-\u0BEF]/g, (d) => String(d.charCodeAt(0) - 0xbe6));
}

/** Finds an Indian mobile number and the text around it. */
export function findPhone(text: string): { phone: string; rest: string } | null {
  const t = toAsciiDigits(text);
  const m = /(?<![\d])(?:\+?91[\s-]?|0)?([6-9]\d{4}[\s-]?\d{5})(?!\d)/.exec(t);
  return m && { phone: m[1]!.replace(/\D/g, ''), rest: t.replace(m[0], ' ') };
}

export function maskPii(input: string, known: Known = {}, forLog = false): string {
  let s = toAsciiDigits(input);
  for (const [k, v] of Object.entries(known)) {
    if (!v) continue;
    const parts = k === 'name' ? [v, ...v.split(/\s+/)] : [v];
    for (const p of parts) if (p.length > 2) s = s.replace(new RegExp(esc(p), 'giu'), `[${k.toUpperCase()}]`);
  }
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]');
  s = s.replace(/(?:\+?91[\s-]?|0)?[6-9](?:[\s-]?\d){9}(?!\d)/g, '[PHONE]');
  s = s.replace(/(?<!\d)\d{3}\s?\d{3}(?!\d)/g, '[PINCODE]');
  // An exact position is as private as an address: DIGIPIN codes and coordinates.
  s = s.replace(/(?<![A-Za-z0-9])(?=[A-Z-]*\d)[2-9CFJKLMPT]{3}[\s-]?[2-9CFJKLMPT]{3}[\s-]?[2-9CFJKLMPT]{4}(?![A-Za-z0-9])/g, '[LOCATION]');
  s = s.replace(/(?<![\d.])\d{1,2}\.\d{3,}[\s,]+\d{2}\.\d{3,}/g, '[LOCATION]');
  // Any comma or sentence segment that looks like part of an address is dropped whole.
  s = s
    .split(/([,;\n।]|\.\s)/)
    .map((seg) => (ADDRESS_WORD.test(seg) && (/\d/.test(seg) || seg.trim().split(/\s+/).length > 1) ? ' [ADDRESS]' : seg))
    .join('');
  return forLog ? s : s.replace(/\d{4,}/g, '[NUMBER]');
}

const SECRET = /(bearer\s+)\S+/gi;
export function log(level: 'info' | 'warn' | 'error', msg: string, data: Record<string, unknown> = {}) {
  const line = maskPii(JSON.stringify({ level, msg, ...data }).replace(SECRET, '$1[KEY]'), {}, true);
  (level === 'error' ? console.error : console.log)(line);
}
