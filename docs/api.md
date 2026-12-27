# API

Four groups of endpoints. Everything is JSON, except uploads.

| Group | Who calls it | Protected by |
|---|---|---|
| [Test hooks](#test-hooks) | Automated tests | `EVAL_HOOKS=1`, and the TMS key in the call |
| [Customer chat](#customer-chat) | The chat page | A random 144-bit token in the link |
| [Ops console](#ops-console) | The console page | Password, then a signed cookie for 12 hours |
| [Webhook and health](#webhook-and-health) | The TMS, the host | A secret in the path |

## Test hooks

```
POST /api/eval/conversations                 {"awb","tms_api_key"}  ->  {"conversation_id","messages":[{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}               ->  {"messages":[{"text"}]}
```

**Try it with your own TMS key, without installing anything.** The key goes in the call, so this works on the live app as it is. You need `curl` and [`jq`](https://jqlang.org).

```sh
TMS=https://d2fx6o52qv8n2b.cloudfront.net
APP=https://dellivery-ndr-rescue-dvhf.onrender.com     # or http://localhost:3000

# 1. A sandbox tenant of your own
KEY=$(curl -s -X POST $TMS/v1/sandbox/tenants -H 'content-type: application/json' -d '{"name":"my-ndr-test"}' | jq -r .api_key)

# 2. A failed delivery in it
AWB=$(curl -s -X POST $TMS/v1/sandbox/ndr -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"en","customer_name":"Asha Rao"}' | jq -r .awb)

# 3. The agent opens the conversation
ID=$(curl -s $APP/api/eval/conversations -H 'content-type: application/json' \
  -d "{\"awb\":\"$AWB\",\"tms_api_key\":\"$KEY\"}" | tee /dev/stderr | jq -r .conversation_id)

# 4. The customer answers
curl -s $APP/api/eval/conversations/$ID/messages -H 'content-type: application/json' -d '{"text":"tomorrow evening"}'
curl -s $APP/api/eval/conversations/$ID/messages -H 'content-type: application/json' -d '{"text":"yes"}'

# 5. What the TMS holds now
curl -s $TMS/v1/shipments/$AWB -H "authorization: Bearer $KEY" | jq '{status, next_attempt}'
```

If tomorrow is a Sunday, the agent says that there is no delivery and offers another day. If step 1 or 2 gives `null`, the sandbox returned one of its random errors: run it again. The first call to the live app can take about a minute while the free host wakes up.

- The second hook returns after the TMS write has finished. If the TMS stays down for 50 seconds, it returns a "not booked yet" message and keeps trying in the background.
- After STOP, or while a person has taken over, `messages` is an empty list. The STOP itself gets one short confirmation.
- Starting a conversation twice before the customer has answered returns the same conversation.

| Status | When |
|---|---|
| 400 | `awb`, `tms_api_key` or `text` is missing |
| 401 | The TMS refused the key |
| 404 | Unknown AWB or conversation, or the hooks are off |
| 502 | The TMS did not answer in time |

## Customer chat

`{token}` is the last part of the chat link, `/c/{token}`.

| Call | Body | Returns |
|---|---|---|
| `GET /api/chat/{token}` | | `{brand, lang, status, messages}` |
| `POST /api/chat/{token}` | `{text, client_id?}` | `{replies}` |
| `POST /api/chat/{token}/location` | `{lat, lon, accuracy, client_id?}` | `{replies}`, or 422 if `accuracy` is worse than 100 metres |
| `POST /api/chat/{token}/media` | Form: `file`, `kind` = `photo` or `voice`, `text?`, `typed?`, `client_id?` | `{replies}`. JPEG photos; WebM, Ogg or MP4 audio; 1.5 MB each, 12 per chat |
| `GET /api/chat/{token}/media/{id}` | | The file |

`client_id` is any unique text. Sending the same one again does nothing, so a page can retry safely on a bad connection.

## Ops console

Send `{password}` to `POST /api/ops/login` first. Ten wrong passwords in a minute block the login for up to a minute.

| Call | Purpose |
|---|---|
| `GET /api/ops/metrics` | Numbers at the top of the console, sync state, model in use |
| `GET /api/ops/list` | Shipments and conversations, 50 at a time. Filters: `source` (`live`, `eval`), `view` (`all`, `last`, `uncontacted`, or a status), `brand`, `reason`, `lang`, `q`, `offset` |
| `GET /api/ops/facets` | Values for the filters |
| `GET /api/ops/conversations/{id}` | Messages, timeline and every TMS write |
| `GET /api/ops/conversations/{id}/tms` | The shipment, read from the TMS now |
| `POST /api/ops/start` | `{awb}`: start a conversation |
| `POST /api/ops/conversations/{id}/takeover`, `/release` | A person takes over, or gives it back to the agent |
| `POST /api/ops/conversations/{id}/message` | `{text}`: write to the customer |
| `POST /api/ops/conversations/{id}/heard` | `{message, text}`: what a voice note says |
| `POST /api/ops/conversations/{id}/write` | `{action, body}`: write to the TMS. See below |

| `action` | `body` |
|---|---|
| `reattempt` | `{date: "2026-12-28", slot: "morning" \| "afternoon" \| "evening"}` |
| `address` | `{line1, landmark?, city?, pincode}` |
| `payment-mode` | none, always prepaid |
| `rto` | none |

An action that cannot be done answers 409 with `{error}` in plain words.

## Webhook and health

| Call | Purpose |
|---|---|
| `POST /webhooks/tms/{secret}` | The app registers this address with the TMS itself. The body only tells it which AWB to read, so a forged call cannot inject data |
| `GET /healthz` | `{ok, llm, eval_hooks, tms_connected}`. `llm` says that a key is set, not that it works |
