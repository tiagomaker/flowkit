# NPS survey Flow

A two-screen Net Promoter Score survey for WhatsApp. It needs no server: the answers
reach your webhook in the `nfm_reply` message when the customer taps "Send feedback".

```
RATE ──▶ DETAILS ──▶ complete
 0-10     topics
          comment
          follow-up opt-in
```

Built with [wa-flowkit](https://github.com/tiagomaker/flowkit).

## Develop

```sh
npm install
npm run dev
```

The preview renders both screens on a simulated phone and reloads when you edit
`flow.ts`. `npm run validate` runs the same checks without the browser.

## Go live

Put `WA_ACCESS_TOKEN`, `WA_WABA_ID` and `WA_PHONE_NUMBER_ID` in `.env`, then:

```sh
npm run deploy
npx flowkit send nps-survey --to <your number> --draft --screen RATE
npm run deploy -- --publish
```

`--screen RATE` opens the Flow on its first screen. Static Flows have no endpoint to
ask for one.

Your webhook receives `score`, `topics`, `comment` and `follow_up`.
