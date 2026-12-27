# Setup: add your own keys

There are two keys, and you can start with neither.

| Key | Needed for | Without it |
|---|---|---|
| `TMS_API_KEY` | Working on your own sandbox tenant | `npm run try` uses a local copy of the TMS. The test hooks take a key with each call |
| `ANTHROPIC_API_KEY` | Letting Claude label messages that the rules cannot read | The agent runs on its rules alone, and unclear messages lead to one more question or to the desk |

- [Get a TMS sandbox key](#1-get-a-tms-sandbox-key)
- [Get a Claude API key](#2-get-a-claude-api-key-optional)
- [Run on your machine](#3-run-on-your-machine)
- [Run on Render](#4-run-on-render)
- [Run on Fly.io](#5-run-on-flyio)
- [All settings](#all-settings)
- [If something does not work](#if-something-does-not-work)

## 1. Get a TMS sandbox key

One call creates a tenant of your own with sample NDRs. No sign-up.

```sh
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'content-type: application/json' -d '{"name":"my-ndr-test"}'
```

Copy `api_key` from the answer. The sandbox returns a random error now and then, so repeat the call if it fails.

## 2. Get a Claude API key (optional)

1. Sign in at [platform.claude.com](https://platform.claude.com/) and open [API keys](https://platform.claude.com/keys/api-keys).
2. Press **Create key**. If it offers other ways to connect, choose **Somewhere else**. Pick a workspace as the scope, not the whole organization.
3. Copy the key. It is shown only once.

Anthropic's own page: [Get your Claude API key](https://platform.claude.com/docs/en/get-api-key). Usage is billed to your account. The app uses `claude-haiku-5-5`, and only for messages that the rules cannot read. [What Claude gets to see](../ARCHITECTURE.md#what-claude-gets-to-see).

This is an API key from the Claude Console. A claude.ai subscription is something else. The app switches Claude on only when `ANTHROPIC_API_KEY` is set.

## 3. Run on your machine

Needs [Node](https://nodejs.org) 22.18 or newer.

```sh
git clone https://github.com/1012aaditya/dellivery-ndr-rescue
cd dellivery-ndr-rescue
npm install
cp .env.example .env
```

Open `.env` and fill in the keys:

```sh
OPS_PASSWORD=pick-a-password
TMS_API_KEY=paste-your-sandbox-key
ANTHROPIC_API_KEY=paste-your-claude-key    # or leave it empty
```

Then:

```sh
npm run check-keys     # tries both keys and says what is wrong, if anything
npm start              # console on http://localhost:3000
```

The agent starts to message new NDRs by itself between 8 am and 9 pm Indian time. Those messages appear in the web chat only, and no real customer is contacted. Set `AUTO_CONTACT=0` to start conversations yourself from the console.

`.env` is in `.gitignore`. Keep it that way, and never put a key in the code, an issue or a pull request.

## 4. Run on Render

1. Open the [deploy page](https://render.com/deploy?repo=https://github.com/1012aaditya/dellivery-ndr-rescue) and approve. `render.yaml` sets everything up on the free plan. No key is needed for this: the app creates its own sandbox tenant on the first start.
2. For the console password, open the service in the [Render dashboard](https://dashboard.render.com), go to **Environment** and show `OPS_PASSWORD`. Render generated it.
3. To use your own keys, stay in **Environment**, press **Add variable** (press **Edit** first if you see it), and add `ANTHROPIC_API_KEY`, `TMS_API_KEY` or both.
4. Choose **Save and deploy**. With **Save only** the running app keeps the old values.
5. Open `https://<your-app>.onrender.com/healthz`. `"llm": true` means that a Claude key is set. It does not prove that the key works, so try the same key with `npm run check-keys` on your machine first.

The free plan is enough to try the hooks, not to run a pilot. The app sleeps after 15 idle minutes, the first call after that waits about a minute, reminders stop meanwhile, and each start begins with an empty database. `render.yaml` shows the lines that make it always on and keep the data.

## 5. Run on Fly.io

We have not deployed this one ourselves. `fly.toml` is in the repo.

```sh
fly launch --copy-config --no-deploy        # pick a name
fly volumes create data --region bom --size 1
fly secrets set OPS_PASSWORD=... TMS_API_KEY=... WEBHOOK_SECRET=$(openssl rand -hex 24) PUBLIC_URL=https://<app>.fly.dev
fly secrets set ANTHROPIC_API_KEY=...       # optional
fly deploy --ha=false
```

Any other host works too: one container, one volume at `/data`, one machine that does not sleep. SQLite, polling and reminders live inside that machine.

## All settings

Only the first group matters for most people. Everything is read in [`src/config.ts`](../src/config.ts).

| Setting | Default | What it does |
|---|---|---|
| `OPS_PASSWORD` | empty | Console password. **When it is empty the console is open to anyone.** The app refuses to start without it when `NODE_ENV=production` |
| `DEMO_PASSWORD` | off | A second console password that may be published. It can do everything in the console, so use it only where all data is sandbox data |
| `TMS_API_KEY` | empty | The tenant this app works on |
| `TMS_AUTO_TENANT` | off | `1` creates a sandbox tenant on the first start if `TMS_API_KEY` is empty |
| `ANTHROPIC_API_KEY` | empty | Turns on the fallback classifier |
| `EVAL_HOOKS` | off | `1` turns on the [test hooks](api.md#test-hooks) |
| `AUTO_CONTACT` | on | `0` stops the agent from messaging new NDRs by itself |
| **Server** | | |
| `PORT` | 3000 | 8080 in the container |
| `DB_PATH` | `data/app.db` | `/data/app.db` in the container |
| `PUBLIC_URL` | empty | Public https address, for the TMS webhook. On Render it is found automatically |
| `WEBHOOK_SECRET` | empty | Long random text. The webhook needs this and a public address. Polling works without either |
| **Agent** | | |
| `AUTO_CONTACT_MAX_AGE_H` | 12 | Older failures wait for the desk, so a restart never messages a stale backlog |
| `REMINDER_AFTER_MIN`, `OPS_AFTER_REMINDER_MIN` | 120, 120 | Silence before the one reminder, then before the desk |
| `LAST_CHANCE_FROM` | 2 | From this failed attempt on, a parcel is a last chance |
| `LAST_CHANCE_WAIT_MIN` | 60 | The shorter wait for a last chance, before the reminder and again before the desk |
| `QUIET_START`, `QUIET_END` | 21, 8 | No first messages or reminders between these hours, Indian time |
| `MEDIA_KEEP_DAYS` | 7 | Photos and voice notes are deleted after this |
| **TMS client** | | |
| `TMS_BASE_URL` | the hosted sandbox | |
| `TMS_RATE_PER_MIN` | 30 | Requests a minute for each key |
| `TMS_TIMEOUT_MS`, `TMS_BACKOFF_MS`, `TMS_DEADLINE_MS` | 8000, 300, 50000 | One request, first retry pause, and the longest a customer waits for a write |
| **Costs shown in the console** | | |
| `LLM_MODEL` | `claude-haiku-5-5` | Change the two prices with it |
| `LLM_USD_IN`, `LLM_USD_OUT` | 0.1, 0.5 | USD per million tokens |
| `INR_PER_USD`, `WHATSAPP_MESSAGE_INR` | 93, 0.145 | |

Tone, languages and allowed actions per brand are in [`config/brands.json`](../config/brands.json).

## If something does not work

| What you see | What to do |
|---|---|
| `npm run check-keys` says a key was refused | Look for a missing character or a space. Create a new key if in doubt |
| `/healthz` says `"llm": false` | The key is not set where the app runs. On Render, use **Save and deploy** |
| `"llm": true`, but the log says `llm unavailable, using rules` with `api 401` | The key is wrong or was deleted. Conversations go on with the rules |
| `Set OPS_PASSWORD` and the app stops | Set a console password |
| The console is empty | `TMS_API_KEY` is missing, or the first sync is still running. The line at the top right shows it |
| A test hook answers 404 `not found` | `EVAL_HOOKS=1` is missing |
| A test hook answers 401 | The TMS refused the `tms_api_key` in the call |
| Port 3000 is taken | `PORT=3001 npm start` |

**Where your keys are kept.** The Claude key stays in the environment and is never stored or logged. TMS keys are stored in the app's own SQLite file, not encrypted, because the app needs them to retry a write after a restart. That includes keys sent to the test hooks. So use sandbox keys on a shared deployment.
