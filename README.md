# Dellivery NDR rescue

[![ci](https://github.com/1012aaditya/dellivery-ndr-rescue/actions/workflows/ci.yml/badge.svg)](https://github.com/1012aaditya/dellivery-ndr-rescue/actions/workflows/ci.yml)

When a cash-on-delivery parcel fails, this agent messages the customer in their language, fixes what it can (new slot, new address, online payment, or a return) and writes the result into Dellivery's TMS. The NDR desk sees every conversation and can step in. An NDR is a "non-delivery report": one failed delivery attempt.

**Live:** https://dellivery-ndr-rescue-dvhf.onrender.com (console, password `ndr-demo-2026`). The test hooks are on. It runs on a free host, so the first request after a quiet spell takes about a minute.

![The ops console: numbers on top, conversations on the left, one chat in the middle, the shipment on the right](docs/images/console.png)

*Made-up customers from the local demo.*

## Start here

| You want to | Go to |
|---|---|
| Click through it in one minute, with no keys | [Try it](#try-it) |
| **Add your own TMS or Claude key** | [Setup](docs/setup.md) |
| Test the live app with your own TMS key, without installing anything | [Test hooks](docs/api.md#test-hooks) |
| See how it works, with diagrams | [Architecture](ARCHITECTURE.md) |
| Call it from code | [API](docs/api.md) |
| Read the client side: users, metrics, scope, risks | [Discovery note](docs/discovery.md) |
| See the results on the 300 samples, and the cost per rescue | [Eval report](docs/eval-report.md) |
| Run it day to day | [Runbook](docs/runbook.md) |
| Read the trade-offs | [Trade-offs](ARCHITECTURE.md#trade-offs) |
| Read the plan for week 1 | [Walkthrough notes](docs/walkthrough.md) |
| Get a login, or see what is finished | [Test logins](#test-logins), [feature status](#feature-status), [AI usage log](#ai-usage-log) |

## Try it

Needs Node 22.18 or newer. There is no build step, and no key is needed.

```sh
git clone https://github.com/1012aaditya/dellivery-ndr-rescue
cd dellivery-ndr-rescue
npm install
npm run try        # local TMS, app, scripted customers, console and one open chat
```

## Add your own keys

```sh
cp .env.example .env      # then fill in OPS_PASSWORD, TMS_API_KEY and, if you like, ANTHROPIC_API_KEY
npm run check-keys        # tries them and says what is wrong, if anything
npm start                 # http://localhost:3000
```

| Key | Where to get it | Needed? |
|---|---|---|
| `TMS_API_KEY` | One call to `POST /v1/sandbox/tenants` | To work on your own sandbox tenant |
| `ANTHROPIC_API_KEY` | [Claude Console, API keys](https://platform.claude.com/keys/api-keys) | No. Without it the agent runs on its rules alone |

**[Setup](docs/setup.md)** has each step, the same for Render and Fly.io, every setting, and what to do when a key is refused.

## Test logins

| Where | Login |
|---|---|
| Test hooks, on the live app or locally | No login. Your own TMS key goes in the call. [Copy-paste example](docs/api.md#test-hooks) |
| Customer chat | No login. The link itself is the key: open a conversation in the console and press **Open customer chat** |
| Console with `npm run try` | No password. It holds made-up customers and runs on your machine only |
| Console with `npm start` | The `OPS_PASSWORD` you put in `.env` |
| Console on the live app | Password `ndr-demo-2026`, no user name |

The live password is published on purpose. It opens a demo with sandbox data only, and everyone who reads this page can use it, so do not type or upload real customer details there. The owner's own password is separate and is not in this repo.

**What a first visit looks like.** If nobody used the live app for 15 minutes, the host wakes it first, which takes about a minute and may show Render's loading page. After that you see a login page titled "NDR desk". Nothing needs an account or a cookie before that.

No customer yet in the live console? The free host starts with an empty database after a sleep, and the agent sends no first messages by itself between 9 pm and 8 am Indian time. Choose **Not contacted** in the first filter, open a parcel and start the conversation yourself.

## How it works

```mermaid
flowchart LR
  customer(["Customer"]) <--> chat["Chat"]
  desk(["NDR desk"]) <--> console["Ops console"]
  chat <--> agent["Agent<br/>ask, read back, confirm"]
  console <--> agent
  agent -. "unclear messages, masked" .-> claude["Claude<br/>labels only"]
  agent --> outbox["Write outbox"]
  outbox -- "each write with its own key" --> tms[("Dellivery TMS")]
  tms -- "new NDRs: webhook and polling" --> agent
```

**The language model never acts and never speaks.** It only labels a message that the rules could not read. Code decides what happens next, and every sentence the customer sees is a fixed template. So no prompt can make the agent promise a refund.

- **Reads it back first.** Slot, address and payment go to the TMS only after the customer's yes.
- **Writes once.** The TMS sometimes applies a write and loses the reply. Every retry uses the same stored key, also after a restart. [Diagram](ARCHITECTURE.md#writing-to-the-tms-once)
- **Works harder on the last chance.** A parcel that failed twice gets the full address read back, a backup number, and a person after two silent hours. [More](ARCHITECTURE.md#last-chance-parcels)
- **Finds the door.** Customers can send a photo of a sign, a voice note, or their position as an India Post DIGIPIN. No photo or recording goes to an AI service. [More](ARCHITECTURE.md#exact-location-code)
- **Speaks** English, Hinglish, Hindi and Tamil.

<img src="docs/images/chat.png" alt="Customer chat in Hinglish: the agent reads back the address with a landmark and a DIGIPIN, and the customer says yes" width="300">

## Safety

- Personal details are masked before a Claude call and in logs. [What Claude gets to see](ARCHITECTURE.md#what-claude-gets-to-see)
- STOP blocks the customer locally first, then in the TMS. It works during a takeover and while the TMS is down.
- STOP also ends photos and voice notes: nothing sent after it is stored. A photo of a sign that says STOP is not an opt-out, a typed STOP is. A STOP spoken in a voice note without words takes effect once the desk has heard it.
- STOP covers every parcel to the same phone number in live traffic. For the test hook it covers one parcel only, because all sandbox-made NDRs share one phone number.
- The console needs a password. The chat link holds a random 144-bit token.
- The webhook body is not trusted. It only tells us which AWB to read from the TMS.

## Feature status

"Live" means checked through the live app against the hosted TMS sandbox. "Local" means checked with the local copy of the TMS.

| Brief | Feature | Status | Checked |
|---|---|---|---|
| M1 | [Discovery note](docs/discovery.md) | Done | |
| M2 | TMS client: retries, backoff, rate limit, pagination, idempotent writes | Done | Live and local. Lost replies and 500s are forced locally |
| M3 | Conversation per failure reason, 4 languages, read-back, one reminder, polite close | Done | Live and local. The reminder only locally |
| M4 | Re-attempt, address, prepaid, return and opt-out in the TMS, with a timeline per shipment | Done | Live and local |
| M5 | Ops console: filters, conversation view, takeover, metrics | Done | Local. Live, only the login page |
| M6 | Masking, no promises, STOP | Done | STOP live, the rest local |
| G1 | Eval on the 300 samples, ₹ per rescue | Done | Local, [report](docs/eval-report.md) |
| G2 | Tone, allowed actions and languages per brand | Done | Local |
| Bonus | Pincode serviceability check | Done | Live and local |
| Bonus | Replies in Hindi and Tamil script | Done | Live and local |
| Bonus | Outbound voice call | **Not built** | Silent customers go to the desk after one reminder |
| Extra | Last-chance handling after two failures | Done | Live and local |
| Extra | DIGIPIN location code | Done | A typed code live. The pin button only with a simulated position |
| Extra | Photos of signs, voice notes | Done | Local, with drawn signs, not real street photos |
| Optional | Claude for messages the rules cannot read | Built, **off on the live app** | Against a stand-in for the API, not with the real model |

## Tests

```sh
npm test             # 94 tests
npm run typecheck
npm run eval         # replays the 300 sample conversations against a local TMS that fails on purpose
```

The rules score 300 of 300 on the samples, but they were tuned on them. On 55 new dialogues, run once before fixing anything, 43 ended correctly with the rules alone. [More](ARCHITECTURE.md#how-well-does-it-understand-new-wording)

On 27 December 2026 we ran 8 conversations through the live test hooks against the hosted sandbox: English, Hinglish, Hindi and Tamil re-attempts, an address fix, a switch to prepaid, a return and a STOP. All 8 ended in the right state in the TMS.

For work on the parts: `npm run sim` starts the local TMS, `npm run dev` the app next to it, and `npm run demo` plays scripted customers.

## AI usage log

**In the product**

| AI | Used for | State |
|---|---|---|
| Claude Haiku 5.5 | Labels a masked message when the rules are unsure. It never writes to a customer | Optional. The live app has no key, so it makes no AI calls |
| [Tesseract](https://github.com/naptha/tesseract.js) | Reads words on photos of signs, inside the customer's browser | On |

**While building**

Claude (Opus 5.6, in Claude Code) wrote the code, tests and documents in this repo, and its commits name it as the author. The owner of the repo set the task, chose between options and asked for the changes below. All times are 27 December 2026, IST.

| Time | Asked for or decided by the owner | What Claude did | Problems found on the way |
|---|---|---|---|
| 10:52 | Read the brief and build it | Read the pack, tried out the TMS sandbox, then wrote the agent, TMS client, console, tests and discovery note | Idempotency keys are shared by the whole TMS account and ignore the body. An address or payment change does not close the NDR |
| 12:20 | See it running | Added `npm run try` | The agent rebooked a parcel with a bad address without asking about the address. Fixed |
| 16:55 | Publish on GitHub, host on Render's free plan | Pushed the repo, set up the deployment, ran 8 live conversations | |
| 18:00 | Add photos and voice notes. For voice, the desk listens | Built both, and tried three open speech models before advising against them | The sign reader missed white letters on coloured boards. The speech models lost the day in Hindi |
| 19:00 | Add last-chance handling and exact location | Built both, compared the DIGIPIN code with India Post's own | "Yes, no other number" cancelled the booking, and "behind schedule" was read as a landmark. Both fixed |
| 21:10 | Prepare the repo for readers, then the submission checklist | Wrote the setup guide, API reference, diagrams and this log | |

How the AI's work was checked: automated tests, the 300 samples, 55 new dialogues that were run once before any fix (43 were right), and live conversations read back from the TMS. 

Claude read the pilot pack while building: the brief, the call transcript, the NDR events and the sample conversations. The NDR events hold customer phone numbers, so that file is not in this repo. In the product, phone numbers, names, pincodes and addresses are masked before a Claude call.

## Known limits

- "Rescued" means a re-attempt is booked. The sandbox does not say whether the parcel was delivered.
- The console has one shared password. A real rollout needs a login per person.
- WhatsApp prices are the published India rate (₹0.145 per message). No real WhatsApp messages are sent.
- Customer data in SQLite is not encrypted by the app. Photos and voice notes are deleted after 7 days, and nothing deletes the rest yet.
- Photos and voice notes work in the web chat. On WhatsApp the sign would have to be read on our server, because there is no page of ours on the phone.
