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

`npm test` runs 76 tests. `npm run eval` replays the 300 samples.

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

### How well does it understand new wording

The rules score 300 of 300 on the samples, but they were tuned on those samples. As a fairer check we wrote 55 new dialogues and ran them once before fixing anything: 43 ended correctly **with the rules alone**. The ones that failed are now fixed, and most are kept as tests in `test/phrases.test.ts`. Expect some misses on new wording. The read-back step stops a miss from becoming a wrong booking, and `ANTHROPIC_API_KEY` turns on the fallback model for messages that the rules cannot read. That path is tested against a stand-in API, not yet measured with the real model.

## Safety

- Names, phone numbers, emails, pincodes and addresses are masked before an LLM call and in logs. `test/safety.test.ts` reads the outgoing request and checks.
- STOP blocks the customer locally first, then in the TMS. It works during a takeover and while the TMS is down.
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
- Customer data in SQLite is not encrypted by the app, and nothing deletes it yet.
