/** Wordings that are not in the sample file. Each one broke, or could have broken, an earlier version of the rules. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { freeze, play } from './setup.ts';

let restore: () => void;
before(() => { restore = freeze(); }); // Tuesday 29 December, 10:00
after(() => restore());
const N = 'CUSTOMER_NOT_REACHABLE', A = 'ADDRESS_ISSUE', X = 'CUSTOMER_REFUSED', C = 'COD_NOT_READY';
const [TODAY, WED, THU, FRI] = ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];

const slots: [string, string[], string, string][] = [
  [N, ['Could you come by on Thursday after lunch?', 'Yep that works'], THU, 'afternoon'],
  [N, ["I'll be home the day after tomorrow, any time before noon", 'perfect'], THU, 'morning'],
  [N, ['Is this a scam?', 'ok fine, tomorrow evening', 'Yes, go ahead'], WED, 'evening'],
  [N, ['Not tomorrow, the day after. Evening slot please', 'Yes correct'], THU, 'evening'],
  [N, ['Please deliver between 4 and 6 tomorrow', 'yess'], WED, 'evening'],
  [N, ['Tomorrow works, but only after 5', 'okay'], WED, 'evening'],
  [N, ['Deliver it on Saturday', 'ok Friday 7pm', 'y'], FRI, 'evening'],
  [N, ['aaj hi bhej do na please shaam tak', 'haan bhai'], TODAY, 'evening'],
  [N, ['office se 7 baje aata hu, kal uske baad', 'haan ji'], WED, 'evening'],
  [N, ['कल मैं घर पर नहीं रहूँगा, परसों शाम को भेज दीजिए', 'हाँ सही है'], THU, 'evening'],
  [N, ['कल सुबह नहीं, दोपहर में', 'हां ठीक'], WED, 'afternoon'],
  [N, ['இன்னைக்கு வேண்டாம், நாளைக்கு சாயந்திரம் வாங்க', 'ஆமாங்க'], WED, 'evening'],
  [N, ['velli kizhamai kaalaila vaanga', 'aama correct'], FRI, 'morning'],
  [X, ["I didn't refuse it! Nobody came to my house.", 'tomorrow evening', 'yes'], WED, 'evening'],
  [X, ['galti se mana kar diya, ab chahiye. parso subah', 'haan'], THU, 'morning'],
  [C, ['No online, only cash. Come on Thursday morning', 'yes'], THU, 'morning'],
  [A, ["My address is correct, your boy didn't even come", 'tomorrow morning', 'yes'], WED, 'morning'],
];
for (const [reason, turns, date, slot] of slots) test('slot: ' + turns[0], async () => {
  const r = await play(reason, null, turns);
  assert.deepEqual(r.ship.next_attempt, { date, slot });
  assert.equal(r.writes.filter((w) => w === 'REATTEMPT_SCHEDULED').length, 1);
});

const addresses: [string[], string, string, string][] = [
  [['House no 45, 2nd cross, Indiranagar, Bangalore - 560038. Landmark: Metro station', 'correct'], 'House no 45, 2nd cross, Indiranagar', 'Metro station', '560038'],
  [['H no 23 gali 4 shastri nagar shiv mandir ke samne jaipur 302001', 'haan ji sahi hai'], 'H no 23 gali 4 shastri nagar', 'shiv mandir', '302001'],
  [['எண் 5, அண்ணா நகர் மெயின் ரோடு, பஸ் ஸ்டாப் எதிரில், 600020', 'சரிதான்'], 'எண் 5, அண்ணா நகர் மெயின் ரோடு', 'பஸ் ஸ்டாப்', '600020'],
  [['फ्लैट 302, शांति अपार्टमेंट, सेक्टर 21, बस स्टॉप के पास, 226010', 'जी हाँ'], 'फ्लैट 302, शांति अपार्टमेंट, सेक्टर 21', 'बस स्टॉप', '226010'],
  [['I have moved. New address is 14 Hill Road, Bandra, near Holy Family Hospital, 400021', 'yes'], '14 Hill Road, Bandra', 'Holy Family Hospital', '400021'],
  [["Sure, it's 9 Park Street, 600020. No landmark", 'yes'], '9 Park Street', '', '600020'],
  [['Street is right but the pincode should be 560038 and landmark is Big Bazaar', 'yes'], '108, Civil Lines', 'Big Bazaar', '560038'],
  [['12 Rose Street, near bus stop, 411021', 'change landmark to City Hospital', 'yes'], '12 Rose Street', 'City Hospital', '411021'],
  [['12 Rose Street, near bus stop, 411021', 'no, house number is 21', 'yes'], '21, Rose Street', 'bus stop', '411021'],
];
for (const [turns, line1, landmark, pincode] of addresses) test('address: ' + turns.join(' / '), async () => {
  const r = await play(A, null, turns);
  assert.deepEqual([r.ship.address.line1, r.ship.address.landmark ?? '', r.ship.address.pincode], [line1, landmark, pincode]);
  assert.equal(r.ship.opted_out, false);
});

const ends: [string, string[], string[]][] = [
  [C, ["I'd like to prepay", 'Yes'], ['PAYMENT_LINK_SENT']], [C, ['கையில காசு இல்ல, லிங்க் அனுப்புங்க', 'ஆம்'], ['PAYMENT_LINK_SENT']],
  [X, ["I don't need it anymore, found it cheaper elsewhere", 'Yes send it back'], ['RTO_CONFIRMED']], [X, ['order panala naan', 'aama thiruppi anuppunga'], ['RTO_CONFIRMED']],
  ...["Stop. I don't want your messages", "Don't text me again", 'Remove my number', 'बंद करो ये मैसेज', 'mujhe dobara message mat bhejna', 'இனிமே மெசேஜ் பண்ணாதீங்க', 'stop pannunga'].map((t): [string, string[], string[]] => [N, [t], ['CUSTOMER_OPTED_OUT']]),
  ...['f*** off', 'tum log chutiye ho', 'போடா முட்டாள்', 'wrong number', 'I want to speak to your manager'].map((t): [string, string[], string[]] => [N, [t], []]),
];
for (const [reason, turns, writes] of ends) test('ends: ' + turns[0], async () => {
  const r = await play(reason, null, turns);
  assert.deepEqual(r.writes, writes);
});
