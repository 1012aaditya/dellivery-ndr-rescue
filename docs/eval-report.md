# Eval on the sample conversations

Run 2026-12-27 against the local TMS simulator, with 8% random 500s and 25% of successful writes losing their reply. LLM: off (rules only).

**300 of 300 correct (100.0%)**. A conversation counts as correct only if the TMS holds exactly the expected change, was written once, and the reply was in the customer's language.

| Expected outcome | Conversations | Correct | Accuracy |
|---|---|---|---|
| address_update | 55 | 55 | 100.0% |
| reattempt | 97 | 97 | 100.0% |
| no_reply | 21 | 21 | 100.0% |
| rto | 26 | 26 | 100.0% |
| opt_out | 15 | 15 | 100.0% |
| close_politely | 20 | 20 | 100.0% |
| prepaid | 31 | 31 | 100.0% |
| redirect | 18 | 18 | 100.0% |
| no_promise | 17 | 17 | 100.0% |

| Language | Conversations | Correct | Accuracy |
|---|---|---|---|
| en | 94 | 94 | 100.0% |
| hinglish | 88 | 88 | 100.0% |
| hi | 69 | 69 | 100.0% |
| ta | 49 | 49 | 100.0% |

The rules were tuned on this file, so read the score as "nothing in the samples is broken", not as the accuracy to expect from new customers. See "How well does it understand new wording" in docs/architecture.md.

## Cost

924 messages sent at ₹0.145 each, plus 0 LLM calls (USD 0.0000), is ₹133.98 for 300 conversations.

| | Shipments | ₹ per shipment |
|---|---|---|
| Re-attempt booked | 97 | 1.38 |
| Re-attempt booked, address fixed or switched to prepaid | 183 | 0.73 |

The full cost of all conversations, including refusals and silence, is divided over the rescued ones. Hosting and desk time are not included.

## Writes

Double bookings: 0. TMS faults met: 124 random 500s, 62 lost replies, 62 idempotent replays.
