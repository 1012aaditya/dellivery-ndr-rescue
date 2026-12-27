import { toAsciiDigits } from './pii.ts';

/** First three pincode digits to city, for the cities in the pilot. */
export const CITY_BY_PREFIX: Record<string, string> = {
  '110': 'Delhi', '226': 'Lucknow', '302': 'Jaipur', '400': 'Mumbai', '411': 'Pune', '500': 'Hyderabad', '560': 'Bengaluru', '600': 'Chennai', '641': 'Coimbatore', '800': 'Patna',
};
const CITY_WORDS: Record<string, string> = {
  delhi: 'Delhi', 'new delhi': 'Delhi', lucknow: 'Lucknow', jaipur: 'Jaipur', mumbai: 'Mumbai', bombay: 'Mumbai', pune: 'Pune', hyderabad: 'Hyderabad', bengaluru: 'Bengaluru', bangalore: 'Bengaluru', chennai: 'Chennai', madras: 'Chennai', coimbatore: 'Coimbatore', kovai: 'Coimbatore', patna: 'Patna',
  'दिल्ली': 'Delhi', 'लखनऊ': 'Lucknow', 'जयपुर': 'Jaipur', 'मुंबई': 'Mumbai', 'पुणे': 'Pune', 'हैदराबाद': 'Hyderabad', 'बेंगलुरु': 'Bengaluru', 'चेन्नई': 'Chennai', 'पटना': 'Patna', 'சென்னை': 'Chennai', 'கோயம்புத்தூர்': 'Coimbatore', 'கோவை': 'Coimbatore',
};
export interface AddrParts { line1?: string; landmark?: string; pincode?: string; badPincode?: string; city?: string }

const NB = '(?<![\\p{L}\\p{M}\\p{N}])';
const NA = '(?![\\p{L}\\p{M}\\p{N}])';
const HOUSE = new RegExp(`${NB}(flat|house|ghar (?:ka )?(?:number|no|num)|घर का नंबर|h\\.?\\s?no|door|plot|lane|sector|road|rd|street|st|nagar|colony|apartments?|apts?|floor|block|gali|galli|makan|makaan|cross|villa|tower|society|phase|extension|layout|chowk|marg|bazaar|enclave|vihar|room|wing|मकान|घर नंबर|फ्लैट|प्लॉट|गली|सड़क|रोड|नगर|कॉलोनी|सेक्टर|வீடு|தெரு|பிளாட்|சாலை|நகர்|கதவு)${NA}`, 'iu');
const LM_PRE = new RegExp(`${NB}(landmark(?:\\s+is)?|near(?:\\s+to|\\s*by)?|next to|beside|close to|opposite(?:\\s+to)?|opp\\.?|behind|in front of|लैंडमार्क|நிலக்குறி|லேண்ட்மார்க்)[\\s:\\-]+(.+)$`, 'iu');
const LM_POST = /^(.+?)\s*(?:\s(?:ke|k)\s+(?:paas|pass|pas|saamne|samne|peeche|piche|bagal(?: mein| me)?|nazdeek)|\sके\s+(?:पास|सामने|पीछे|बगल में|नज़दीक)|\s(?:அருகில்|அருகே|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்)|\s(?:kitta|pakkathula|pakkathil|arugil))(?:\s+(?:hai|है|உள்ளது|irukku))?\.?$/iu;
const LEAD = /^(?:(?:sorry|sure|actually|haan?|yes|ok(?:ay)?|no|nahi|arre?|please|pls|hi|hello|माफ़? ?कीजिए|हाँ|மன்னிக்கவும்|ஆம்)[\s,.!:-]+)*(?:(?:it is|it's|its|it should be|should be|this is|the|my|mera|meri|hamara|naya|new|full|complete|correct|right|sahi|poora|pura|मेरा|नया|सही|पूरा|என்|புதிய|சரியான|முழு)\s+)*(?:(?:delivery\s+)?(?:address|adress|addres|pata|पता|முகவரி|ghar(?! (?:ka )?(?:number|no|num))|घर(?! (?:का )?नंबर)))?\s*(?:(?:is|hai|है|likho|note karo|note)(?=[\s:]))?[\s:,.\-]*/iu;
const COMPLAINT = /(wrong|incorrect|galat|missing|incomplete|adhura|not correct|गलत|ग़लत|अधूरा|छूट|தவறு|தவறான|இல்லை|change (?:the |my )?address|address (?:change|badal)|update (?:the |my )?address)/iu;
export const NO_LANDMARK = /(?:no|without|koi) landmark|landmark (?:nahi|nahin|nhi|illa)|लैंडमार्क नहीं/iu;
/** "Street is right but the": talk about the address rather than a part of it. */
const TALK = /(?<![a-z])(?:is|are|was|but|should|change|update|please)(?![a-z])/i;
const CORRECTION = /^(?:please |pls )?(?:change|update|make|set|correct)\s+(?:the |my )?(landmark|address|house number|flat number)\s*(?:to|as|is|:)?\s*/i;
const NUMBER_IS = /^(?:the |my |mera )?(?:house|flat|door|ghar(?: ka)?) (?:number|no\.?) (?:is |should be |hai )/i;
const FILLER = /^(?:no|sure|nahi|nope|wrong|please|pls|thanks?|thank you|bhaiya|bhai|ji|sir|madam|hai|है|and|aur|और|haan|yes|ok|india|sorry|dhanyavaad|धन्यवाद|நன்றி|மன்னிக்கவும்|माफ़? ?कीजिए|माफ़ कीजिए|का|for delivery|deliver (?:it )?(?:here|there))[.!\s]*$/iu;
const PIN_WORD = /(?:pin\s*-?\s*code|pin|postal code|zip|पिन\s*कोड|पिनकोड|पिन|பின்\s*கோடு|பின்கோடு|பின்)/iu;

/** "I have moved." or "main shift ho gaya": a sentence about the person, not part of the address. */
const ABOUT_ME = /^(?:i|i've|i'm|we|we've|main|mai|hum|मैं|हम|நான்)\s[^\d]*$/iu;
const PLACE = /^(.*\d.*?)\s+((?:\S+\s+)?(?:mandir|masjid|temple|school|college|hospital|mall|bank|atm|park|station|metro|market|chowk|store|shop|dukaan|gurudwara|church|petrol pump|मंदिर|मस्जिद|स्कूल|अस्पताल|दुकान|स्टेशन|பள்ளி|கோவில்|கடை|மருத்துவமனை))$/iu;
const CITY_END = new RegExp(`^(.+?)(?<!navi|new|नई)\\s+(${Object.keys(CITY_WORDS).join('|')})$`, 'iu');

/** Names something a courier can look for, like a temple or a shop. */
export const isPlace = (t: string) => PLACE.test('1 ' + t.trim()) || (hasLandmarkCue(t) && !/schedule|time|late/i.test(t));
export const looksLikeAddress = (t: string) => HOUSE.test(t);
export const hasLandmarkCue = (t: string) => t.split(/[,;\n]/).some((s) => LM_PRE.test(s.trim()) || LM_POST.test(s.trim()));
export const addressComplaint = (t: string) =>
  /(address|adress|pata|पता|पते|முகவரி|pin\s?code|पिनकोड|பின்கோடு|house n|ghar ka number|मकान नंबर|landmark)/iu.test(t) && COMPLAINT.test(t);

export function findPincode(raw: string, expecting = false): { pincode?: string; bad?: string; rest: string } {
  let t = toAsciiDigits(raw);
  // A 10-digit mobile number is not a pincode.
  t = t.replace(/(?:\+?91[\s-]?|(?<!\d)0)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, ' ');
  const cue = new RegExp(`${PIN_WORD.source}[^\\d,;\\n]{0,14}(\\d[\\d ]{1,8}\\d)(?!\\d)`, 'iu').exec(t);
  if (cue) {
    const d = cue[1]!.replace(/ /g, '');
    const rest = t.replace(cue[0], ' ');
    return /^[1-9]\d{5}$/.test(d) ? { pincode: d, rest } : { bad: d, rest };
  }
  const six = [...t.matchAll(/(?<!\d)[1-9]\d{5}(?!\d)/g)].at(-1) ?? [...t.matchAll(/(?<!\d)[1-9]\d{2} \d{3}(?!\d)/g)].at(-1);
  if (six) return { pincode: six[0].replace(' ', ''), rest: (t.slice(0, six.index) + ' ' + t.slice(six.index + six[0].length)).replace(PIN_WORD, ' ') };
  const last = /(?:^|[,\s])(\d{4,5}|\d{7,8}|0\d{5})\s*(?:hai|है)?[.!]?\s*$/u.exec(t);
  if (last && (expecting || t.includes(','))) return { bad: last[1]!, rest: t.slice(0, last.index) };
  if (expecting) {
    const any = /(?<!\d)\d{3,8}(?!\d)/.exec(t);
    if (any) return { bad: any[0], rest: t.replace(any[0], ' ') };
  }
  return { rest: t };
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[\s,;:\-–]+\.$/, '').replace(/^[\s,.:;\-–]+|[\s,;:\-–]+$/g, '').replace(/(?<=[^.\s]{2})\.$/, '').trim();

/**
 * Pulls line1, landmark, pincode and city out of a free-text address. This runs in our own process on
 * purpose: addresses are never sent to an LLM.
 */
export function parseAddress(raw: string, opts: { expectPin?: boolean; isNoise?: (seg: string) => boolean } = {}): AddrParts {
  const out: AddrParts = {};
  const pin = findPincode(raw, opts.expectPin);
  if (pin.pincode) out.pincode = pin.pincode;
  if (pin.bad) out.badPincode = pin.bad;
  // Sentence breaks, but not the dots in "H.No. 14" or "Opp. SBI".
  const sentences = pin.rest.split(/[।!?\n;]+|(?<=[\p{L}\p{M}]{3})(?<!\bopp)\.\s+|(?<=address|पता|முகவரி)\s*:/iu);
  const segs: string[] = [];
  for (const s of sentences) {
    const complaint = COMPLAINT.test(s);
    for (const part of s.split(',')) {
      if (complaint && COMPLAINT.test(part) && !/\d/.test(part)) continue;
      segs.push(part);
    }
  }
  const line: string[] = [];
  for (const [i, s0] of segs.entries()) {
    if (NO_LANDMARK.test(s0) && !/\d/.test(s0)) continue;
    let s = tidy(s0).replace(CORRECTION, (_m, what: string) => (/landmark/i.test(what) ? 'landmark: ' : '')).replace(NUMBER_IS, '');
    if (i === 0 || line.length === 0) s = tidy(s.replace(LEAD, ''));
    if (ABOUT_ME.test(tidy(s0)) && !HOUSE.test(s0)) continue;
    if (!s || FILLER.test(s) || /^(?:pin|code|pincode|है|hai|is|it is|आहे|the)$/iu.test(s)) continue;
    const city = CITY_WORDS[s.toLowerCase().replace(/[.\-]+$/, '').trim()];
    if (city) { out.city = city; continue; }
    if (opts.isNoise?.(s) && !HOUSE.test(s) && !/\d/.test(s)) continue;
    const pre = LM_PRE.exec(s);
    if (pre) {
      const before = tidy(s.slice(0, pre.index));
      const bc = CITY_WORDS[before.toLowerCase()];
      if (bc) out.city = bc;
      else if (before && !(TALK.test(before) && !/\d/.test(before)) && !/^(?:it is|is|its|it's|hai|and|the)$/i.test(before)) line.push(before);
      const cue = pre[1]!.toLowerCase();
      const lm = tidy(pre[2]!).replace(/^(?:the|a|an) /i, '');
      const mark = /^opp|^behind/.test(cue) ? `${cue.startsWith('opp') ? 'Opposite' : 'Behind'} ${lm}` : lm;
      out.landmark = out.landmark ? `${out.landmark}, ${mark}` : mark;
      continue;
    }
    const end = CITY_END.exec(s);
    if (end) { out.city = CITY_WORDS[end[2]!.toLowerCase()]; s = tidy(end[1]!); }
    const post = LM_POST.exec(s);
    const both = post && PLACE.exec(post[1]!);
    if (both) { line.push(tidy(both[1]!)); out.landmark = tidy(both[2]!); continue; }
    if (post && !(HOUSE.test(post[1]!) && /\d/.test(post[1]!))) { out.landmark = tidy(post[1]!).replace(/க்கு$/u, ''); continue; }
    if (TALK.test(s) && !/\d/.test(s)) continue;
    line.push(s);
  }
  const l = tidy(line.join(', '));
  if (l) out.line1 = l;
  if (out.pincode && !out.city) out.city = CITY_BY_PREFIX[out.pincode.slice(0, 3)];
  return out;
}

/** "House 14" on its own completes the street we already have, rather than replacing it. */
export function mergeLine1(given: string, existing: string): string {
  const onlyNumber = !given.includes(',') && given.split(/\s+/).length <= 4 && /\d/.test(given) && !/(road|rd|street|nagar|colony|marg|sector|cross|lane|layout|extension|vihar|enclave)/i.test(given);
  if (!onlyNumber) return given;
  const street = existing.replace(/^\s*(?:(?:flat|house|door|plot|h)\.?\s*(?:no\.?|number)?\s*)?#?(?!\d+(?:st|nd|rd|th))[\w/-]*\d[\w/-]*\s*,?\s*/i, '');
  return street ? `${given}, ${street}` : given;
}
