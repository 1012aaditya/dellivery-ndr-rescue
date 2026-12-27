/* Photos and voice notes. The photo is read here, in the customer's browser: no outside service sees it. */
const L = {
  en: { where: 'Are you at the delivery address right now?', why: 'We turn your position into a DIGIPIN, a short location code, and give it to the courier. We do not keep tracking you.', here: 'Yes, share it', finding: 'Finding your position…', noloc: 'Your location is blocked or not available. Allow it in your browser, or type a landmark.', rough: 'Your phone only knows the area, not the exact spot. Go near a window or outside and try again, or type a landmark.', found: 'Found, exact to about {m} metres.', reading: 'Reading the sign on your phone…', sign: 'What does the sign say?', none: 'No name found in the photo. Type what the courier will see, like a shop, school or temple.', check: 'Please check the words. The courier will get them as your landmark.', send: 'Send', cancel: 'Cancel', stop: 'Stop', said: 'What did you say? (optional)', hint: 'With the words, you get an answer at once. Without them, a person listens first.', mic: 'The microphone is blocked. Allow it in your browser, or type your message.', bad: 'This photo could not be opened. Try another one.', big: 'This is too large. Try a shorter recording.' },
  hinglish: { where: 'Kya aap abhi delivery address par hain?', why: 'Hum aapki position ko DIGIPIN, ek chhote location code, mein badalkar courier ko dete hain. Hum aapko track nahi karte.', here: 'Haan, share karein', finding: 'Location dhoondh rahe hain…', noloc: 'Location band hai ya nahi mili. Browser mein allow karein, ya landmark likhein.', rough: 'Phone ko sirf ilaaka pata hai, sahi jagah nahi. Khidki ke paas ya bahar jaakar phir try karein, ya landmark likhein.', found: 'Mil gaya, lagbhag {m} metre tak sahi.', reading: 'Aapke phone par board padha ja raha hai…', sign: 'Board par kya likha hai?', none: 'Photo mein naam nahi mila. Likhein ki courier ko kya dikhega, jaise dukaan, school ya mandir.', check: 'Kripya shabd check karein. Courier ko yahi landmark milega.', send: 'Bhejein', cancel: 'Cancel', stop: 'Rokein', said: 'Aapne kya kaha? (zaroori nahi)', hint: 'Likhne par turant jawab milega. Nahi toh pehle hamari team sunegi.', mic: 'Microphone band hai. Browser mein allow karein, ya message likhein.', bad: 'Yeh photo nahi khuli. Doosri photo bhejein.', big: 'Yeh bahut bada hai. Chhoti recording karein.' },
  hi: { where: 'क्या आप अभी डिलीवरी के पते पर हैं?', why: 'हम आपकी जगह को DIGIPIN, एक छोटे लोकेशन कोड, में बदलकर कूरियर को देते हैं। हम आपको ट्रैक नहीं करते।', here: 'हाँ, शेयर करें', finding: 'लोकेशन ढूँढ रहे हैं…', noloc: 'लोकेशन बंद है या नहीं मिली। ब्राउज़र में अनुमति दें, या लैंडमार्क लिखें।', rough: 'फ़ोन को सिर्फ़ इलाका पता है, सही जगह नहीं। खिड़की के पास या बाहर जाकर फिर कोशिश करें, या लैंडमार्क लिखें।', found: 'मिल गया, लगभग {m} मीटर तक सही।', reading: 'आपके फ़ोन पर बोर्ड पढ़ा जा रहा है…', sign: 'बोर्ड पर क्या लिखा है?', none: 'फ़ोटो में नाम नहीं मिला। लिखें कि कूरियर को क्या दिखेगा, जैसे दुकान, स्कूल या मंदिर।', check: 'कृपया शब्द जाँच लें। कूरियर को यही लैंडमार्क मिलेगा।', send: 'भेजें', cancel: 'रद्द करें', stop: 'रोकें', said: 'आपने क्या कहा? (ज़रूरी नहीं)', hint: 'लिखने पर तुरंत जवाब मिलेगा। नहीं तो पहले हमारी टीम सुनेगी।', mic: 'माइक्रोफ़ोन बंद है। ब्राउज़र में अनुमति दें, या मैसेज लिखें।', bad: 'यह फ़ोटो नहीं खुली। दूसरी फ़ोटो भेजें।', big: 'यह बहुत बड़ा है। छोटी रिकॉर्डिंग करें।' },
  ta: { where: 'நீங்கள் இப்போது டெலிவரி முகவரியில் இருக்கிறீர்களா?', why: 'உங்கள் இடத்தை DIGIPIN என்ற சிறிய குறியீடாக மாற்றி கூரியருக்குத் தருகிறோம். உங்களைப் பின்தொடர மாட்டோம்.', here: 'ஆம், பகிர்', finding: 'இருப்பிடம் தேடப்படுகிறது…', noloc: 'இருப்பிடம் தடுக்கப்பட்டுள்ளது அல்லது கிடைக்கவில்லை. உலாவியில் அனுமதிக்கவும், அல்லது அடையாளத்தை எழுதவும்.', rough: 'ஃபோனுக்குப் பகுதி மட்டுமே தெரிகிறது, சரியான இடம் அல்ல. ஜன்னல் அருகில் அல்லது வெளியே சென்று மீண்டும் முயலவும், அல்லது அடையாளத்தை எழுதவும்.', found: 'கிடைத்தது, சுமார் {m} மீட்டர் வரை துல்லியம்.', reading: 'உங்கள் ஃபோனில் பலகை படிக்கப்படுகிறது…', sign: 'பலகையில் என்ன எழுதியுள்ளது?', none: 'படத்தில் பெயர் கிடைக்கவில்லை. கூரியர் எதைப் பார்ப்பார் என எழுதுங்கள்: கடை, பள்ளி அல்லது கோவில்.', check: 'சொற்களைச் சரிபார்க்கவும். கூரியருக்கு இதுவே அடையாளமாகக் கிடைக்கும்.', send: 'அனுப்பு', cancel: 'ரத்து', stop: 'நிறுத்து', said: 'என்ன சொன்னீர்கள்? (கட்டாயமில்லை)', hint: 'எழுதினால் உடனே பதில் கிடைக்கும். இல்லையெனில் முதலில் எங்கள் குழு கேட்கும்.', mic: 'மைக்ரோஃபோன் தடுக்கப்பட்டுள்ளது. உலாவியில் அனுமதிக்கவும், அல்லது எழுதி அனுப்பவும்.', bad: 'இந்தப் படம் திறக்கவில்லை. வேறு படத்தை அனுப்பவும்.', big: 'இது மிகப் பெரியது. சிறிய பதிவை முயலவும்.' },
};
const t = (k) => (L[lang] ?? L.en)[k];
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const MAX_SECONDS = 60;
let session = 0;

function closePanel() { session++; $('att').hidden = true; $('att').replaceChildren(); $('f').hidden = false; }
function openPanel(...kids) { session++; $('att').replaceChildren(...kids); $('att').hidden = false; $('f').hidden = true; return session; }
function fail(key) { closePanel(); $('typing').textContent = t(key); }

/** The box the customer checks before anything is sent. */
function review({ kind, blob, preview, label, help }) {
  const box = make('input', { maxLength: kind === 'photo' ? 80 : 500, autocomplete: 'off' });
  const tip = make('p', { textContent: help });
  tip.setAttribute('role', 'status');
  const ok = make('button', { type: 'button', textContent: t('send') });
  const no = make('button', { type: 'button', className: 'x', textContent: t('cancel') });
  const client_id = crypto.randomUUID();
  let typed = false;
  box.addEventListener('input', () => { typed = true; });
  no.addEventListener('click', () => { URL.revokeObjectURL(preview.src); closePanel(); $('t').focus(); });
  ok.addEventListener('click', () => {
    if (sending) return;
    const text = box.value.trim();
    const body = new FormData();
    for (const [k, v] of Object.entries({ kind, text, typed: typed ? '1' : '0', client_id })) body.append(k, v);
    body.append('file', blob, kind);
    const nodes = [...$('att').childNodes];
    closePanel();
    send({ text, media: { kind, url: preview.src } }, api + '/media', { body }, () => openPanel(...nodes));
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
  const id = openPanel(preview, make('label', {}, label, box), tip, make('div', { className: 'row' }, no, ok));
  return { id, box, tip, typed: () => typed };
}

// ---- Photo ----
/** Redrawing the photo makes it small and leaves its GPS position behind. */
async function shrink(file) {
  const img = make('img', { src: URL.createObjectURL(file) });
  try {
    await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = make('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.85, 0.6, 0.4]) { const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', q)); if (b && b.size < 1_400_000) return b; }
    throw new Error('too large');
  } finally { URL.revokeObjectURL(img.src); }
}
const script = (src) => new Promise((ok, no) => document.head.append(make('script', { src, onload: ok, onerror: no })));
let reader, readerLang;
function getReader() {
  if (readerLang !== lang) { reader = undefined; readerLang = lang; }
  const langs = { hi: ['hin', 'eng'], hinglish: ['eng', 'hin'], ta: ['tam', 'eng'] }[lang] ?? ['eng'];
  reader ??= (async () => {
    if (!window.Tesseract) await script('/ocr/tesseract.min.js');
    const w = await Tesseract.createWorker(langs, 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', workerBlobURL: false });
    await w.setParameters({ tessedit_pageseg_mode: '11' });
    return w;
  })();
  reader.catch(() => { reader = undefined; });
  return reader;
}
/** Keeps the words the reader is sure of, biggest text first, because the name on a sign is its largest line. */
function pickSign(blocks) {
  const lines = (blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => {
    const words = l.words.filter((w) => w.confidence >= 70 && /[\p{L}\p{N}&]/u.test(w.text));
    return { text: words.map((w) => w.text).join(' ').replace(/^[^\p{L}\p{N}]+/u, ''), sure: words.reduce((n, w) => n + w.confidence * w.text.length, 0), h: l.bbox.y1 - l.bbox.y0, y: l.bbox.y0 };
  }).filter((l) => (l.text.match(/\p{L}/gu) ?? []).length >= 3 && (l.text.match(/\d/g) ?? []).length < 7);
  const top = Math.max(0, ...lines.map((l) => l.h));
  const best = lines.filter((l) => l.h >= top * 0.35).sort((a, b) => b.h - a.h).slice(0, 3).sort((a, b) => a.y - b.y);
  return { text: best.map((l) => l.text).join(', ').slice(0, 80), sure: best.reduce((n, l) => n + l.sure, 0) };
}
/** Shop boards are often light text on red or green. Reading the photo in three versions and keeping the surest one finds more of them. */
async function readSign(blob) {
  const w = await getReader();
  const img = await createImageBitmap(blob);
  let best = { text: '', sure: 0 };
  for (const look of ['as it is', 'grey', 'inverted']) {
    const c = make('canvas', { width: img.width, height: img.height }), g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    if (look !== 'as it is') {
      const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
      for (let i = 0; i < p.length; i += 4) { const y = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114; p[i] = p[i + 1] = p[i + 2] = look === 'inverted' ? 255 - y : y; }
      g.putImageData(d, 0, 0);
    }
    const r = pickSign((await w.recognize(c, {}, { blocks: true, text: false })).data.blocks);
    if (r.sure > best.sure) best = r;
  }
  return best.text;
}
$('cam').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  $('typing').textContent = '';
  let blob;
  try { blob = await shrink(file); } catch { return fail('bad'); }
  const r = review({ kind: 'photo', blob, preview: make('img', { src: URL.createObjectURL(blob), alt: '' }), label: t('sign'), help: t('reading') });
  let text = '';
  try {
    text = await readSign(blob);
  } catch { /* The customer types it instead. */ }
  if (r.id !== session) return;
  if (!r.typed()) r.box.value = text;
  r.tip.textContent = t(text ? 'check' : 'none');
  if (!text) r.box.focus();
});

// ---- Voice note ----
const FORMAT = window.MediaRecorder && ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus'].find((x) => MediaRecorder.isTypeSupported(x));
$('mic').hidden = !(FORMAT && navigator.mediaDevices?.getUserMedia);
$('mic').addEventListener('click', async () => {
  $('typing').textContent = '';
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return fail('mic'); }
  const rec = new MediaRecorder(stream, { mimeType: FORMAT, audioBitsPerSecond: 32_000 });
  const parts = [];
  let keep = true;
  const clock = make('div', { id: 'rec', textContent: '● 0:00' });
  const stop = make('button', { type: 'button', textContent: t('stop') });
  const no = make('button', { type: 'button', className: 'x', textContent: t('cancel') });
  const t0 = Date.now();
  const tick = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    clock.textContent = `● ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (s >= MAX_SECONDS) stop.click();
  }, 250);
  stop.addEventListener('click', () => rec.state !== 'inactive' && rec.stop());
  no.addEventListener('click', () => { keep = false; rec.stop(); });
  rec.addEventListener('dataavailable', (e) => parts.push(e.data));
  rec.addEventListener('stop', () => {
    clearInterval(tick);
    for (const x of stream.getTracks()) x.stop();
    if (!keep) return closePanel();
    const blob = new Blob(parts, { type: FORMAT.split(';')[0] });
    if (blob.size > 1_400_000) return fail('big');
    review({ kind: 'voice', blob, preview: make('audio', { controls: true, src: URL.createObjectURL(blob) }), label: t('said'), help: t('hint') });
  });
  openPanel(clock, make('div', { className: 'row' }, no, stop));
  stop.focus();
  rec.start();
});

// ---- Location ----
$('loc').hidden = !navigator.geolocation;
/** Watches for a few seconds, because the first position a phone gives is often the rough one. */
const position = () => new Promise((ok, no) => {
  let best;
  const end = () => { navigator.geolocation.clearWatch(w); clearTimeout(timer); best ? ok(best) : no(new Error('no position')); };
  const timer = setTimeout(end, 12_000);
  const w = navigator.geolocation.watchPosition((p) => {
    if (!best || p.coords.accuracy < best.accuracy) best = p.coords;
    if (best.accuracy <= 15) end();
  }, (e) => { if (e.code === 1 || !best) { best = undefined; end(); } }, { enableHighAccuracy: true, maximumAge: 0 });
});
$('loc').addEventListener('click', () => {
  $('typing').textContent = '';
  const tip = make('p', { textContent: t('why') });
  tip.setAttribute('role', 'status');
  const ok = make('button', { type: 'button', textContent: t('here') });
  const no = make('button', { type: 'button', className: 'x', textContent: t('cancel') });
  const id = openPanel(make('b', { textContent: t('where') }), tip, make('div', { className: 'row' }, no, ok));
  no.addEventListener('click', closePanel);
  ok.focus();
  ok.addEventListener('click', async () => {
    ok.disabled = true;
    tip.textContent = t('finding');
    let p;
    try { p = await position(); } catch { if (id === session) fail('noloc'); return; }
    if (id !== session) return;
    if (p.accuracy > 100) return fail('rough');
    closePanel();
    const body = JSON.stringify({ lat: p.latitude, lon: p.longitude, accuracy: p.accuracy, client_id: crypto.randomUUID() });
    await send({ text: `📍 ${t('found').replace('{m}', Math.max(1, Math.round(p.accuracy)))}` }, api + '/location', { headers: { 'content-type': 'application/json' }, body }, () => {});
  });
});
