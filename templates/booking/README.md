# Appointment booking Flow

A WhatsApp Flow that books appointments against live availability. The data endpoint
offers only open dates and times, rejects a time that someone else took a moment ago,
and books it when the customer confirms.

```
SERVICE ──▶ SLOT ──▶ DETAILS ──▶ SUMMARY ──▶ complete
 service     time     name         confirm
 date                 email
                      notes
```

Built with [wa-flowkit](https://github.com/tiagomaker/flowkit).

## Develop

```sh
npm install
npm run dev
```

The preview renders every screen on a simulated phone and runs your endpoint handlers
in-process, so you can click through the whole booking before touching Meta. Edit
`flow.ts` and the preview reloads.

| File        | What it holds                                                      |
| ----------- | ------------------------------------------------------------------ |
| `flow.ts`   | The screens (`defineFlow`) and the endpoint (`createFlowEndpoint`) |
| `server.ts` | A Node HTTP server for production                                  |
| `.env`      | Your tokens and keys (never commit it)                             |

Bookings live in an in-memory `calendar`. Replace `calendar.openSlots` and
`calendar.booked` with your database or scheduling API.

## Go live

1. **Create keys.** WhatsApp encrypts every request to your endpoint.

   ```sh
   npx flowkit keys generate
   ```

   Copy `flow-private.pem` into `FLOW_PRIVATE_KEY` in `.env`, then register the public
   half for your phone number:

   ```sh
   npx flowkit keys upload
   ```

2. **Run the endpoint** somewhere WhatsApp can reach over HTTPS and set
   `FLOW_ENDPOINT_URI` to its URL. For a quick test, a tunnel works:

   ```sh
   npm start
   # in another terminal: cloudflared tunnel --url http://localhost:3000
   ```

   Set `META_APP_SECRET` to check that each request really comes from Meta.

3. **Deploy and try it** on your own phone:

   ```sh
   npm run deploy
   npx flowkit send appointment-booking --to <your number> --draft
   ```

4. **Publish** when it works. Published Flows can't be edited, only replaced.

   ```sh
   npm run deploy -- --publish
   ```

The final `complete` response reaches your webhook as an `nfm_reply` message carrying
`booking_id`, `service`, `date`, `time`, `name`, `email` and `notes`.
