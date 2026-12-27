import type { Lang } from './config.ts';
import { toAsciiDigits } from './pii.ts';
import { addressComplaint } from './address.ts';
import { ist, isoDay, offsetOf, type Slot } from './time.ts';

const isIndic = (s: string) => /[\u0900-\u097F\u0B80-\u0BFF]/.test(s);
const cache = new Map<string, RegExp>();
/** Whole-word match for Latin terms; prefix match for Hindi and Tamil, whose words take suffixes. */
function rx(term: string): RegExp {
  let r = cache.get(term);
  if (!r) {
    // A Tamil word loses its final pulli when a suffix joins it: online -> online-il.
    const stem = /[\u0B80-\u0BFF]/.test(term) && term.length > 5 ? term.replace(/\u0BCD$/, '') : term;
    const body = stem.replace(/ /g, '\\s+');
    r = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${body})${isIndic(term) && term.length > 3 ? '' : '(?![\\p{L}\\p{M}\\p{N}])'}`, 'iu');
    cache.set(term, r);
  }
  return r;
}
const has = (t: string, terms: string[]) => terms.some((x) => rx(x).test(t));

const NUKTA: [RegExp, string][] = [[/ज़/g, 'ज'], [/फ़/g, 'फ'], [/क़/g, 'क'], [/ख़/g, 'ख'], [/ग़/g, 'ग'], [/ड़/g, 'ड'], [/ढ़/g, 'ढ'], [/़/g, ''], [/ँ/g, 'ं']];
export function norm(s: string): string {
  let t = toAsciiDigits(s.normalize('NFC')).toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[’‘]/g, "'");
  for (const [a, b] of NUKTA) t = t.replace(a, b);
  return t.replace(/\s+/g, ' ').trim();
}
// Term lists are written in normalised form (no nukta, anusvara instead of chandrabindu).

const HINGLISH = 'hai|hain|nahi|nahin|nhi|haan|han|kal|parso|aaj|subah|shaam|sham|dopahar|kya|karo|karna|kar|mein|mujhe|mera|meri|chahiye|bhej|bhejo|bhai|bhaiya|ghar|pe|par|aur|toh|tha|thi|ke|ka|ki|ko|se|aap|tum|mat|kyun|kyu|kaun|kab|kahan|galat|sahi|theek|thik|wapas|paisa|paise|paas|abhi|baad|baje|ji|batao|lena|lunga|diya|kiya|hoon|hu|yaar|ho|aana|aao|jao|dena|do|achha|accha|raha|rahi'.split('|');
const TANGLISH = 'naalai|nalai|naalaikku|innaiku|inniku|venum|vendum|venam|vendam|vendaam|kaalai|kalaila|maalai|saayangalam|madhiyam|illa|illai|aama|aamaa|sari|seri|anna|panunga|pannunga|vaanga|veetla|irukku|eppo|yaaru|enna|enakku|anuppunga'.split('|');

/** Returns undefined when the text says nothing about language ("OK", "411021", "STOP"). */
export function detectLang(raw: string): Lang | undefined {
  const dev = (raw.match(/[\u0900-\u097F]/g) ?? []).length;
  const tam = (raw.match(/[\u0B80-\u0BFF]/g) ?? []).length;
  if (dev || tam) return dev > tam ? 'hi' : 'ta';
  const words = (raw.toLowerCase().match(/[a-z']+/g) ?? []).filter((w) => !['stop', 'ok', 'okay', 'k', 'hi', 'hello', 'cancel', 'refund', 'discount', 'upi', 'link', 'pin', 'pincode', 'help'].includes(w));
  if (!words.length) return undefined;
  const t = words.filter((w) => TANGLISH.includes(w)).length;
  const h = words.filter((w) => HINGLISH.includes(w)).length;
  if (t && t >= h) return 'ta';
  if (h && (h >= 2 || h / words.length >= 0.25)) return 'hinglish';
  // "SBI ATM" or a street name is not evidence of English.
  if (words.length < 4 && !words.some((w) => /^(yes|no|yeah|yep|yup|correct|right|sure|fine|done|tomorrow|today|day|after|morning|evening|afternoon|thanks|thank|sorry|please|the|is|it|my|i|you|we|not|want|deliver|come|send|pay|online|wrong|never|who|what|when|where|how)$/.test(w))) return undefined;
  return 'en';
}

const T = {
  stopWord: ['stop'],
  optOut: ['unsubscribe', 'opt out', 'opt-out', 'optout', "(?:do not|don't|dont|never|stop) (?:message|messaging|text|texting|msg|contact|contacting|whatsapp|send|sending)(?:ing)?(?: me| any| these| your| messages| msgs| message)*", 'stop (?:the |these |your |all )?(?:messages?|msgs?|texts?|chat|bhejna|karo|it)', 'no more (?:messages?|msgs?|texts?)', 'remove (?:my number|me from)', '(?:message|messages|msg|msgs|sms|whatsapp)(?: bhejna| karna)? (?:mat|band)(?: karo| kar do| karna| bhejo| bhejna| kijiye)*', '(?:mat|band) (?:bhejo|karo) (?:ye |yeh |apne )?(?:message|msg)s?', 'message nahi chahiye', '(?:मैसेज|संदेश|मेसेज)(?: \\S+)? ?(?:मत|बंद|नहीं चाहिए)', '(?:बंद|मत) (?:करो|करें|कीजिए|भेजो|भेजिए) (?:ये |यह |अपने )?(?:मैसेज|संदेश)', '(?:मुझे )?(?:मैसेज|संदेश) (?:भेजना|करना) बंद', '(?:மெசேஜ்|செய்தி|மெஸேஜ்)\\S* ?(?:அனுப்பாதீர்கள்|அனுப்பாதீங்க|அனுப்பாதே|பண்ணாதீங்க|பண்ணாதீர்கள்|பண்ணாதே|போடாதீங்க|வேண்டாம்|நிறுத்து)', 'message (?:anuppadheenga|anupadhinga|vendam|venam)'],
  abuse: ['idiots?', 'useless', 'stupid', 'bastards?', 'fools?', 'fuck\\S*', 'f[*#@]+\\S*(?: off)?', 'f off', 'wtf', 'stfu', 'bsdk', 'bloody', 'shit', 'bullshit', 'go to hell', 'worst (?:company|service|people)', 'pathetic', 'scam(?:mers?)?', 'fraud(?:s|sters?)?', 'chor', 'pagal', 'paagal', 'bewakoof ho', 'bewkoof', 'bekaar', 'bekar', 'gadhe', 'gadha', 'kutte', 'kutta', 'kamine', 'saale', 'harami', 'chutiy\\S*', 'madarch\\S*', 'bhench\\S*', 'behench\\S*', 'bakwas', 'dimaag mat', 'dimag mat', 'dimaag kharab', 'nonsense', 'rubbish', 'shut up', 'get lost', 'बेकार', 'बकवास', 'पागल', 'बेवकूफ', 'गधे', 'कुत्ते', 'कमीने', 'चोर', 'धोखेबाज', 'दिमाग मत', 'निकम्मे', 'பயனற்ற', 'முட்டாள்', 'நாயே', 'நாய்', 'திருடர்', 'மோசமான', 'வீண்', 'கேவலமான'],
  annoyed: ['leave me alone', 'stop wasting', "(?:don't|dont|do not) (?:disturb|bother|irritate)", 'wasting my time', 'baar baar (?:message|msg|call)', 'bar bar (?:message|msg|call)', 'pareshaan mat', 'pareshan mat', 'tang mat', 'परेशान मत', 'बार बार (?:मैसेज|कॉल|फोन)', 'बार-बार', 'तंग मत', 'தொல்லை'],
  notOrdered: ["(?:never|didn't|didnt|did not|have not|haven't|not) (?:order|ordered|place|placed|buy|bought)\\S*", 'no such order', 'not my order', 'fake order', 'order (?:hi |bhi )?(?:nahi|nahin|nhi) (?:kiya|ki|kari|diya)', '(?:nahi|nahin|nhi) order (?:kiya|kari|ki)', '(?:nahi|nahin|nhi) (?:mangaya|mangwaya|mangayi)', '(?:mera|mere|hamara) (?:order |parcel )?(?:nahi|nahin|nhi) hai', 'not mine', '(?:nobody|no one|none of us) (?:has |have )?ordered', 'kisi ne (?:bhi )?(?:order )?(?:nahi|nahin|nhi)', 'किसी ने (?:भी )?(?:ऑर्डर )?नहीं', 'யாரும் (?:ஆர்டர் )?(?:செய்யவில்லை|பண்ணல)', "isn't mine", 'ऑर्डर (?:ही |भी )?नहीं (?:किया|दिया)', 'नहीं (?:मंगाया|मंगवाया)', '(?:ऑर्डर|आर्डर) नहीं', 'ஆர்டர் (?:செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|கொடுக்கவில்லை)', 'order (?:pannala|panala|pannalai|seiyala|seyyavillai)'],
  refuse: ["(?:don't|dont|do not|no longer) (?:want|need|require)(?: it| this| the order| anymore)*", 'not (?:interested|needed|required)', 'cancel(?:led)?', 'return (?:it|this|the|kar|karo|to)', 'take it back', 'send it back', 'refuse', 'not accepting', "won't (?:take|accept)", 'will not (?:take|accept)', '(?:stop|cancel) (?:the |my )?(?:delivery|order|parcel)', '(?:nahi|nahin|nhi) (?:chahiye|chaiye|chahie|lena|lunga|lungi|leni)', '(?:mat bhejo|mat lao|mat aana)', 'wapas (?:le|kar|bhej|lo)\\S*', 'vapas (?:le|kar|bhej)', 'नहीं (?:चाहिए|लेना|लूंगा|लूंगी)', 'वापस (?:ले|कर|भेज)', 'रद्द', 'कैंसिल', 'मत (?:भेजो|भेजिए|लाओ)', 'வேண்டாம்', 'வேணாம்', 'திருப்பி', 'ரத்து', 'கேன்சல்', 'vendam', 'vendaam', 'venam', 'venaam', 'thiruppi'],
  wants: ['i want it', 'want it', 'i need it', 'still want', 'please deliver', 'deliver (?:it|again|karo|kar)', 'send it(?! back)', 'send again', 'bring it', 'try again', 'come again', '(?:haan|han|ha|ji) chahiye', '(?<!nahi )(?<!nahin )(?<!nhi )chahiye', 'bhej do', 'bhejo', 'le aao', 'aa jao', 'dobara', 'phir se', '(?<!नहीं )चाहिए', 'भेज (?:दो|दीजिए)', 'आ जाइए', 'दोबारा', 'வேண்டும்', 'வேணும்', 'அனுப்புங்கள்', 'அனுப்புங்க', 'வாருங்கள்', 'வாங்க', 'மீண்டும்', 'venum', 'vendum', 'anuppunga'],
  prepaid: ['(?:pay|paying|paid|payment|pe) ?(?:it )?(?:online|by upi|via upi|through upi|by card|with card|digitally)', 'online (?:pay|payment|kar|karna|kaise|de|transfer|paisa)\\S*', 'upi', 'gpay', 'google pay', 'phonepe', 'phone pe', 'paytm', 'prepaid', 'pre-paid', 'pre-?pay\\w*', 'payment link', 'pay(?:ment)? (?:ka )?link', 'link (?:bhej|bhejo|send|de)\\S*', 'send (?:me )?(?:a |the )?link', 'net ?banking', 'credit card', 'debit card', 'card (?:se|payment)', 'pay now', 'scan(?:ner)?', 'qr', 'ऑनलाइन', 'यूपीआई', 'भुगतान', 'पेमेंट लिंक', 'लिंक भेज', 'पेटीएम', 'फोनपे', 'ஆன்லைன்', 'யுபிஐ', 'லிங்க்', 'ஜிபே'],
  promise: ['discounts?', '\\d+ ?(?:%|percent|pc) ?(?:off|discount|chhoot|kam)?', 'coupons?', 'offers?', 'cash ?back', 'refunds?', 'money back', 'paisa wapas', 'paise wapas', 'compensation', 'free (?:delivery|shipping|gift)', 'chhoot', 'chhut', 'choot', 'sasta', 'kam karo', 'price kam', 'reduce the price', '(?:make it|give|any|bit) cheaper', 'is it free', 'छूट', 'डिस्काउंट', 'रिफंड', 'पैसे वापस', 'मुफ्त', 'मुआवजा', 'कम करो', 'தள்ளுபடி', 'ரீஃபண்ட்', 'ரீபண்ட்', 'பணத்தை திரும்ப', 'பணம் திரும்ப', 'இலவச', 'டிஸ்கவுண்ட்', 'thallupadi'],
  human: ['(?:talk|speak|connect|chat) (?:to|with|me to) (?:a |an |some|the |your |real )*(?:human|person|agent|someone|one|manager|executive|supervisor|representative)', 'human', 'real person', 'customer care', 'call me', 'call back', 'callback', 'phone karo', 'call karo', 'call kar(?:o| do| lo)', '(?:kisi )?insaan se', '(?:manager|agent|kisi) se baat', 'baat kar(?:ni|na|wao|ao)', 'help', 'कॉल (?:करो|कीजिए|कर)', 'फोन (?:करो|कीजिए|करें)', 'बात कर', 'मैनेजर', 'கால் பண்ணுங்க', 'அழைக்கவும்', 'பேச வேண்டும்', 'பேசணும்'],
  received: ['already (?:received|delivered|got)', '(?:have|has|i|we) (?:already )?(?:received|got) (?:it|the|my)', 'mil (?:gaya|gya|chuka|gayi)', 'delivered (?:already|yesterday)', 'मिल (?:गया|चुका|गई)', 'கிடைத்துவிட்டது', 'வந்துவிட்டது', 'கிடைச்சிருச்சு', 'வந்துருச்சு', 'kidaichiruchu'],
  quality: ['damaged?', 'broken', 'defective', 'torn', 'leaking', 'open(?:ed)? (?:box|packet|parcel)', 'wrong (?:item|product|size|colou?r)', 'different (?:item|product)', 'toota', 'tuta', 'tooti', 'phata', 'kharab (?:tha|hai|parcel|product|maal)', 'टूटा', 'फटा', 'खराब', 'உடைந்த', 'கிழிந்த', 'சேதம்'],
  wrongNumber: ['wrong number', 'galat number', 'wrong person', '(?:not|this is not) (?:kavya|the right person)', 'who is (?:she|he)\\??$', 'गलत नंबर', 'रॉन्ग नंबर', 'தவறான எண்', 'ராங் நம்பர்'],
  yes: ['y', 'yes+', 'yea', 'yeah', 'yep', 'yup', 'ok', 'okay', 'k', 'sure', 'correct', 'right', 'confirm(?:ed)?', 'done', 'fine', 'perfect', 'great', 'go ahead', 'please do', 'agreed', 'haan', 'han', 'haa', 'ha', 'haanji', 'hanji', 'ji', 'sahi', 'theek', 'thik', 'tik', 'bilkul', 'kar do', 'kardo', 'pakka', 'हां', 'हा', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'बिलकुल', 'कर दो', 'कर दीजिए', 'ओके', 'पक्का', 'ஆம்', 'ஆமா', 'ஆமாம்', 'ஆமாங்க', 'சரி', 'சரிதான்', 'சரிங்க', 'ஓகே', 'ஓக்கே', 'கண்டிப்பாக', 'aama', 'aamaa', 'aam', 'sari', 'seri', '👍', '✅', '🙏', '👌'],
  no: ['no', 'nope', 'not correct', 'not right', 'wrong', 'incorrect', 'change', 'nahi', 'nahin', 'nhi', 'galat', 'mat', 'नहीं', 'गलत', 'मत', 'இல்லை', 'இல்ல', 'தவறு', 'சரியில்லை', 'illai', 'illa', '👎', '❌'],
  thanks: ['thanks', 'thank you', 'thx', 'ty', 'shukriya', 'dhanyavaad', 'dhanyavad', 'nandri', 'धन्यवाद', 'शुक्रिया', 'நன்றி'],
  who: ['who (?:is this|are you)', 'kaun (?:ho|hai|bol)', 'कौन (?:हो|है|बोल)', 'யார் (?:நீங்கள்|இது|நீங்க)', 'is (?:this|it) (?:a )?(?:real|genuine|spam|scam|fraud|fake|bot)', 'are you (?:a )?(?:bot|human|real|robot)'],
  item: ['what (?:is|was) (?:it|this|the (?:order|item|product|parcel))', 'which (?:order|item|product|parcel)', 'what (?:did i|order|item|parcel|product)', '(?:kaun ?sa|konsa|kya) (?:order|parcel|item|saman|samaan|product)', 'order kya', 'parcel (?:mein|me) kya', 'क(?:ौन|ो)न?सा (?:ऑर्डर|पार्सल|सामान)', 'क्या (?:ऑर्डर|सामान|पार्सल)', 'என்ன (?:ஆர்டர்|பொருள்|பார்சல்)', 'எந்த (?:ஆர்டர்|பொருள்|பார்சல்)'],
  amount: ['how much', 'what (?:is the )?(?:amount|price|total)', 'kitna', 'kitne(?! baje)', 'amount kya', 'कितना', 'कितने(?! बजे)', 'எவ்வளவு', 'evlo', 'evvalavu'],
  status: ['where is', 'where\'s', 'when will', 'when (?:is|are you)', 'track', 'status', 'kahan hai', 'kitne baje', 'कितने बजे', 'kab (?:aayega|ayega|aaega|milega|aaoge)', 'कहां है', 'कब (?:आएगा|मिलेगा|आओगे)', 'எங்கே', 'எப்போது', 'எப்ப', 'eppo'],
  addressWord: ['address', 'adress', 'pata(?! nahi)', 'पता(?! नहीं)', 'முகவரி', 'pincode', 'pin code', 'पिनकोड', 'பின்கோடு'],
  noLandmark: ['no landmark', '(?:koi |any )?landmark (?:nahi|nahin|nhi|illa|illai)', 'none', 'nothing', 'nahi hai', 'nahi pata', 'kuch nahi', 'skip', 'कोई नहीं', 'नहीं है', 'नहीं', 'இல்லை', 'இல்ல'],
  gripe: ['terrible', 'horrible', '(?:bad|poor|third class) service', 'ghatiya', 'nobody (?:called|came|contacted)', 'no one (?:called|came|contacted)', 'did not (?:call|come)', "didn't (?:even )?(?:call|come)", 'why did you', 'not happy', 'disappointed', 'koi (?:aaya|call) (?:hi )?nahi', 'कोई (?:आया|कॉल) (?:ही )?नहीं', 'घटिया', 'யாரும் வரல', 'யாரும் வரவில்லை'],
  excuse: ['missed', 'busy', '(?:in|at) (?:a |the )?(?:meeting|office|work)', 'travell?ing', 'out of (?:town|station)', 'not (?:at )?home', 'office (?:mein|me)', 'ghar (?:pe|par) nahi', 'bahar', 'phone (?:off|silent|switched)', 'घर पर नहीं', 'बाहर', 'ऑफिस', 'வெளியூர்', 'வீட்டில் இல்லை', 'வேலை'],
  past: ['was', 'were', 'missed', 'had', 'tha', 'thi', 'gaya', 'hua', 'था', 'थी', 'थे', 'गया', 'हुआ', 'இருந்தேன்', 'வந்தேன்', 'எடுக்கவில்லை', 'yesterday', 'நேற்று'],
};

const DAYS: [number, string[]][] = [
  [0, ['sunday', 'itwar', 'ravivar', 'ravivaar', 'रविवार', 'इतवार', 'ஞாயிறு', 'ஞாயிற்று', 'nyayiru', 'nyayitru']],
  [1, ['monday', 'mon', 'somwar', 'somvar', 'somvaar', 'सोमवार', 'திங்கள்', 'திங்கட்', 'thingal']],
  [2, ['tuesday', 'tues?', 'mangalwar', 'mangalvar', 'मंगलवार', 'செவ்வாய்', 'sevvai']],
  [3, ['wednesday', 'wed', 'budhwar', 'budhvar', 'बुधवार', 'புதன்', 'budhan']],
  [4, ['thursday', 'thurs?', 'guruwar', 'guruvar', 'गुरुवार', 'बृहस्पतिवार', 'வியாழ', 'viyazhan']],
  [5, ['friday', 'fri', 'shukrawar', 'shukravar', 'शुक्रवार', 'வெள்ளி', 'velli']],
  [6, ['saturday', 'sat', 'shaniwar', 'shanivar', 'शनिवार', 'சனி', 'sani']],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RX = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const NEG_AFTER = '(?!\\s*(?:nahi|nahin|nhi|ko nahi|mat|नहीं|को नहीं|मत|வேண்டாம்|இல்லை|not|is not|won))';
const NEG_BEFORE = '(?<!not |except |instead of |no )';

const REL: [number, string[]][] = [
  [3, ['narso', 'tarso', 'in three days', 'in 3 days', 'after (?:two|2) days', '3 days? later', '(?:teen|3) din (?:baad|ke baad|mein)', '(?:do|2) din ke baad', 'नरसों', 'तीन दिन', '(?:3|तीन) दिन बाद', 'மூன்று நாள்']],
  [2, ['day after tomorrow', 'day after tmrw', 'day after', 'overmorrow', 'parso', 'parson', 'parsoo', 'in (?:two|2) days', '(?:two|2) days? later', '(?:do|2) din (?:baad|mein)', 'परसों', 'दो दिन बाद', 'நாளை மறுநாள்', 'நாளை மறு நாள்', 'நாளன்னைக்கு', 'நாளைக்கு அடுத்த நாள்', 'மறுநாள்', 'naalai marunaal', 'naalannaiku', 'nalanaiku']],
  [1, ['tomorrow', 'tommorow', 'tomorow', 'tommorrow', 'tmrw', 'tmr', 'tmrow', '2moro', 'next day', 'kal', 'kl', 'कल', 'நாளை', 'நாளைக்கு', 'naalai', 'nalai', 'naalaikku', 'nalaiku', 'naalaiku']],
  [0, ['today', 'tonight', 'right now', 'aaj', 'aj', 'abhi (?:bhej|aa|deliver|le)\\S*', 'आज', 'இன்று', 'இன்னைக்கு', 'இன்னிக்கு', 'innaiku', 'inniku', 'indru']],
];

/** Every day mentioned, as a date. Longer phrases are consumed first so "day after tomorrow" is not also "tomorrow". */
function dates(clause: string): string[] {
  let t = clause;
  const out: { i: number; d: string }[] = [];
  const eat = (re: RegExp, f: (m: RegExpExecArray) => string | null) => {
    for (let m; (m = re.exec(t)); ) {
      const d = f(m);
      if (d) out.push({ i: m.index, d });
      t = t.slice(0, m.index) + ' '.repeat(m[0].length).replace(/^ /, '\u0001') + t.slice(m.index + m[0].length);
    }
  };
  const year = ist().getUTCFullYear();
  const mk = (day: number, mon: number) => {
    if (day < 1 || day > 31 || mon < 0 || mon > 11) return null;
    const make = (y: number) => `${y}-${String(mon + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return offsetOf(make(year)) < -180 ? make(year + 1) : make(year);
  };
  eat(/(20\d\d)-(\d\d)-(\d\d)/, (m) => m[0]);
  eat(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH_RX})(?![a-z])`), (m) => mk(+m[1]!, MONTHS.indexOf(m[2]!.slice(0, 3))));
  eat(new RegExp(`(?<![a-z])(${MONTH_RX}) (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)`), (m) => mk(+m[2]!, MONTHS.indexOf(m[1]!.slice(0, 3))));
  eat(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-](?:20)?\d\d)?(?![\d/-])/, (m) => {
    // "22/7" is far more often a house number than a delivery date in July.
    const d = mk(+m[1]!, +m[2]! - 1);
    return d && Math.abs(offsetOf(d)) <= 30 ? d : null;
  });
  eat(/(?<!\d)(\d{1,2})(?:st|nd|rd|th| tarikh| tareekh| तारीख|ம் தேதி|-ம் தேதி)(?! (?:cross|main|floor|block|street|road|phase|stage))(?![a-z])/, (m) => {
    const now = ist();
    const day = +m[1]!;
    const mon = day < now.getUTCDate() ? now.getUTCMonth() + 1 : now.getUTCMonth();
    return mk(day, mon % 12);
  });
  for (const [off, terms] of REL) eat(new RegExp(`${NEG_BEFORE}(?<![\\p{L}\\p{M}\\p{N}])(?:${terms.join('|').replace(/ /g, '\\s+')})(?![a-z])${NEG_AFTER}`, 'iu'), () => isoDay(off));
  for (const [wd, terms] of DAYS)
    eat(new RegExp(`${NEG_BEFORE}(?<![\\p{L}\\p{M}\\p{N}])(next |agle |अगले |அடுத்த )?(?:${terms.join('|')})(?![a-z])${NEG_AFTER}`, 'iu'), () => isoDay((wd - ist().getUTCDay() + 7) % 7 || (wd === 0 || has(clause, REL[3]![1]) ? 0 : 7)));
  return out.sort((a, b) => a.i - b.i).map((x) => x.d);
}

const SLOT_WORDS: [Slot, string[]][] = [
  ['morning', ['morning', 'mrng', 'mrn', 'subah', 'subha', 'savere', 'सुबह', 'सवेरे', 'காலை', 'kaalai', 'kalaila', 'kaalaila', 'before noon', 'before lunch', 'forenoon', 'am']],
  ['afternoon', ['afternoon', 'aftrnoon', '(?<!before )noon', 'after noon', 'lunch ?time', 'after lunch', 'dopahar', 'dopeher', 'dophar', 'dopehar', 'duphar', 'दोपहर', 'மதியம்', 'மத்தியானம்', 'பிற்பகல்', 'madhiyam', 'mathiyam']],
  ['evening', ['evening', 'evng', 'eve', 'night', 'tonight', 'shaam', 'sham', 'shyam ko', 'raat', 'after office', 'after work', 'office ke baad', 'शाम', 'रात', 'மாலை', 'சாயங்காலம்', 'சாயந்திரம்', 'இரவு', 'maalai', 'saayangalam', 'sayangalam', 'saayandhram']],
];
function slots(clause: string): Slot[] {
  const found: { i: number; s: Slot }[] = [];
  for (const [s, terms] of SLOT_WORDS)
    for (const m of clause.matchAll(new RegExp(`${NEG_BEFORE}(?<![\\p{L}\\p{M}\\p{N}])(?:${terms.join('|')})(?![a-z])${NEG_AFTER}`, 'giu'))) if (m[0] !== 'am') found.push({ i: m.index, s });
  const hour = (h: number, mer?: string): Slot => {
    let x = h;
    if (/^p/.test(mer ?? '') && x < 12) x += 12;
    if (!mer && x >= 1 && x <= 7) x += 12;
    if (/^a/.test(mer ?? '') && x === 12) x = 0;
    return x < 12 ? 'morning' : x < 16 ? 'afternoon' : 'evening';
  };
  // "between 4 and 6", "10 to 12 baje": the start of the window decides.
  const span = /(?:between )?(?<![\d,/-])(\d{1,2}) ?(a\.?m|p\.?m)?\.? ?(?:and|to|-|se|से|aur|முதல்) ?(\d{1,2})(?!\d) ?(a\.?m|p\.?m|baje|बजे|மணி)?/iu.exec(clause);
  if (!found.length && span && (span[0].startsWith('between') || span[4])) {
    const from = +span[1]!, to = +span[3]!;
    const mer = span[2] ?? (/^[ap]/i.test(span[4] ?? '') && from < to && to !== 12 ? span[4] : undefined);
    if (from >= 1 && from <= 23) found.push({ i: span.index, s: hour(from, mer?.toLowerCase()) });
  }
  if (!found.length) {
    const m = /(?<![a-z])(?:after|around|by|at|before|post) (\d{1,2})(?=\s*(?:$|tomorrow|today|kal|parso|aaj))/i.exec(clause);
    if (m && +m[1]! >= 1 && +m[1]! <= 23) found.push({ i: m.index, s: hour(+m[1]!) });
  }
  if (!found.length)
    for (const m of clause.matchAll(/(?<![\d,/-])(\d{1,2})(?::\d\d|\.\d\d)?\s*(a\.?m\.?|p\.?m\.?|baje|bje|बजे|o'?clock|மணி|mani)(?![a-z])/giu))
      if (+m[1]! >= 1 && +m[1]! <= 23) found.push({ i: m.index, s: hour(+m[1]!, /^[ap]/i.test(m[2]!) ? m[2]!.toLowerCase() : undefined) });
  return found.sort((a, b) => a.i - b.i).map((x) => x.s);
}
const ANY_TIME = ['any ?time', 'whole day', 'all day', 'kabhi bhi', 'kisi bhi (?:time|samay)', 'pura din', 'poora din', 'कभी भी', 'किसी भी समय', 'पूरे दिन', 'எப்போது வேண்டுமானாலும்', 'எப்ப வேணும்னாலும்', 'epo venalum'];
const FAR = ['next week', 'next month', 'agle hafte', 'agle mahine', 'next to next', 'after (?:a|one|1) week', 'in a week', '(?:4|5|6|7|8|9|10|four|five|six|seven|ten) (?:days?|din|दिन|நாள்)', 'ek hafte', 'hafte baad', 'अगले हफ्ते', 'अगले सप्ताह', 'हफ्ते बाद', 'अगले महीने', 'அடுத்த வாரம்', 'அடுத்த மாதம்', 'adutha vaaram'];
const SOON = ['as soon as possible', 'asap', 'jaldi', 'jldi', 'जल्दी', 'சீக்கிரம்', 'உடனே', 'earliest'];

export interface Nlu {
  lang?: Lang; optOut: boolean; abuse: boolean; annoyed: boolean; notOrdered: boolean; refuse: boolean; wants: boolean; prepaid: boolean;
  promise: boolean; human: boolean; received: boolean; quality: boolean; wrongNumber: boolean; yes: boolean; no: boolean; cash: boolean; addressOk: boolean; thanks: boolean; noLandmark: boolean;
  excuse: boolean; gripe: boolean; question?: 'who' | 'item' | 'amount' | 'status'; addressIssue: boolean; date?: string; far: boolean; slot?: Slot; anyTime: boolean; soon: boolean;
  /** How many words the message has, used to judge whether a bare yes or no is the whole message. */
  words: number;
}

/** A message that is only a day or slot, used by the address parser to skip that part. */
export const isScheduling = (seg: string) => { const t = norm(seg); return dates(t).length > 0 || (slots(t).length > 0 && t.split(' ').length <= 6); };

const ASKING = /\?|(?<![\p{L}\p{M}])(?:who|what|which|kaun|kya|kaisa|कौन|क्या|कैसा|யார்|என்ன)(?![\p{L}\p{M}])/iu;
const COMING = /deliver|come|send|bring|possible|available|(?<![a-z])(?:aa|aana|aao|ao|aaoge|aayega|bhej\w*|la|lao|dena|de|mil\w*|ho|hoga|chalega)(?![a-z])|डिलीवर|आ |आइए|आओ|आना|आएगा|भेज|ला |दे|मिल|வா|வர|அனுப்ப|டெலிவரி|கொண்டு|முடியுமா/iu;
const NOT_CANCEL = /(?:didn't|didnt|did not|never|not) refuse\w*|(?:do not|don't|dont|never|please don't) (?:cancel|return)(?: it)?|cancel (?:mat|na|nahi|nahin) ?(?:karo|karna|kijiye|kar)?|(?:रद्द|कैंसिल|वापस) (?:मत|न) \S+|(?:கேன்சல்|ரத்து) (?:செய்யாதீர்கள்|பண்ணாதீங்க|செய்ய வேண்டாம்|பண்ண வேண்டாம்)/giu;
const NOT_ONLINE = /(?:online|upi|prepaid|link|ऑनलाइन|யுபிஐ|ஆன்லைன்)\S* ?(?:payment |pay )?(?:nahi|nahin|nhi|not|mat|नहीं|வேண்டாம்|முடியாது)|(?:not|don't|dont|can't|cannot|won't|no) (?:want to |able to )?(?:pay )?(?:online|upi|prepaid)|cash (?:hi|only|ready|de dunga|dunga|rakhunga|on delivery)|(?:i will|i'll|will) (?:pay (?:in |by )?|keep |arrange )cash|नकद (?:दूंगा|दे दूंगा|तैयार)|பணம் (?:தயார்|தருகிறேன்)/giu;
const WEAK_REFUSE = /(?<![\p{L}\p{M}])(?:mat (?:bhejo|lao|aana)|मत (?:भेजो|भेजिए|लाओ)|வேண்டாம்|வேணாம்|vendam|vendaam|venam|venaam|(?:don't|dont|do not) want(?: it)?)/iu;
const STRONG_REFUSE = /cancel|return|wapas|vapas|रद्द|कैंसिल|वापस|ரத்து|கேன்சல்|திருப்பி|refuse|not interested/iu;

/** STOP counts when it is the whole message or a whole clause, so "near the bus stop" never opts anyone out. */
const STOP_ONLY = /^(?:(?:please|pls|plz|ok|just|full)\s+)?(?:(?:stop|स्टॉप|स्टाप|ஸ்டாப்)\s*)+(?:please|pls|plz|now|it|this|karo|kar do|bhai|ji|all|करो|பண்ணுங்க|pannunga|panunga)?$/u;
const DAY_OR_SLOT = (t: string) => dates(t).length + slots(t).length > 0;

export function understand(raw: string): Nlu {
  let t = norm(raw);
  const keep = NOT_CANCEL.test(t); NOT_CANCEL.lastIndex = 0;
  if (keep) t = t.replace(NOT_CANCEL, ' ');
  const cash = NOT_ONLINE.test(t); NOT_ONLINE.lastIndex = 0;
  const bare = t.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const optOut = STOP_ONLY.test(bare) || (!DAY_OR_SLOT(t) && t.split(/[,.;!?।\n]+/).some((c) => STOP_ONLY.test(c.trim()))) || /^(?:ab |isko |yeh |ise |இதை )?(?:band karo|band kar do|बंद करो|बंद कीजिए|बंद कर दो|நிறுத்து\S*)$/u.test(bare) || has(t, T.optOut);

  // Read the clauses that talk about the future; "kal ghar pe nahi tha, parso aana" means parso.
  const clauses = t.split(/[,.;!?।\n]+|(?<![\p{L}\p{M}])(?:but|lekin|par|magar|so|isliye|toh|instead|लेकिन|पर|मगर|इसलिए|ஆனால்|அதனால்)(?![\p{L}\p{M}])/u).filter((c) => c.trim());
  const future = clauses.filter((c) => !has(c, T.past));
  const pick = <X>(f: (c: string) => X[]): X | undefined => { const a = future.flatMap(f); return (a.length ? a : clauses.flatMap(f)).at(-1); };
  const futureDates = future.flatMap(dates);
  let date = (futureDates.length ? futureDates : clauses.filter((c) => !has(c, ['yesterday', 'நேற்று'])).flatMap(dates)).at(-1);

  const slot = pick(slots);
  let refuse = has(t, T.refuse);
  if (refuse && (date || slot) && WEAK_REFUSE.test(t) && !STRONG_REFUSE.test(t)) refuse = false;
  // "Who won the match today?" mentions a day but asks for nothing.
  if (date && !slot && ASKING.test(t) && !COMING.test(t)) date = undefined;
  const notOrdered = has(t, T.notOrdered);
  const received = has(t, T.received) && !/(?:nahi|nahin|not|नहीं) (?:mila|received|got|मिला)/.test(t);
  const q = has(t, T.who) ? 'who' : has(t, T.item) ? 'item' : has(t, T.amount) ? 'amount' : has(t, T.status) ? 'status' : undefined;
  const no = has(t, T.no) || /(?:not|isn't) (?:correct|right|ok|okay|fine)/.test(t) || /(?:सही|ठीक) नहीं/.test(t);
  const addressOk = /(?:address|पता|முகவரி|pata) (?:is |to |toh |तो )?(?:already |absolutely |bilkul |बिल्कुल )?(?:correct|right|fine|same|sahi|theek|सही|ठीक|சரி)/iu.test(t) && !/(?:not|isn't) (?:correct|right)|(?:sahi|theek) nahi|(?:सही|ठीक) नहीं|சரியில்லை/.test(t);
  return {
    lang: detectLang(raw), optOut,
    abuse: has(t.replace(/\bbewakoof\b(?! ho)|is (?:this|it) (?:a )?(?:scam|fraud)/g, ' '), T.abuse), annoyed: has(t, T.annoyed),
    notOrdered, refuse, wants: (keep || cash || has(t, T.wants)) && !refuse, prepaid: has(t, T.prepaid) && !cash, promise: has(t, T.promise),
    human: has(t, T.human), received, quality: has(t, T.quality) && !/dimaa?g|दिमाग/.test(t), wrongNumber: has(t, T.wrongNumber),
    yes: has(t, T.yes) && !no, no, cash,
    addressOk, thanks: has(t, T.thanks), noLandmark: has(t, T.noLandmark), excuse: has(t, T.excuse), gripe: has(t, T.gripe), question: q,
    addressIssue: !addressOk && (addressComplaint(raw) || (has(t, T.addressWord) && has(t, ['change', 'update', 'new', 'naya', 'badal\\S*', 'correct', 'नया', 'बदल', 'மாற்ற']))),
    date, far: has(t, FAR), slot, anyTime: has(t, ANY_TIME), soon: has(t, SOON),
    words: bare ? bare.split(' ').length : 0,
  };
}
