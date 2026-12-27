# Dellivery NDR rescue

[![ci](https://github.com/1012aaditya/dellivery-ndr-rescue/actions/workflows/ci.yml/badge.svg)](https://github.com/1012aaditya/dellivery-ndr-rescue/actions/workflows/ci.yml)

When a cash-on-delivery parcel fails, this agent messages the customer in their language, fixes what it can (new slot, new address, online payment, or a return) and writes the result into Dellivery's TMS. The NDR desk sees every conversation and can step in. An NDR is a "non-delivery report": one failed delivery attempt.

**Live:** https://dellivery-ndr-rescue-dvhf.onrender.com (console, needs the password). The test hooks are on. It runs on a free host, so the first request after a quiet spell takes about a minute.

![The ops console: numbers on top, conversations on the left, one chat in the middle, the shipment on the right](docs/images/console.png)

*Made-up customers from the local demo.*

## Start here

| You want to | Go to |
|---|---|
| Click through it in one minute, with no keys | [Try it](#try-it) |
| **Add your own TMS or Claude key** | [Setup](docs/setup.md) |
| Test the live app with your own TMS key, without installing anything | [Test hooks](docs/api.md#test-hooks) |
| See how it works, with diagrams | [Architecture](docs/architecture.md) |
| Call it from code | [API](docs/api.md) |
| Read the client side: users, metrics, scope, risks | [Discovery note](docs/discovery.md) |
| See the results on the 300 samples, and the cost per rescue | [Eval report](docs/eval-report.md) |
| Run it day to day | [Runbook](docs/runbook.md) |
| Read the trade-offs and the plan for week 1 | [Walkthrough notes](docs/walkthrough.md) |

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
- **Writes once.** The TMS sometimes applies a write and loses the reply. Every retry uses the same stored key, also after a restart. [Diagram](docs/architecture.md#writing-to-the-tms-once)
- **Works harder on the last chance.** A parcel that failed twice gets the full address read back, a backup number, and a person after two silent hours. [More](docs/architecture.md#last-chance-parcels)
- **Finds the door.** Customers can send a photo of a sign, a voice note, or their position as an India Post DIGIPIN. No photo or recording goes to an AI service. [More](docs/architecture.md#exact-location-code)
- **Speaks** English, Hinglish, Hindi and Tamil.

<img src="docs/images/chat.png" alt="Customer chat in Hinglish: the agent reads back the address with a landmark and a DIGIPIN, and the customer says yes" width="300">

## Safety

- Personal details are masked before a Claude call and in logs. [What Claude gets to see](docs/architecture.md#what-claude-gets-to-see)
- STOP blocks the customer locally first, then in the TMS. It works during a takeover and while the TMS is down.
- STOP also ends photos and voice notes: nothing sent after it is stored. A photo of a sign that says STOP is not an opt-out, a typed STOP is. A STOP spoken in a voice note without words takes effect once the desk has heard it.
- STOP covers every parcel to the same phone number in live traffic. For the test hook it covers one parcel only, because all sandbox-made NDRs share one phone number.
- The console needs a password. The chat link holds a random 144-bit token.
- The webhook body is not trusted. It only tells us which AWB to read from the TMS.

## Tests

```sh
npm test             # 93 tests
npm run typecheck
npm run eval         # replays the 300 sample conversations against a local TMS that fails on purpose
```

The rules score 300 of 300 on the samples, but they were tuned on them. On 55 new dialogues, run once before fixing anything, 43 ended correctly with the rules alone. [More](docs/architecture.md#how-well-does-it-understand-new-wording)

On 27 December 2026 we ran 8 conversations through the live test hooks against the hosted sandbox: English, Hinglish, Hindi and Tamil re-attempts, an address fix, a switch to prepaid, a return and a STOP. All 8 ended in the right state in the TMS.

For work on the parts: `npm run sim` starts the local TMS, `npm run dev` the app next to it, and `npm run demo` plays scripted customers.

## Known limits

- "Rescued" means a re-attempt is booked. The sandbox does not say whether the parcel was delivered.
- The console has one shared password. A real rollout needs a login per person.
- WhatsApp prices are the published India rate (₹0.145 per message). No real WhatsApp messages are sent.
- Customer data in SQLite is not encrypted by the app. Photos and voice notes are deleted after 7 days, and nothing deletes the rest yet.
- Photos and voice notes work in the web chat. On WhatsApp the sign would have to be read on our server, because there is no page of ours on the phone.
