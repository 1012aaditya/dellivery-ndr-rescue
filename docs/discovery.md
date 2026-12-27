# Discovery: NDR rescue pilot for Dellivery

Sources: client brief, kick-off call, the 2,000 NDRs in the sandbox, and the TMS itself.

## The problem in one paragraph

About 18% of cash-on-delivery parcels fail on the first attempt. A 40-person desk calls those customers from a spreadsheet and reaches about 35% of them, often after the parcel is already marked for return. Every return costs the brand ₹150 to 200 in freight. Most of these failures are not refusals: in the 2,000 sandbox NDRs, 87% are a customer who was not reachable, had no cash, wanted another day, or has a bad address. One short chat can fix each of those.

## Users

| Who | What they need |
|---|---|
| Customer | One short message in their own language, and a parcel on a day that suits them. No spam. |
| NDR desk (Fatima, 40 people) | Only the cases that need a person, with the history on screen and a way to step in. |
| Ops head (Ritu) | Every conversation visible, the number rescued, the cost per rescue. |
| TMS team (Karan) | A client that respects 30 requests a minute and never books twice. |
| Courier | One correct entry in tomorrow's run. |
| Brand | No return freight, and no promises made in its name. |

## Today's process, and where it leaks

1. The courier marks a failed attempt. It waits in a spreadsheet, so the first call is late.
2. The desk calls. 65% are never reached. Phone is the only channel, and 38% of these NDRs are "phone off, no answer".
3. The desk types the result into the TMS. Pincodes are often wrong, and a vendor's blind retry once booked the same parcel twice.
4. No result in time means the parcel goes back.

## What we measure

| Metric | Today | Target in 4 weeks | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | Final courier status, pilot brands against similar brands that stay on the old process |
| Re-attempt success | not given | above 70% | Delivered ÷ re-attempts booked by the agent. Needs the courier's final status, which the sandbox does not have |
| Median time to resolve | not given | under 2 h | First message to a confirmed re-attempt or return in the TMS |
| Contacted within 30 min | not measured | above 95% in the daytime | Failed attempt to first message |
| Cost per rescued shipment | not measured | below ₹10 | All message and model costs ÷ re-attempts booked |

Guardrails, where the target is zero: double bookings, messages after STOP, promises of money, phone numbers or addresses in LLM prompts.

**Finance check.** Seven points fewer returns on 100 parcels saves about ₹1,050 to 1,400 in freight. On the sample conversations the agent costs ₹1.38 per re-attempt booked. Even if only 70% of those are delivered, that is about ₹2 per parcel saved.

## Scope

**In the pilot:** all five failure reasons; English, Hinglish, Hindi and Tamil; new slot, address fix, switch to prepaid, return; one reminder; STOP; desk console with takeover; per-brand tone, languages and allowed actions; a photo of a sign as the landmark, and voice notes; an exact location code (DIGIPIN); stricter handling of parcels that failed twice.

**Not in the pilot, and why:**

- *The real WhatsApp channel.* Template approval and number setup take longer than five days. The web chat has the same message flow, so only the sender changes.
- *Refunds, damaged goods, disputes.* These go to a person. The agent may not promise anything.
- *Voice calls.* Customers who stay silent go to the desk after one reminder, as Ritu asked.
- *Choosing a courier or a route.* This belongs to the TMS.

## Risks

| Risk | What we do |
|---|---|
| TMS loses the reply to a write that worked | The write and its idempotency key are stored before sending. Retries reuse the key, and we check the shipment when a reply looks wrong |
| Rate limit of 30 a minute | Customers go first; polling may use only half of the budget. One key can finish roughly 10 rescues a minute, so a national rollout needs a higher limit |
| Webhook drops events | We poll anyway. The webhook only makes it faster |
| Agent misreads a message | Nothing is written until the customer confirms the read-back. After three misses a person takes over |
| Personal data reaches an AI vendor | Names, phones, pincodes and addresses are masked first. Addresses are parsed on our own server |
| A parcel at its second failure is lost | Full address read back, a backup number, a landmark or location, and a person after two hours of silence |
| A location shared from the office sends the courier there | The page asks first, positions far from the city or not exact are refused, and the customer confirms the address |
| A photo or voice note holds an address that masking cannot see | Neither goes to an AI service. Signs are read in the customer's browser, voice notes are heard by the desk. Files are deleted after 7 days |
| Customer keeps the slot but is not home | Not solved in week 1. We measure it, then decide on a same-day reminder |
| Night-time messages | No automatic messages between 9 pm and 8 am, so the 30-minute target applies to the daytime only |

## Questions for Ritu

1. **What is the 31% a share of?** Only 18% of COD parcels fail the first attempt, so 31% cannot be a share of all of them. We assume it is the share of NDRs that end in a return.
2. Does STOP cover one parcel or every parcel to that phone number? We assume the phone number.
3. When a customer pays online after a failed COD attempt, should the parcel wait for the payment? We assume it does not.
4. May a speech service in India hear customers' voice notes, if it does not keep them? Until Legal agrees, the desk listens.
5. May the agent message at night if the failed attempt was late in the evening? We assume no.
