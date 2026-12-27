# Architecture

**One rule shapes the design: the language model never acts and never speaks.** It only labels a message that the rules could not read. Code decides what happens next, and every sentence the customer sees comes from [`src/templates.ts`](src/templates.ts). So no prompt can make the agent promise a refund.

- [The whole system](#the-whole-system)
- [One customer message, step by step](#one-customer-message-step-by-step)
- [What Claude gets to see](#what-claude-gets-to-see)
- [Writing to the TMS once](#writing-to-the-tms-once)
- [Life of a conversation](#life-of-a-conversation)
- [Last-chance parcels](#last-chance-parcels)
- [Exact location code](#exact-location-code)
- [Photos and voice notes](#photos-and-voice-notes)
- [Data model](#data-model)
- [Trade-offs](#trade-offs)
- [How well does it understand new wording](#how-well-does-it-understand-new-wording)

## The whole system

```mermaid
flowchart TB
  customer(["Customer"]) <--> http
  desk(["NDR desk"]) <--> http
  tests(["Automated tests"]) --> http

  subgraph app["One Node process, one SQLite file"]
    http["HTTP server<br/>chat, console, test hooks"] --> agent["Agent<br/>ask, read back, confirm"]
    agent -. "only if the rules are unsure" .-> mask["Masking"]
    agent --> rules["Rules<br/>4 languages, addresses"]
    jobs["Jobs<br/>poll, first contact, reminders"] --> agent
    agent --> outbox["Write outbox"]
  end

  mask -.-> claude["Claude API<br/>optional"]
  outbox -- "each write with its own key" --> tms[("Dellivery TMS")]
  jobs -- "read new NDRs" --> tms
```

New NDRs arrive in two ways, because the TMS team said that its webhook drops events. The webhook calls the HTTP server and is fast. Polling, once a minute, finds what it missed.

| File | Job |
|---|---|
| `src/server.ts`, `public/` | HTTP API, customer chat, ops console |
| `src/agent.ts` | The conversation: ask, read back, confirm, write, remind once, hand over |
| `src/nlu.ts`, `src/address.ts` | Reads days, slots, refusals and addresses in four languages, on our own server |
| `src/llm.ts`, `src/pii.ts` | The fallback classifier, and the masking in front of it |
| `src/writes.ts` | Outbox: stores the write and its key first, then sends it, and checks the result |
| `src/tms.ts` | TMS client: retries with backoff, `retry-after`, 30 requests a minute, pagination |
| `src/jobs.ts` | Polling, first contact, reminders, outbox retries |
| `src/digipin.ts` | India Post location codes, both ways |
| `src/media.ts`, `public/attach.js` | Photos and voice notes: reading signs, checking files, deleting them |
| `src/metrics.ts` | The numbers at the top of the console |
| `src/db.ts`, `src/config.ts`, `config/brands.json` | Tables, settings, and tone, languages and allowed actions per brand |

## One customer message, step by step

```mermaid
flowchart TD
  msg["Customer message"] --> sure{"Did the rules<br/>understand it?"}
  sure -- "no, and a Claude key is set" --> label["Claude labels<br/>the masked message"]
  sure -- "yes, or no key" --> plan
  label --> plan{"What does the<br/>customer want?"}
  plan -- "STOP" --> block["Block here first,<br/>then in the TMS"]
  plan -- "damaged parcel, a person,<br/>or not understood 3 times" --> person["To the desk"]
  plan -- "something is missing" --> ask["Ask one question"]
  plan -- "all clear" --> readback["Read back slot,<br/>address or payment"]
  readback -- "yes" --> write["Write to the TMS"] --> done["Tell the customer<br/>what is booked"]
  readback -- "changes something" --> msg
```

Nothing is written before a yes, except a STOP. The read-back is what keeps a misread message from becoming a wrong booking.

## What Claude gets to see

```mermaid
flowchart LR
  a["Asha here, mummy will be<br/>home once her class<br/>gets over"] --> m["Masking<br/>on our server"]
  m --> b["[NAME] here, mummy will be<br/>home once her class<br/>gets over"]
  b --> c["Claude"]
  c --> d["Labels, for example:<br/>wants delivery, no day given"]
  d --> e["Our code<br/>asks for a day"]
```

- Claude is asked only when the rules are unsure, and never when a message was read as an address.
- Names, phone numbers, emails, pincodes, addresses, DIGIPIN codes and coordinates are replaced by tags first. `test/safety.test.ts` reads the outgoing request and checks.
- The answer is a fixed set of labels. No text from the model reaches a customer.
- Photos and voice notes are never sent.
- If Claude is slow or down, the rules answer alone.

## Writing to the TMS once

The TMS sometimes applies a write and then loses the reply. Each write is stored with a new key before the first attempt, and every retry uses the same key, also after a restart.

```mermaid
sequenceDiagram
  participant C as Customer
  participant A as Agent
  participant O as Outbox (SQLite)
  participant T as TMS
  C->>A: yes
  A->>O: store the write and key K
  O->>T: re-attempt, key K
  T--xO: applied, but the reply is lost
  O->>T: same write, same key K
  T-->>O: the first result again, no second booking
  O->>O: does the reply show this date and slot?
  O-->>A: done
  A-->>C: Booked for tomorrow evening
  Note over O,T: If the TMS stays down, the customer hears that nothing is booked yet.<br/>The outbox keeps trying, and the agent confirms when the write lands.
```

Three things about the TMS that its docs do not say, found by testing it:

- An idempotency key is shared by the whole account, and the body is ignored on a replay. A key made from the AWB alone would return the old booking when a customer changes the slot.
- Updating the address or the payment mode does not close the NDR. So the agent goes on to ask for a slot.
- After an opt-out, every other write is refused.

## Life of a conversation

```mermaid
stateDiagram-v2
  direction LR
  [*] --> active: first message
  active --> resolved: booked, or return confirmed
  active --> needs_ops: agent stuck, or silence
  active --> closed: customer is upset
  needs_ops --> active: silent customer answers
  needs_ops --> human: desk takes over
  human --> resolved: given back after a booking
  human --> active: given back
  resolved --> [*]
```

One more state is not in the picture. **`opted_out`**: a STOP leads there from every state, and nothing leads out. The desk can also take over an active conversation, or book from the console without taking over, and a closed one opens again when the customer writes.

While a person has taken over, the agent stays silent and only a STOP still has an effect. A resolved conversation stays open for changes: a customer can still move the slot.

## Last-chance parcels

A parcel that failed twice is close to being lost. ClickPost, a delivery software company, [reports](https://www.clickpost.ai/blog/ndr-failed-delivery-statistics-india) that 45.5% of its customers' parcels go back after a second failure and 88.5% after three or more. In the sample pack 1,015 of 2,000 NDRs are at their second failure. For these:

- The agent contacts them first and reads back the full address with the slot, even when the address was not the problem.
- It invites a second phone number in the same message ("YES 98XXXXXXXX"). The number travels to the TMS in the booking note. The chat shows only its last four digits.
- After the booking is safe, it asks once for a landmark or a location.
- Silence brings a reminder after 1 hour and a person after 2, instead of 2 and 4. The console marks these parcels and puts them on top.

None of this blocks a booking: a plain "yes" still books at once. `LAST_CHANCE_FROM` and `LAST_CHANCE_WAIT_MIN` change the rule.

## Exact location code

The pin button asks if the customer is at the delivery address, reads the phone's position, and turns it into a [DIGIPIN](https://github.com/INDIAPOST-gov/digipin), India Post's open ten-character code for a square of about 4 m by 4 m. After the customer's yes it goes to the TMS at the end of the landmark, because the address has no field for it. Customers can also type a DIGIPIN they already know.

- The code is calculated on our server with India Post's published method. The tests compare it with results from the official code.
- A phone is less exact than the code: often 5 to 20 metres. A position worse than 100 metres is refused, and so is one more than 60 km from the parcel's city.
- We keep the code, not the coordinates. Codes and coordinates are masked before an LLM call and in logs. The phone's own location service, usually Google's or Apple's, finds the position, and we cannot change that.

```mermaid
flowchart LR
  tap["Customer taps the pin<br/>and says they are at the address"] --> gps["Phone gives<br/>a position"]
  gps --> ok{"Within 100 m, and<br/>near the parcel's city?"}
  ok -- no --> ask["Ask for a landmark"]
  ok -- yes --> code["DIGIPIN, calculated<br/>on our server"]
  code --> back["Read back<br/>the full address"]
  back -- yes --> tms[("TMS landmark:<br/>Shiv temple, DIGIPIN ...")]
```

## Photos and voice notes

Many addresses fail because the courier cannot find the door, and a customer can show that faster than type it.

- **Photo of a gate, shop or street sign.** The words are read in the customer's own browser, in English, Hindi or Tamil script. The customer corrects them if needed and sends them. They become the landmark, the agent reads the full address back, and it goes to the TMS only after a yes. Phone numbers on the sign are removed. If nothing is readable, the agent asks what is nearby.
- **Voice note.** Up to a minute. If the customer adds the words, the agent answers at once. If not, the desk hears it in the console and types what it says, and the agent carries on from there, landmark, slot or STOP alike.

**What leaves our server: nothing.** The sign reader ([Tesseract](https://github.com/naptha/tesseract.js)) and its language files are served from this app, and the page's security policy blocks it from contacting any other host. No photo or recording goes to an AI service, because either one can hold an address that text masking cannot see. GPS data is removed from photos. Files are deleted after 7 days (`MEDIA_KEEP_DAYS`).

**Why voice notes are not turned into text automatically.** We tried three open Whisper models on ten short sentences in clear computer voices. English was right from the base size up. In Hindi, tiny and base were mostly unusable, and small heard "come tomorrow evening" as "if evening come", which loses the day. A single run of each model also used more memory than the free host has. A speech service would be a third party hearing addresses, which the brief rules out unless Legal agrees.

The sign reader is tested on drawn signs with tilt and blur, not yet on real street photos. It reads words. It does not recognise a blue gate or a temple without a name board.

```mermaid
flowchart LR
  photo["Photo of a sign"] --> ocr["Words read in the<br/>customer's own browser"]
  ocr --> fix["Customer corrects<br/>and sends"]
  fix --> landmark["Landmark, then read-back"]
  voice["Voice note"] --> words{"Did the customer<br/>add the words?"}
  words -- yes --> agent["Agent carries on"]
  words -- no --> desk["Desk listens and<br/>types what it says"] --> agent
```

## Data model

Everything is in one SQLite file.

```mermaid
erDiagram
  tenants ||--o{ shipments : owns
  shipments ||--o{ conversations : has
  shipments ||--o{ events : "timeline"
  conversations ||--o{ messages : has
  messages ||--o| media : "photo or voice"
  conversations ||--o{ writes : causes
  conversations ||--o{ llm_usage : costs
  tenants ||--o{ optouts : blocks
  shipments {
    text awb
    text ndr "as received"
    text ship "what the TMS holds"
    int opted_out
  }
  conversations {
    text token "secret in the chat link"
    text status
    text outcome
    text state "draft and open question"
  }
  writes {
    text action
    text idem_key "one per intent"
    text status "pending, done, rejected"
  }
  optouts {
    text phone_hash
  }
```

Why SQLite: one desk, a few thousand NDRs a day, and a write that must be stored before it is sent. One file does this with no second service to run. The price is that the app runs on one machine. A second machine would need Postgres and a shared lock per conversation.

## Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| Rules first, model second | Free, instant, testable, and no customer data leaves in most messages | New wording needs work. The model covers part of it |
| Fixed sentences, not generated ones | A promise of a refund is impossible, not just unlikely | It sounds less natural |
| Always read back and wait for yes | Double or wrong bookings cost more than one extra message | One more step for the customer |
| SQLite on one machine | Nothing to set up, and a crash loses nothing | No horizontal scaling. Move to Postgres before adding a second machine |
| Extras for last-chance parcels come after the booking | A question before it could lose the booking | Some customers will skip the landmark |
| Signs are read on the customer's phone, voice notes by the desk | No photo or recording reaches an AI vendor | About 7 to 9 MB of reader files on the first photo, and a voice note without words waits for a person |
| Web chat, not WhatsApp | Approval takes longer than the placement | The real channel is still to prove |

Left out on purpose: voice calls, sentiment scores, an analytics page, a login per person.

## How well does it understand new wording

The rules score 300 of 300 on the samples, but they were tuned on those samples. As a fairer check we wrote 55 new dialogues and ran them once before fixing anything: 43 ended correctly **with the rules alone**. The ones that failed are now fixed, and most are kept as tests in `test/phrases.test.ts`. Expect some misses on new wording. The read-back step stops a miss from becoming a wrong booking, and `ANTHROPIC_API_KEY` turns on the fallback model for messages that the rules cannot read. That path is tested against a stand-in API, not yet measured with the real model.
