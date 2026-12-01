# Car insurance quote Flow

A WhatsApp Flow that prices a car insurance policy live. The customer describes the car,
the endpoint prices every plan for it, and the last screen shows the monthly total with
the add-ons they picked.

```
VEHICLE ──▶ COVERAGE ──▶ QUOTE ──▶ complete
 make        plan         accept
 year        add-ons      terms
 usage
```

The endpoint is stateless: each screen carries the answers it needs in its own data, so
any instance behind a load balancer can answer any request.

Built with [wa-flowkit](https://github.com/tiagomaker/flowkit).

## Develop

```sh
npm install
npm run dev
```

The preview renders every screen on a simulated phone and runs your endpoint handlers
in-process. Edit `flow.ts` and the preview reloads.

| File        | What it holds                                             |
| ----------- | --------------------------------------------------------- |
| `flow.ts`   | The screens, the pricing (`basePremium`) and the endpoint |
| `server.ts` | A Node HTTP server for production                         |
| `.env`      | Your tokens and keys (never commit it)                    |

Replace `basePremium` and the `PLANS` and `ADDONS` tables with a call to your rating
engine.

## Go live

1. **Create keys.** WhatsApp encrypts every request to your endpoint.

   ```sh
   npx flowkit keys generate
   npx flowkit keys upload
   ```

   Copy `flow-private.pem` into `FLOW_PRIVATE_KEY` in `.env`.

2. **Run the endpoint** somewhere WhatsApp can reach over HTTPS, set
   `FLOW_ENDPOINT_URI` to its URL and `META_APP_SECRET` to your app secret.

   ```sh
   npm start
   ```

3. **Deploy and try it** on your own phone:

   ```sh
   npm run deploy
   npx flowkit send car-insurance-quote --to <your number> --draft
   ```

4. **Publish** when it works: `npm run deploy -- --publish`.

Your webhook receives `quote_id` and `accept_terms` in the `nfm_reply` message.
