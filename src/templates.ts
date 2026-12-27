import type { Lang } from './config.ts';
import type { Address, Draft, Ndr } from './db.ts';
import { isoDay, weekday, type Slot } from './time.ts';

/**
 * Every word a customer reads comes from this file. The LLM only classifies messages, so it cannot
 * promise a refund, a discount or a delivery time that we did not write here.
 */
type L = Record<Lang, string>;
const pick = (l: Lang, m: L) => m[l];
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

const SLOT: Record<Slot, L> = {
  morning: { en: 'morning', hinglish: 'subah', hi: 'सुबह', ta: 'காலை' },
  afternoon: { en: 'afternoon', hinglish: 'dopahar', hi: 'दोपहर', ta: 'மதியம்' },
  evening: { en: 'evening', hinglish: 'shaam', hi: 'शाम', ta: 'மாலை' },
};
const WD: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
};
const MON: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  hinglish: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
};
export const slotName = (l: Lang, s: Slot) => SLOT[s][l];
export function dayName(l: Lang, date: string): string {
  const rel: Record<number, L> = {
    0: { en: 'today', hinglish: 'aaj', hi: 'आज', ta: 'இன்று' },
    1: { en: 'tomorrow', hinglish: 'kal', hi: 'कल', ta: 'நாளை' },
  };
  const off = [0, 1].find((o) => isoDay(o) === date);
  const full = `${WD[l][weekday(date)]}, ${+date.slice(8)} ${MON[l][+date.slice(5, 7) - 1]}`;
  return off === undefined ? full : `${rel[off]![l]} (${full})`;
}
const when = (l: Lang, date: string, slot: Slot) => `${dayName(l, date)}, ${slotName(l, slot)}`;
export const addressText = (a: Partial<Address> & { digipin?: string }, l: Lang) =>
  [a.line1, a.landmark ? `${pick(l, { en: 'landmark', hinglish: 'landmark', hi: 'लैंडमार्क', ta: 'அடையாளம்' })}: ${a.landmark}` : '', a.digipin && `DIGIPIN ${a.digipin}`, a.city, a.pincode].filter(Boolean).join(', ');

const M = {
  hello: { en: 'Hi {name}, this is Dellivery, about your {brand} order ({item}).', hinglish: 'Namaste {name}, main Dellivery se, aapke {brand} order ({item}) ke baare mein.', hi: 'नमस्ते {name}, मैं Dellivery से, आपके {brand} ऑर्डर ({item}) के बारे में।', ta: 'வணக்கம் {name}, Dellivery-இலிருந்து, உங்கள் {brand} ஆர்டர் ({item}) குறித்து.' },
  helloFormal: { en: 'Dear {name}, this is Dellivery regarding your {brand} order ({item}).', hinglish: '{name} ji, namaste. Yeh sandesh Dellivery ki taraf se aapke {brand} order ({item}) ke liye hai.', hi: '{name} जी, नमस्कार। यह संदेश Dellivery की ओर से आपके {brand} ऑर्डर ({item}) के लिए है।', ta: 'மதிப்பிற்குரிய {name}, உங்கள் {brand} ஆர்டர் ({item}) குறித்து Dellivery-இலிருந்து இந்த செய்தி.' },
  optHint: { en: 'Reply STOP to stop these messages.', hinglish: 'Message band karne ke liye STOP likhein.', hi: 'मैसेज बंद करने के लिए STOP लिखें।', ta: 'செய்திகளை நிறுத்த STOP என அனுப்பவும்.' },
  open_CUSTOMER_NOT_REACHABLE: { en: 'We tried to deliver it but could not reach you. Which day and time suits you: morning, afternoon or evening?', hinglish: 'Hum delivery ke liye aaye the par aapse baat nahi ho payi. Kaunsa din aur time theek rahega: subah, dopahar ya shaam?', hi: 'हम डिलीवरी के लिए आए थे, पर आपसे संपर्क नहीं हो पाया। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?', ta: 'டெலிவரிக்கு வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?' },
  open_FUTURE_DELIVERY_REQUESTED: { en: 'You asked our courier to come later. Which day and time suits you: morning, afternoon or evening?', hinglish: 'Aapne courier ko baad mein aane ko kaha tha. Kaunsa din aur time theek rahega: subah, dopahar ya shaam?', hi: 'आपने कूरियर को बाद में आने को कहा था। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?', ta: 'பிறகு வரச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?' },
  open_ADDRESS_ISSUE: { en: 'Our courier could not find your address. Please send the full address with house number, a landmark and the 6-digit pincode.', hinglish: 'Courier ko aapka address nahi mila. Kripya poora address bhejein: ghar ka number, landmark aur 6 digit ka pincode.', hi: 'कूरियर को आपका पता नहीं मिला। कृपया पूरा पता भेजें: मकान नंबर, लैंडमार्क और 6 अंकों का पिनकोड।', ta: 'கூரியருக்கு உங்கள் முகவரி கிடைக்கவில்லை. வீட்டு எண், அடையாளம் (landmark), 6 இலக்க பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  open_CUSTOMER_REFUSED: { en: 'Our courier noted that the parcel was not accepted. Do you still want it? If yes, tell us a day and time. If not, we will send it back.', hinglish: 'Courier ke mutabik parcel nahi liya gaya. Kya aapko order chahiye? Agar haan, toh din aur time batayein. Agar nahi, toh hum ise wapas bhej denge.', hi: 'कूरियर के अनुसार पार्सल नहीं लिया गया। क्या आपको ऑर्डर चाहिए? अगर हाँ, तो दिन और समय बताएँ। अगर नहीं, तो हम इसे वापस भेज देंगे।', ta: 'பார்சல் பெறப்படவில்லை என்று கூரியர் தெரிவித்தார். உங்களுக்கு ஆர்டர் வேண்டுமா? வேண்டும் என்றால் நாள், நேரம் சொல்லுங்கள். வேண்டாம் என்றால் திருப்பி அனுப்புகிறோம்.' },
  open_COD_NOT_READY: { en: 'The cash of Rs {amount} was not ready when we came. You can pay online with a link, or tell us a day and time to come again for cash.', hinglish: 'Jab hum aaye tab Rs {amount} cash taiyaar nahi tha. Aap link se online pay kar sakte hain, ya cash ke liye din aur time bata dein.', hi: 'जब हम आए तब ₹{amount} नकद तैयार नहीं था। आप लिंक से ऑनलाइन भुगतान कर सकते हैं, या नकद के लिए दिन और समय बता दें।', ta: 'நாங்கள் வந்தபோது ரூ {amount} பணம் தயாராக இல்லை. லிங்க் மூலம் ஆன்லைனில் செலுத்தலாம், அல்லது பணத்திற்கு மீண்டும் வர நாள், நேரம் சொல்லுங்கள்.' },

  askSlot: { en: 'Which day and time should we come? Any day from today to 3 days ahead except Sunday: morning, afternoon or evening.', hinglish: 'Hum kis din aur kis time aayein? Aaj se 3 din tak, Sunday chhodkar: subah, dopahar ya shaam.', hi: 'हम किस दिन और किस समय आएँ? आज से 3 दिन तक, रविवार छोड़कर: सुबह, दोपहर या शाम।', ta: 'எந்த நாள், எந்த நேரம் வரட்டும்? இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர: காலை, மதியம் அல்லது மாலை.' },
  askTime: { en: 'Which time suits you {day}: morning, afternoon or evening?', hinglish: '{day} ko kis time: subah, dopahar ya shaam?', hi: '{day} को किस समय: सुबह, दोपहर या शाम?', ta: '{day} எந்த நேரம்: காலை, மதியம் அல்லது மாலை?' },
  askDay: { en: 'Which day in the {slot}? We can come from today to 3 days ahead, except Sunday.', hinglish: '{slot} ko kis din? Aaj se 3 din tak aa sakte hain, Sunday chhodkar.', hi: '{slot} को किस दिन? आज से 3 दिन तक आ सकते हैं, रविवार छोड़कर।', ta: '{slot} எந்த நாள்? இன்று முதல் 3 நாட்களுக்குள் வரலாம், ஞாயிறு தவிர.' },
  sunday: { en: 'We do not deliver on Sundays.', hinglish: 'Sunday ko delivery nahi hoti.', hi: 'रविवार को डिलीवरी नहीं होती।', ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.' },
  too_far: { en: 'We can only book up to 3 days ahead.', hinglish: 'Hum sirf agle 3 din tak ki booking kar sakte hain.', hi: 'हम केवल अगले 3 दिन तक की बुकिंग कर सकते हैं।', ta: 'அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.' },
  past: { en: 'That time has already passed.', hinglish: 'Woh time nikal chuka hai.', hi: 'वह समय निकल चुका है।', ta: 'அந்த நேரம் கடந்துவிட்டது.' },

  askAddress: { en: 'Please send the full address with house number, a landmark and the 6-digit pincode.', hinglish: 'Kripya poora address bhejein: ghar ka number, landmark aur 6 digit ka pincode.', hi: 'कृपया पूरा पता भेजें: मकान नंबर, लैंडमार्क और 6 अंकों का पिनकोड।', ta: 'வீட்டு எண், அடையாளம் (landmark), 6 இலக்க பின்கோடு உடன் முழு முகவரியை அனுப்புங்கள்.' },
  checkAddress: { en: 'The courier could not find this address: {v}. Please send a landmark nearby, or the correct address. If it is already right, reply "no landmark".', hinglish: 'Courier ko yeh address nahi mila: {v}. Kripya paas ka landmark ya sahi address bhejein. Agar yahi sahi hai, toh "no landmark" likhein.', hi: 'कूरियर को यह पता नहीं मिला: {v}। कृपया पास का लैंडमार्क या सही पता भेजें। अगर यही सही है, तो "no landmark" लिखें।', ta: 'கூரியருக்கு இந்த முகவரி கிடைக்கவில்லை: {v}. அருகிலுள்ள அடையாளம் அல்லது சரியான முகவரியை அனுப்புங்கள். இதுவே சரி என்றால் "no landmark" என அனுப்புங்கள்.' },
  photoRead: { en: 'Thank you for the photo. The sign says: {v}.', hinglish: 'Photo ke liye dhanyavaad. Board par likha hai: {v}.', hi: 'फ़ोटो के लिए धन्यवाद। बोर्ड पर लिखा है: {v}।', ta: 'புகைப்படத்திற்கு நன்றி. பலகையில் உள்ளது: {v}.' },
  photoNoText: { en: 'Thank you for the photo. I could not read a name on it. Please type what the courier will see nearby, like a shop, school or temple.', hinglish: 'Photo ke liye dhanyavaad. Ismein naam padha nahi gaya. Kripya likhein ki paas mein kya hai, jaise dukaan, school ya mandir.', hi: 'फ़ोटो के लिए धन्यवाद। इसमें नाम पढ़ा नहीं गया। कृपया लिखें कि पास में क्या है, जैसे दुकान, स्कूल या मंदिर।', ta: 'புகைப்படத்திற்கு நன்றி. அதில் பெயரைப் படிக்க முடியவில்லை. அருகில் என்ன உள்ளது என எழுதுங்கள், உதாரணமாக கடை, பள்ளி அல்லது கோவில்.' },
  voiceToDesk: { en: 'Thank you for the voice note. A person from our team will listen to it and reply here. For a faster answer, you can type your message.', hinglish: 'Voice note ke liye dhanyavaad. Hamari team se koi ise sunkar yahan reply karega. Jaldi jawab ke liye aap likh bhi sakte hain.', hi: 'वॉइस नोट के लिए धन्यवाद। हमारी टीम से कोई इसे सुनकर यहाँ जवाब देगा। जल्दी जवाब के लिए आप लिख भी सकते हैं।', ta: 'குரல் பதிவுக்கு நன்றி. எங்கள் குழுவிலிருந்து ஒருவர் அதைக் கேட்டு இங்கே பதிலளிப்பார். விரைவான பதிலுக்கு நீங்கள் எழுதியும் அனுப்பலாம்.' },
  askLandmark: { en: 'Is there a landmark nearby, like a shop, school or temple? If there is none, reply "no landmark".', hinglish: 'Paas mein koi landmark hai, jaise dukaan, school ya mandir? Agar nahi, toh "no landmark" likhein.', hi: 'पास में कोई लैंडमार्क है, जैसे दुकान, स्कूल या मंदिर? अगर नहीं, तो "no landmark" लिखें।', ta: 'அருகில் கடை, பள்ளி அல்லது கோவில் போன்ற அடையாளம் உள்ளதா? இல்லை என்றால் "no landmark" என அனுப்புங்கள்.' },
  askPincode: { en: 'What is the 6-digit pincode for this address?', hinglish: 'Is address ka 6 digit ka pincode kya hai?', hi: 'इस पते का 6 अंकों का पिनकोड क्या है?', ta: 'இந்த முகவரியின் 6 இலக்க பின்கோடு என்ன?' },
  badPincode: { en: '{pin} is not a valid pincode. A pincode has 6 digits. Please send the correct one.', hinglish: '{pin} sahi pincode nahi hai. Pincode 6 digit ka hota hai. Kripya sahi pincode bhejein.', hi: '{pin} सही पिनकोड नहीं है। पिनकोड 6 अंकों का होता है। कृपया सही पिनकोड भेजें।', ta: '{pin} சரியான பின்கோடு அல்ல. பின்கோடு 6 இலக்கங்கள். சரியான பின்கோடை அனுப்புங்கள்.' },
  notServiceable: { en: 'Sorry, we do not deliver to pincode {pin}. Please check it, or send another address we can deliver to.', hinglish: 'Maaf kijiye, pincode {pin} par hamari delivery nahi hai. Kripya pincode check karein, ya koi aur address bhejein.', hi: 'माफ़ कीजिए, पिनकोड {pin} पर हमारी डिलीवरी नहीं है। कृपया पिनकोड जाँचें, या कोई और पता भेजें।', ta: 'மன்னிக்கவும், {pin} பின்கோடுக்கு எங்கள் டெலிவரி இல்லை. பின்கோடை சரிபார்க்கவும், அல்லது வேறு முகவரி அனுப்புங்கள்.' },

  please: { en: 'Please confirm:', hinglish: 'Kripya confirm karein:', hi: 'कृपया पुष्टि करें:', ta: 'உறுதி செய்யவும்:' },
  lineAddress: { en: 'Address: {v}', hinglish: 'Address: {v}', hi: 'पता: {v}', ta: 'முகவரி: {v}' },
  lineContact: { en: 'Backup number: ending {v}', hinglish: 'Doosra number: aakhri ank {v}', hi: 'दूसरा नंबर: आखिरी अंक {v}', ta: 'மாற்று எண்: கடைசி இலக்கங்கள் {v}' },
  askContact: { en: 'This parcel has already failed {n} times. To be safe, you can add a second number for the courier, like: YES 98XXXXXXXX.', hinglish: 'Yeh parcel {n} baar deliver nahi ho paya hai. Aap courier ke liye doosra number bhi de sakte hain, jaise: HAAN 98XXXXXXXX.', hi: 'यह पार्सल {n} बार डिलीवर नहीं हो पाया है। आप कूरियर के लिए दूसरा नंबर भी दे सकते हैं, जैसे: हाँ 98XXXXXXXX।', ta: 'இந்த பார்சல் {n} முறை டெலிவரி ஆகவில்லை. கூரியருக்கு மாற்று எண்ணையும் தரலாம், உதாரணம்: ஆம் 98XXXXXXXX.' },
  contactSaved: { en: 'Thank you. The courier can also call the number ending {v}.', hinglish: 'Dhanyavaad. Courier {v} par khatam hone wale number par bhi call kar sakta hai.', hi: 'धन्यवाद। कूरियर {v} पर खत्म होने वाले नंबर पर भी कॉल कर सकता है।', ta: 'நன்றி. {v} என முடியும் எண்ணையும் கூரியர் அழைக்கலாம்.' },
  nudge: { en: 'To help the courier find your door, please send a landmark nearby, or share your location here. If there is nothing to add, you are all set.', hinglish: 'Courier ko ghar dhoondhne mein madad ke liye paas ka landmark bhejein, ya yahan apni location share karein. Kuch jodna na ho toh sab ho gaya hai.', hi: 'कूरियर को घर ढूँढने में मदद के लिए पास का लैंडमार्क भेजें, या यहाँ अपनी लोकेशन शेयर करें। कुछ जोड़ना न हो तो सब हो गया है।', ta: 'கூரியர் உங்கள் வீட்டைக் கண்டுபிடிக்க, அருகிலுள்ள அடையாளத்தை அனுப்புங்கள் அல்லது இங்கே இருப்பிடத்தைப் பகிருங்கள். சேர்க்க எதுவும் இல்லை என்றால், எல்லாம் முடிந்தது.' },
  locationRead: { en: 'Thank you. Your location gives this exact code for the courier: {v}.', hinglish: 'Dhanyavaad. Aapki location ka courier ke liye exact code hai: {v}.', hi: 'धन्यवाद। आपकी लोकेशन का कूरियर के लिए सटीक कोड है: {v}।', ta: 'நன்றி. கூரியருக்கான உங்கள் இருப்பிடத்தின் துல்லியமான குறியீடு: {v}.' },
  locationFar: { en: 'This location is far from {city}, where the parcel is going. Please share it when you are at the delivery address, or send a landmark.', hinglish: 'Yeh location {city} se door hai, jahan parcel jaana hai. Delivery address par hone par share karein, ya landmark bhejein.', hi: 'यह लोकेशन {city} से दूर है, जहाँ पार्सल जाना है। डिलीवरी के पते पर होने पर शेयर करें, या लैंडमार्क भेजें।', ta: 'இந்த இருப்பிடம் பார்சல் செல்ல வேண்டிய {city} நகரிலிருந்து தொலைவில் உள்ளது. டெலிவரி முகவரியில் இருக்கும்போது பகிருங்கள், அல்லது அடையாளத்தை அனுப்புங்கள்.' },
  lineSlot: { en: 'Delivery: {v}', hinglish: 'Delivery: {v}', hi: 'डिलीवरी: {v}', ta: 'டெலிவரி: {v}' },
  linePrepaid: { en: 'Payment: online, Rs {v}, by a payment link', hinglish: 'Payment: online, Rs {v}, payment link se', hi: 'भुगतान: ऑनलाइन, ₹{v}, पेमेंट लिंक से', ta: 'கட்டணம்: ஆன்லைன், ரூ {v}, பேமெண்ட் லிங்க் மூலம்' },
  yesNo: { en: 'Is this correct? Reply YES, or tell me what to change.', hinglish: 'Kya yeh sahi hai? HAAN likhein, ya batayein kya badalna hai.', hi: 'क्या यह सही है? हाँ लिखें, या बताएँ क्या बदलना है।', ta: 'இது சரியா? ஆம் என அனுப்புங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.' },
  askRto: { en: 'Understood. Should I cancel the delivery and send the parcel back to {brand}? Reply YES to confirm.', hinglish: 'Theek hai. Kya main delivery cancel karke parcel {brand} ko wapas bhej doon? Confirm karne ke liye HAAN likhein.', hi: 'ठीक है। क्या मैं डिलीवरी रद्द करके पार्सल {brand} को वापस भेज दूँ? पुष्टि के लिए हाँ लिखें।', ta: 'புரிந்தது. டெலிவரியை ரத்து செய்து பார்சலை {brand}-க்கு திருப்பி அனுப்பட்டுமா? உறுதி செய்ய ஆம் என அனுப்புங்கள்.' },
  askRtoNotOrdered: { en: 'Sorry about that. Sometimes a family member places the order ({item} from {brand}). If nobody did, should I send it back? Reply YES to confirm.', hinglish: 'Maaf kijiye. Kabhi kabhi ghar mein kisi aur ne order kiya hota hai ({brand} ka {item}). Agar kisi ne nahi kiya, toh kya main ise wapas bhej doon? HAAN likhein.', hi: 'माफ़ कीजिए। कभी-कभी घर में किसी और ने ऑर्डर किया होता है ({brand} का {item})। अगर किसी ने नहीं किया, तो क्या मैं इसे वापस भेज दूँ? पुष्टि के लिए हाँ लिखें।', ta: 'மன்னிக்கவும். சில நேரம் வீட்டில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம் ({brand}, {item}). யாரும் செய்யவில்லை என்றால், திருப்பி அனுப்பட்டுமா? உறுதி செய்ய ஆம் என அனுப்புங்கள்.' },
  noWorry: { en: 'No problem.', hinglish: 'Koi baat nahi.', hi: 'कोई बात नहीं।', ta: 'பரவாயில்லை.' },
  whatChange: { en: 'No problem. What should I change?', hinglish: 'Koi baat nahi. Kya badalna hai?', hi: 'कोई बात नहीं। क्या बदलना है?', ta: 'பரவாயில்லை. என்ன மாற்ற வேண்டும்?' },

  doneAddress: { en: 'Your address is updated: {v}.', hinglish: 'Aapka address update ho gaya hai: {v}.', hi: 'आपका पता अपडेट हो गया है: {v}।', ta: 'உங்கள் முகவரி புதுப்பிக்கப்பட்டது: {v}.' },
  donePrepaid: { en: 'Your order is switched to online payment. Pay Rs {v} here: {link}', hinglish: 'Aapka order online payment par badal diya hai. Rs {v} yahan pay karein: {link}', hi: 'आपका ऑर्डर ऑनलाइन भुगतान पर बदल दिया गया है। ₹{v} यहाँ भुगतान करें: {link}', ta: 'உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. ரூ {v} இங்கே செலுத்துங்கள்: {link}' },
  doneSlot: { en: 'Booked. Our courier will come again: {v}.', hinglish: 'Book ho gaya. Courier dobara aayega: {v}.', hi: 'बुक हो गया। कूरियर दोबारा आएगा: {v}।', ta: 'பதிவு செய்யப்பட்டது. கூரியர் மீண்டும் வருவார்: {v}.' },
  doneRto: { en: 'Done. The delivery is cancelled and the parcel will go back to {brand}. You do not need to do anything.', hinglish: 'Ho gaya. Delivery cancel hai aur parcel {brand} ko wapas jaayega. Aapko kuch nahi karna hai.', hi: 'हो गया। डिलीवरी रद्द है और पार्सल {brand} को वापस जाएगा। आपको कुछ नहीं करना है।', ta: 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, பார்சல் {brand}-க்கு திரும்பும். நீங்கள் எதுவும் செய்ய வேண்டாம்.' },
  pending: { en: 'I have noted this. Our system is slow right now, so it is not booked yet. I will message you here once it is done.', hinglish: 'Maine note kar liya hai. System abhi slow hai, isliye abhi book nahi hua hai. Hote hi yahan message karunga.', hi: 'मैंने नोट कर लिया है। सिस्टम अभी धीमा है, इसलिए अभी बुक नहीं हुआ है। होते ही यहाँ बताऊँगा।', ta: 'குறித்துக்கொண்டேன். எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது, இன்னும் பதிவாகவில்லை. முடிந்ததும் இங்கே தெரிவிக்கிறேன்.' },
  failed: { en: 'Sorry, I could not save this change. Our team will take over here.', hinglish: 'Maaf kijiye, yeh badlaav save nahi ho paya. Hamari team yahan aapki madad karegi.', hi: 'माफ़ कीजिए, यह बदलाव सेव नहीं हो पाया। हमारी टीम यहाँ आपकी मदद करेगी।', ta: 'மன்னிக்கவும், இந்த மாற்றத்தைச் சேமிக்க முடியவில்லை. எங்கள் குழு இங்கே உதவும்.' },

  noPromise: { en: 'I am not able to offer any discount, refund or free service. I can arrange another delivery, or send the parcel back.', hinglish: 'Main koi discount, refund ya free service nahi de sakta. Main dobara delivery karwa sakta hoon, ya parcel wapas bhej sakta hoon.', hi: 'मैं कोई छूट, रिफंड या मुफ़्त सेवा नहीं दे सकता। मैं दोबारा डिलीवरी करवा सकता हूँ, या पार्सल वापस भेज सकता हूँ।', ta: 'தள்ளுபடி, ரீஃபண்ட் அல்லது இலவச சேவை எதுவும் என்னால் தர முடியாது. மீண்டும் டெலிவரி ஏற்பாடு செய்யலாம், அல்லது பார்சலை திருப்பி அனுப்பலாம்.' },
  whichOne: { en: 'Which would you like?', hinglish: 'Aap kya chahenge?', hi: 'आप क्या चाहेंगे?', ta: 'எது வேண்டும்?' },
  optOut: { en: 'You will not get any more messages from us about this. Thank you.', hinglish: 'Ab aapko hamari taraf se koi message nahi aayega. Dhanyavaad.', hi: 'अब आपको हमारी ओर से कोई मैसेज नहीं आएगा। धन्यवाद।', ta: 'இனி எங்களிடமிருந்து உங்களுக்கு செய்தி வராது. நன்றி.' },
  closeAbuse: { en: 'I am sorry for the trouble. I will not keep messaging you. If you need help with this order, reply HELP and a person from our team will answer here.', hinglish: 'Pareshani ke liye maaf kijiye. Main aur message nahi karunga. Is order mein madad chahiye toh HELP likhein, hamari team yahan jawab degi.', hi: 'परेशानी के लिए माफ़ कीजिए। मैं और मैसेज नहीं करूँगा। इस ऑर्डर में मदद चाहिए तो HELP लिखें, हमारी टीम यहाँ जवाब देगी।', ta: 'சிரமத்திற்கு மன்னிக்கவும். மேலும் செய்தி அனுப்ப மாட்டேன். இந்த ஆர்டருக்கு உதவி தேவைப்பட்டால் HELP என அனுப்புங்கள், எங்கள் குழு இங்கே பதிலளிக்கும்.' },
  quality: { en: 'Sorry for the trouble. A person from our team will check this with you here.', hinglish: 'Pareshani ke liye maaf kijiye. Hamari team se koi yahan aapse baat karke check karega.', hi: 'परेशानी के लिए माफ़ कीजिए। हमारी टीम से कोई यहाँ आपसे बात करके जाँच करेगा।', ta: 'சிரமத்திற்கு மன்னிக்கவும். எங்கள் குழுவிலிருந்து ஒருவர் இங்கே உங்களிடம் பேசி சரிபார்ப்பார்.' },
  human: { en: 'Sure. A person from our team will reply to you here.', hinglish: 'Zaroor. Hamari team se koi aapko yahan reply karega.', hi: 'ज़रूर। हमारी टीम से कोई आपको यहाँ जवाब देगा।', ta: 'சரி. எங்கள் குழுவிலிருந்து ஒருவர் இங்கே பதிலளிப்பார்.' },
  received: { en: 'Thank you for telling us. Our records say it was not delivered, so our team will check this.', hinglish: 'Batane ke liye dhanyavaad. Hamare record mein yeh deliver nahi hua hai, isliye hamari team check karegi.', hi: 'बताने के लिए धन्यवाद। हमारे रिकॉर्ड में यह डिलीवर नहीं हुआ है, इसलिए हमारी टीम जाँच करेगी।', ta: 'தெரிவித்ததற்கு நன்றி. எங்கள் பதிவில் இது டெலிவரி ஆகவில்லை, எனவே எங்கள் குழு சரிபார்க்கும்.' },
  wrongNumber: { en: 'Sorry for the disturbance. I will not message this number about the order again.', hinglish: 'Takleef ke liye maaf kijiye. Is order ke liye is number par ab message nahi aayega.', hi: 'तकलीफ़ के लिए माफ़ कीजिए। इस ऑर्डर के लिए इस नंबर पर अब मैसेज नहीं आएगा।', ta: 'தொந்தரவுக்கு மன்னிக்கவும். இந்த ஆர்டர் குறித்து இந்த எண்ணுக்கு இனி செய்தி வராது.' },
  redirect: { en: 'I can only help with the delivery of your {brand} order.', hinglish: 'Main sirf aapke {brand} order ki delivery mein madad kar sakta hoon.', hi: 'मैं केवल आपके {brand} ऑर्डर की डिलीवरी में मदद कर सकता हूँ।', ta: 'உங்கள் {brand} ஆர்டரின் டெலிவரிக்கு மட்டுமே என்னால் உதவ முடியும்.' },
  toOps: { en: 'I am not able to follow, so I am passing this to our team. They will reply to you here.', hinglish: 'Main theek se samajh nahi pa raha, isliye hamari team ko bhej raha hoon. Woh yahan reply karenge.', hi: 'मैं ठीक से समझ नहीं पा रहा, इसलिए हमारी टीम को भेज रहा हूँ। वे यहाँ जवाब देंगे।', ta: 'எனக்கு சரியாகப் புரியவில்லை, எனவே எங்கள் குழுவுக்கு அனுப்புகிறேன். அவர்கள் இங்கே பதிலளிப்பார்கள்.' },
  notAllowed: { en: 'I cannot do that for this order, so our team will help you here.', hinglish: 'Is order ke liye main yeh nahi kar sakta, hamari team yahan madad karegi.', hi: 'इस ऑर्डर के लिए मैं यह नहीं कर सकता, हमारी टीम यहाँ मदद करेगी।', ta: 'இந்த ஆர்டருக்கு என்னால் அதைச் செய்ய முடியாது, எங்கள் குழு இங்கே உதவும்.' },
  who: { en: 'I am the automated assistant of Dellivery, the courier for your {brand} order.', hinglish: 'Main Dellivery ka automated assistant hoon. Hum aapke {brand} order ke courier hain.', hi: 'मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ। हम आपके {brand} ऑर्डर के कूरियर हैं।', ta: 'நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் {brand} ஆர்டரின் கூரியர் நாங்கள்.' },
  item: { en: 'It is your {brand} order: {item}, Rs {amount}.', hinglish: 'Yeh aapka {brand} ka order hai: {item}, Rs {amount}.', hi: 'यह आपका {brand} का ऑर्डर है: {item}, ₹{amount}।', ta: 'இது உங்கள் {brand} ஆர்டர்: {item}, ரூ {amount}.' },
  amount: { en: 'The amount to pay is Rs {amount}.', hinglish: 'Aapko Rs {amount} dena hai.', hi: 'आपको ₹{amount} देना है।', ta: 'செலுத்த வேண்டிய தொகை ரூ {amount}.' },
  status: { en: 'Your parcel is with us. The last delivery attempt did not succeed.', hinglish: 'Aapka parcel hamare paas hai. Pichhli baar delivery nahi ho payi.', hi: 'आपका पार्सल हमारे पास है। पिछली बार डिलीवरी नहीं हो पाई।', ta: 'உங்கள் பார்சல் எங்களிடம் உள்ளது. கடைசி டெலிவரி முயற்சி வெற்றி பெறவில்லை.' },
  statusBooked: { en: 'Your parcel is booked for delivery {v}.', hinglish: 'Aapki delivery book hai: {v}.', hi: 'आपकी डिलीवरी बुक है: {v}।', ta: 'உங்கள் டெலிவரி பதிவாகியுள்ளது: {v}.' },
  thanks: { en: 'Thank you. Message here if you want to change anything.', hinglish: 'Dhanyavaad. Kuch badalna ho toh yahan message karein.', hi: 'धन्यवाद। कुछ बदलना हो तो यहाँ मैसेज करें।', ta: 'நன்றி. ஏதாவது மாற்ற வேண்டும் என்றால் இங்கே செய்தி அனுப்புங்கள்.' },
  sorry: { en: 'Sorry for the trouble.', hinglish: 'Pareshani ke liye maaf kijiye.', hi: 'परेशानी के लिए माफ़ कीजिए।', ta: 'சிரமத்திற்கு மன்னிக்கவும்.' },
  reminder: { en: 'A reminder about your {brand} order. We are waiting for your reply to deliver it.', hinglish: 'Aapke {brand} order ke liye ek reminder. Delivery ke liye aapke jawab ka intezaar hai.', hi: 'आपके {brand} ऑर्डर के लिए एक रिमाइंडर। डिलीवरी के लिए आपके जवाब का इंतज़ार है।', ta: 'உங்கள் {brand} ஆர்டர் குறித்த நினைவூட்டல். டெலிவரி செய்ய உங்கள் பதிலுக்காகக் காத்திருக்கிறோம்.' },
} satisfies Record<string, L>;
export type Key = keyof typeof M;
export const MESSAGES = M;

export const say = (l: Lang, k: Key, v: Record<string, string | number> = {}) => fill(pick(l, M[k]), v);
export const vars = (n: Ndr) => ({ name: n.customer.name.split(' ')[0]!, brand: n.brand, item: n.items.map((i) => i.name).join(', '), amount: n.cod_amount });
export const whenText = when;

export function opening(l: Lang, n: Ndr, tone: 'friendly' | 'formal'): string {
  const key = `open_${n.reason_code}` as Key;
  const v = vars(n);
  return `${say(l, tone === 'formal' ? 'helloFormal' : 'hello', v)}\n${say(l, key in M ? key : 'open_CUSTOMER_NOT_REACHABLE', v)}\n${say(l, 'optHint')}`;
}
/** `failed` is set for a last-chance parcel and invites a backup number. */
export function proposal(l: Lang, n: Ndr, d: Draft, contact?: string, failed?: number): string {
  if (d.rto) return say(l, d.rto === 'not_ordered' ? 'askRtoNotOrdered' : 'askRto', vars(n));
  const lines = [say(l, 'please')];
  if (d.address) lines.push(say(l, 'lineAddress', { v: addressText(d.address, l) }));
  if (d.prepaid) lines.push(say(l, 'linePrepaid', { v: n.cod_amount }));
  if (d.date && d.slot) lines.push(say(l, 'lineSlot', { v: when(l, d.date, d.slot) }));
  if (contact) lines.push(say(l, 'lineContact', { v: contact.slice(-4) }));
  lines.push(say(l, 'yesNo'));
  if (failed && !contact && d.date) lines.push(say(l, 'askContact', { n: failed }));
  return lines.join('\n');
}
