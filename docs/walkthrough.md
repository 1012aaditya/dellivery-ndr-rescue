# Walkthrough notes

## "Your bot booked the wrong day for my customer." (Ritu)

> You are right to be angry, and the customer comes first. I have moved it to Thursday evening and told them. The courier's list is already correct.
>
> Here is what happened. The customer wrote "kal nahi, parso". The agent read "kal" and showed "Delivery: tomorrow, evening. Is this correct?" The customer said yes without reading it, so our check did not catch it.
>
> I searched every booking since launch for the same wording. I will send you the count and the list today, and your desk can call the ones still open. That wording is now a test, so this mistake cannot return.
>
> What I cannot promise is that it will never misread anything. What I can promise is that you will see each case on the timeline, and that a person can fix it in under a minute.

The order matters: fix it, explain it in plain words, size it, prevent it, and be honest about what is left.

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

## Week 1 of a real rollout

Start with two brands and one city per language, about 200 NDRs a day. The desk reads every conversation for two days, then a sample.

**Every day**

- Double bookings, messages after STOP, promises of money. One case stops the rollout.
- Share contacted within 30 minutes, and share that reply. If few reply, the first message is the problem.
- Share of bookings the desk had to correct, by language.
- Share handed to the desk, by reason.

**At the end of the week**

- Delivered ÷ re-attempts booked. This is the number that saves money, and it needs the courier's final status.
- RTO rate against similar brands on the old process. One week is too short to claim the 24% target, so report it as a direction.
- Cost per *delivered* rescue, for finance.
