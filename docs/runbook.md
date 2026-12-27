# Runbook

| What you see | What it means | What to do |
|---|---|---|
| "last sync failed, retrying" in the console | The TMS is down or slow | Nothing. Polling resumes from the page where it stopped |
| "N writes waiting" stays above zero for 15 minutes | The TMS refuses or fails writes | Open the shipment. The timeline shows the error code. Tell the TMS team if it is `INTERNAL` |
| "TMS refused the write" | The TMS said no for good, for example a pincode it does not serve | The conversation is with the desk. Fix it from the console |
| Many conversations "Needs the desk: agent could not understand" | New wording, or the LLM is off | Check `/healthz` for `"llm": true`. Add the wording to `test/phrases.test.ts` and `src/nlu.ts` |
| "Needs the desk: last chance and no reply" | The parcel failed twice or more and the customer has been silent for two hours | Call the customer. If you reach them, book the slot from the console |
| "Exact place" in the console | The centre of the 4 m square from the customer's location | Give the courier the DIGIPIN or the two numbers. Any map app finds the numbers |
| "Needs the desk: voice note to listen to" | A voice note came without words | Play it, type what the customer says, press **Give to agent**. The agent carries on |
| A customer says the slot is wrong | See below | Fix the booking first, then look for the cause |

## A wrong re-attempt

1. Open the shipment and press **Read it from the TMS now**. That is what the courier will see.
2. **Take over**, tell the customer, and book the right slot. The new booking replaces the old one.
3. Read the timeline: what the customer wrote, how the agent read it, what it read back, and when the customer said yes.
4. Add the dialogue to `test/phrases.test.ts` so it cannot come back.

## Stop the agent

- One conversation: **Take over**.
- All new conversations: set `AUTO_CONTACT=0` and restart. Open conversations go on.
- One action for one brand: remove it from `allowed_actions` in `config/brands.json`. Those requests then go to the desk.

## Data

Everything is in one SQLite file (`DB_PATH`). Back it up with `sqlite3 app.db ".backup copy.db"`. If it is lost, opt-outs are still safe: the TMS holds them and refuses writes.
