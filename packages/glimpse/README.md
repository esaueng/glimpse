# @esaueng/glimpse

Counts what people do in your app, after they say yes, as daily totals in your own
[Glimpse](https://github.com/esaueng/glimpse). No cookies, no ID, no record of what one person did.

- **One file, `glimpse.json`,** says in plain words what the app may count. The card shows it to people, your server
  checks every message against it, and a person approves it in Glimpse.
- **A card that asks.** Nothing is ticked, and yes and no weigh the same. An answer holds for six months.
- **Nothing before a yes.** Until then, nothing is sent or remembered for later.

The package has no dependencies. Your app needs a server at its own address, such as a Cloudflare Worker, with a service
binding to Glimpse in the same account.

> **For now, Glimpse accepts these lists only from OpenLattice3D.** An entrypoint for every app comes later. Websites can
> use the [Glimpse tag](https://github.com/esaueng/glimpse/blob/main/docs/INSTALL.md) today.

## 1. Install, and write glimpse.json

```sh
npm install @esaueng/glimpse
```

```json
{
  "$schema": "./node_modules/@esaueng/glimpse/glimpse.schema.json",
  "app": "my-app",
  "name": "My App",
  "notice": 1,
  "purposes": {
    "usage": "What you do, such as opening the app or saving a file.",
    "performance": "How long saving takes, in three ranges."
  },
  "never": ["Your files or their names", "Anything that identifies you"],
  "events": {
    "app_opened": { "purpose": "usage", "says": "That you opened the app", "notice": 1 },
    "file_saved": { "purpose": "usage", "says": "The type of a file you saved", "notice": 1, "values": ["png", "svg"] },
    "save_time": {
      "purpose": "performance", "says": "How long saving took, in three ranges", "notice": 1,
      "ranges": { "lt_1s": 1000, "1s_10s": 10000, "gte_10s": null }, "unit": "ms"
    }
  }
}
```

| Entry | Meaning |
| --- | --- |
| `app`, `name` | The app's id in Glimpse, and the name people know |
| `purposes` | The text of each tick box: `usage` ("What I use"), `diagnostics` ("What goes wrong"), `performance` ("How long things take"). Only the ones you use |
| `never` | What is never sent. Shown in the card |
| `events` | Each event with its purpose and the sentence people read before they say yes |
| `values` or `ranges` | The only values an event can carry. A range has a name and an upper limit that is not part of it; `null` is no limit |
| `unit` | What the numbers of the ranges are. People read `ms` and `bytes` as "below 1 s" or "10 MiB or more", and any other word as it is |
| `notice` | A yes covers the notices up to its own. When you add an event or change what it says, raise the number of the file and give the event that number. People who said yes are then asked about it. Raising only the number of the file, for another text in `purposes` or `never`, asks nobody again |

## 2. In the browser

```ts
// src/glimpse.ts
import { createGlimpse } from "@esaueng/glimpse";
import { invite, openCard } from "@esaueng/glimpse/card";
import file from "../glimpse.json";

export const glimpse = createGlimpse(file);

/** For a button such as "Privacy". People can read and change their answer there. */
export const openPrivacy = () => openCard(glimpse);

export function fileSaved(type: "png" | "svg", milliseconds: number) {
  glimpse.count("file_saved", type);
  glimpse.count("save_time", milliseconds);
  // Asks in a corner of the page, if there is something to ask.
  invite(glimpse);
}
```

Always give people a button for `openCard()`: it is their way to stop. TypeScript needs `resolveJsonModule`.

- `count()` does nothing without a yes and never throws. It warns in the console about an event or value that is not in the file.
- Counts are sent together after two seconds, and when the page is hidden or closed. They are not sent again after a failure.
  One message holds up to 50 different items, each at most 20 times.
- `invite()` does nothing after a no, after someone closed the question on this page, or while the browser asks not to be tracked.
- `createGlimpse(file, { path: "/api/counts" })` changes the address. The default is `/api/glimpse/usage`.
- `createGlimpse(file, { carry: { key: "my-app.consent", grants: { "yes-v1": 1 } } })` takes over an older yes once: here, the value
  `yes-v1` in `localStorage` covers notice 1. It then holds for six months, and the old entry is deleted.
- `glimpse.state()`, `glimpse.subscribe()` and `glimpse.choose()` are there for a card of your own.

### The card

`openCard()` and `invite()` take `{ theme: "light" | "dark" | "auto", side: "left" | "right" }`. The side is that of the
question in the corner. The card is in English. It works under a strict Content Security Policy and with Trusted Types.

If the question would cover something people need, such as a bar at the bottom of a phone, set these. They keep it away from an edge, or below
another layer of your page:

```css
:root {
  --glimpse-bottom: 80px;
  --glimpse-top: 64px;
  --glimpse-layer: 10;
}
```

Its colours are custom properties too. If you change them, check the contrast in light and dark.

```css
:root {
  --glimpse-background: #ffffff;
  --glimpse-text: #17202e;
  --glimpse-muted: #536176;
  --glimpse-line: #d5dce6;
  --glimpse-button: #e9eef5;
  --glimpse-accent: #1f5fbf;
}
```

## 3. On your server

```ts
// worker/index.ts
import { relay } from "@esaueng/glimpse/worker";
import file from "../glimpse.json";

interface Env {
  GLIMPSE: unknown;
  GLIMPSE_LIMITER: RateLimit;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (new URL(request.url).pathname === "/api/glimpse/usage")
      return relay(request, {
        file,
        glimpse: env.GLIMPSE,
        limiter: env.GLIMPSE_LIMITER,
        waitUntil: (promise) => ctx.waitUntil(promise),
      });
    return new Response("Not found", { status: 404 });
  },
};
```

```jsonc
// wrangler.jsonc, beside what is already there
{
  // The Worker of your Glimpse, and the entrypoint for this app.
  "services": [{ "binding": "GLIMPSE", "service": "glimpse", "entrypoint": "OpenLattice3DIngest" }],
  // For all people together, in each Cloudflare location: 120 messages a minute. The number is yours to choose, unique in your account.
  "ratelimits": [{ "name": "GLIMPSE_LIMITER", "namespace_id": "1001", "simple": { "limit": 120, "period": 60 } }]
}
```

The entrypoint decides which app the counts belong to, and `app` in glimpse.json must be the same. Without the binding, or with
`on: false`, nothing is counted and the app works as before. Without a limiter, every message is refused.

| Answer | Reason |
| --- | --- |
| 204 | Passed on, or nothing to do: a privacy signal, no binding, or switched off |
| 400, 413, 415 | Not a message from this package, or too long |
| 403, 405 | From another website, or not a POST |
| 429 | Over the limit, or no limiter |
| 503 | Glimpse did not answer |

## 4. Approve it in Glimpse

After the first message arrives, Glimpse shows the list under **Settings → Apps**, in the
app's part "From the app itself". A person approves the events and values that
may count. Until then nothing about them is stored, so counts from before the approval are lost. New events and new values wait
for approval again.

The first message comes from the first person who says yes, so say yes yourself after a release.

## Check the file

Put it in the scripts of your `package.json`, and run it where your tests run. (`npx glimpse` in a folder without this package
would fetch another package of that name.)

```json
{
  "scripts": {
    "check:glimpse": "glimpse check glimpse.json"
  }
}
```

```sh
npm run check:glimpse
npm run check:glimpse -- --since old.json
```

Prints the first problem of the file and ends with exit code 1. With `--since` it also prints every change for which people must be asked
again, such as a new event under an old notice. For a pull request, also the one that adds the file:

```sh
git fetch --quiet --depth=1 origin main
if git cat-file -e FETCH_HEAD:glimpse.json; then
  git show FETCH_HEAD:glimpse.json > old.json
  npm run check:glimpse -- --since old.json
fi
```

In your own tests, use `problem(file)` and `compare(parseFile(old)!, parseFile(file)!)` from `@esaueng/glimpse/file`.

## What is sent, and what stays in the browser

A message from the browser is this and no more:

```json
{ "v": 1, "items": [["file_saved", "png", 1], ["save_time", "lt_1s", 1]] }
```

Your server passes on event, value, purpose and number. It does not pass on headers, addresses, cookies or IP addresses, and
Glimpse adds the number to the total of the day. As with every request, your server and Cloudflare see the IP address when a message arrives.

- **Stored in the browser:** one entry in `localStorage`, `glimpse:app:<app>`, and only once there is an answer: what they said yes
  to, the notice, and the last day. It is not sent.
- **What this page has sent** is in the card, and people can download it. It is gone with the page.
- **A no counts at once,** in all open tabs. If the browser stores nothing, an answer counts only in its own tab. Totals already sent cannot be removed, because nothing says whose they are.
- **Global Privacy Control and Do Not Track** stop everything, and so does the Off switch of a Glimpse tag at the same address.

[Privacy details](https://github.com/esaueng/glimpse/blob/main/docs/PRIVACY.md#apps-that-use-the-package) ·
[Apache-2.0](LICENSE)
