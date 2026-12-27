# Dellivery NDR rescue

When a cash-on-delivery parcel fails, this agent messages the customer in their language, fixes what it can (new slot, new address, online payment, or a return) and writes the result into Dellivery's TMS. The NDR desk sees every conversation and can step in.

**Live:** https://dellivery-ndr-rescue-dvhf.onrender.com (console, needs the password). The test hooks are on. It runs on a free host, so the first request after a quiet spell takes about a minute.

- **[Discovery note](docs/discovery.md)**: users, today's process, metrics, scope, risks
- **[Eval report](docs/eval-report.md)**: results on the 300 sample conversations and cost per rescue
- **[Runbook](docs/runbook.md)**: what to do when something goes wrong
- **[Walkthrough notes](docs/walkthrough.md)**: trade-offs, and the plan for week 1

## Run it

Needs Node 22.18 or newer. There is no build step.

```sh
npm install
npm run try        # everything at once: local TMS, app, scripted customers, console and one open chat
```

Or run the parts yourself:

```sh
npm run sim        # terminal 1: a local copy of the TMS that also fails and loses replies
npm run dev        # terminal 2: the app on http://localhost:3000
npm run demo       # terminal 3: scripted customers, so the console has something to show
```

To use the hosted sandbox instead, create a key with `POST /v1/sandbox/tenants`, then:

```sh
cp .env.example .env    # fill in OPS_PASSWORD and TMS_API_KEY
node --env-file=.env src/server.ts
```

`npm test` runs 93 tests. `npm run eval` replays the 300 samples.

## How it works

```mermaid
flowchart LR
  TMS[(TMS)] -- "webhook + polling" --> Store[(SQLite)]
  Store --> Agent
  Chat[Customer chat] <--> Agent
  Agent -- "unclear messages, masked" --> LLM[Claude]
  Agent --> Outbox[Write outbox]
  Outbox -- "idempotent writes" --> TMS
  Console[Ops console] <--> Agent
```

**One rule shapes the design: the language model never acts and never speaks.** It only labels a message that the rules could not read. Code decides what happens next, and every sentence the customer sees comes from [`src/templates.ts`](src/templates.ts). So no prompt can make the agent promise a refund.

| File | Job |
|---|---|
| `src/tms.ts` | TMS client: retries with backoff, `retry-after`, 30 requests a minute, pagination |
| `src/writes.ts` | Outbox: stores the write and its key first, then sends it, and checks the result |
| `src/nlu.ts`, `src/address.ts` | Reads days, slots, refusals and addresses in four languages, on our own server |
| `src/llm.ts`, `src/pii.ts` | The fallback classifier, and the masking in front of it |
| `src/digipin.ts` | India Post location codes, both ways |
| `src/media.ts`, `public/attach.js` | Photos and voice notes: reading signs, checking files, deleting them |
| `src/agent.ts` | The conversation: ask, read back, confirm, write, remind once, hand over |
| `src/jobs.ts` | Polling, first contact, reminders, outbox retries |
| `src/server.ts`, `public/` | HTTP API, customer chat, ops console |
| `config/brands.json` | Tone, languages and allowed actions per brand |

### Writing to the TMS once

The TMS sometimes applies a write and then loses the reply. Each write is stored with a new key before the first attempt, and every retry uses the same key, also after a restart. If the TMS stays down, the customer is told that nothing is booked yet, and the agent confirms when the write lands.

Three things about the TMS that its docs do not say, found by testing it:

- An idempotency key is shared by the whole account, and the body is ignored on a replay. A key made from the AWB alone would return the old booking when a customer changes the slot.
- Updating the address or the payment mode does not close the NDR. So the agent goes on to ask for a slot.
- After an opt-out, every other write is refused.

### Last-chance parcels

A parcel that failed twice is close to being lost. ClickPost, a delivery software company, [reports](https://www.clickpost.ai/blog/ndr-failed-delivery-statistics-india) that 45.5% of its customers' parcels go back after a second failure and 88.5% after three or more. In the sample pack 1,015 of 2,000 NDRs are at their second failure. For these:

- The agent contacts them first and reads back the full address with the slot, even when the address was not the problem.
- It invites a second phone number in the same message ("YES 98XXXXXXXX"). The number travels to the TMS in the booking note. The chat shows only its last four digits.
- After the booking is safe, it asks once for a landmark or a location.
- Silence brings a reminder after 1 hour and a person after 2, instead of 2 and 4. The console marks these parcels and puts them on top.

None of this blocks a booking: a plain "yes" still books at once. `LAST_CHANCE_FROM` and `LAST_CHANCE_WAIT_MIN` change the rule.

### Exact location code

The pin button asks if the customer is at the delivery address, reads the phone's position, and turns it into a [DIGIPIN](https://github.com/INDIAPOST-gov/digipin), India Post's open ten-character code for a square of about 4 m by 4 m. After the customer's yes it goes to the TMS at the end of the landmark, because the address has no field for it. Customers can also type a DIGIPIN they already know.

- The code is calculated on our server with India Post's published method. The tests compare it with results from the official code.
- A phone is less exact than the code: often 5 to 20 metres. A position worse than 100 metres is refused, and so is one more than 60 km from the parcel's city.
- We keep the code, not the coordinates. Codes and coordinates are masked before an LLM call and in logs. The phone's own location service, usually Google's or Apple's, finds the position, and we cannot change that.

### Photos and voice notes

Many addresses fail because the courier cannot find the door, and a customer can show that faster than type it.

- **Photo of a gate, shop or street sign.** The words are read in the customer's own browser, in English, Hindi or Tamil script. The customer corrects them if needed and sends them. They become the landmark, the agent reads the full address back, and it goes to the TMS only after a yes. Phone numbers on the sign are removed. If nothing is readable, the agent asks what is nearby.
- **Voice note.** Up to a minute. If the customer adds the words, the agent answers at once. If not, the desk hears it in the console and types what it says, and the agent carries on from there, landmark, slot or STOP alike.

**What leaves our server: nothing.** The sign reader ([Tesseract](https://github.com/naptha/tesseract.js)) and its language files are served from this app, and the page's security policy blocks it from contacting any other host. No photo or recording goes to an AI service, because either one can hold an address that text masking cannot see. GPS data is removed from photos. Files are deleted after 7 days (`MEDIA_KEEP_DAYS`).

**Why voice notes are not turned into text automatically.** We tried three open Whisper models on ten short sentences in clear computer voices. English was right from the base size up. In Hindi, tiny and base were mostly unusable, and small heard "come tomorrow evening" as "if evening come", which loses the day. A single run of each model also used more memory than the free host has. A speech service would be a third party hearing addresses, which the brief rules out unless Legal agrees.

The sign reader is tested on drawn signs with tilt and blur, not yet on real street photos. It reads words. It does not recognise a blue gate or a temple without a name board.

### How well does it understand new wording

The rules score 300 of 300 on the samples, but they were tuned on those samples. As a fairer check we wrote 55 new dialogues and ran them once before fixing anything: 43 ended correctly **with the rules alone**. The ones that failed are now fixed, and most are kept as tests in `test/phrases.test.ts`. Expect some misses on new wording. The read-back step stops a miss from becoming a wrong booking, and `ANTHROPIC_API_KEY` turns on the fallback model for messages that the rules cannot read. That path is tested against a stand-in API, not yet measured with the real model.

## Safety

- Names, phone numbers, emails, pincodes and addresses are masked before an LLM call and in logs. `test/safety.test.ts` reads the outgoing request and checks.
- STOP blocks the customer locally first, then in the TMS. It works during a takeover and while the TMS is down.
- STOP also ends photos and voice notes: nothing sent after it is stored. A photo of a sign that says STOP is not an opt-out, a typed STOP is. A STOP spoken in a voice note without words takes effect once the desk has heard it.
- STOP covers every parcel to the same phone number in live traffic. For the test hook it covers one parcel only, because all sandbox-made NDRs share one phone number.
- The console needs a password. The chat link holds a random 144-bit token.
- The webhook body is not trusted. It only tells us which AWB to read from the TMS.

## Test hooks

On when `EVAL_HOOKS=1`:

```
POST /api/eval/conversations                 {"awb","tms_api_key"}  ->  {"conversation_id","messages":[{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}               ->  {"messages":[{"text"}]}
```

The second call returns after the TMS write is finished. If the TMS stays down for 50 seconds, it returns a "not booked yet" message and the outbox keeps trying. After STOP, `messages` is an empty list.

## Deploy

One container, one volume. It must be a single machine that does not sleep, because SQLite, polling and reminders live inside it.

**Render:** [open the deploy page](https://render.com/deploy?repo=https://github.com/1012aaditya/dellivery-ndr-rescue) and approve. `render.yaml` sets everything: passwords are generated, and the app creates its own sandbox tenant on the first start. The console password is `OPS_PASSWORD` under Environment. Add `ANTHROPIC_API_KEY` there to turn on the model.

The file uses Render's free plan. That is enough to try the hooks, not to run a pilot: the app sleeps after 15 idle minutes, the first call after that waits about a minute, reminders stop meanwhile, and each start begins with an empty database and a new sandbox tenant. `render.yaml` shows the two lines that make it always on and keep the data.

**Fly.io:**

```sh
fly launch --copy-config --no-deploy        # pick a name
fly volumes create data --region bom --size 1
fly secrets set OPS_PASSWORD=... TMS_API_KEY=... WEBHOOK_SECRET=$(openssl rand -hex 24) PUBLIC_URL=https://<app>.fly.dev
fly secrets set ANTHROPIC_API_KEY=...       # optional
fly deploy --ha=false
```

On 27 December 2026 we ran 8 conversations through the live test hooks against the hosted sandbox: English, Hinglish, Hindi and Tamil re-attempts, an address fix, a switch to prepaid, a return and a STOP. All 8 ended in the right state in the TMS.

## Known limits

- "Rescued" means a re-attempt is booked. The sandbox does not say whether the parcel was delivered.
- The console has one shared password. A real rollout needs a login per person.
- WhatsApp prices are the published India rate (₹0.145 per message). No real WhatsApp messages are sent.
- Customer data in SQLite is not encrypted by the app. Photos and voice notes are deleted after 7 days, and nothing deletes the rest yet.
- Photos and voice notes work in the web chat. On WhatsApp the sign would have to be read on our server, because there is no page of ours on the phone.
