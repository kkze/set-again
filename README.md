# Set Again

**Was that extra rep on the first set or the last one?** Pick a lift, find an earlier workout with the same weights in the same order, and see where the reps moved.

[Try the sample log](https://kkze.github.io/set-again/) · [Download the offline HTML](https://raw.githubusercontent.com/kkze/set-again/main/docs/index.html) · [Privacy](public/privacy.html) · [Phone screenshot](media/set-again-mobile.jpg)

The public demo contains fictional workouts. The connected build uses Hevy OAuth and is separate from the demo during integration review. Set Again is an independent project.

![Bench press with 23 and 26 total reps, plus the reason a more recent workout was skipped](media/set-again-bench.jpg)

## Three things to try

1. **Bench Press.** On Dec 30, the closest match is Dec 26. Dec 28 changed just the last weight, from 60 kg to 65 kg. Choose **All 4 matches** and notice that the last set has stayed at seven reps for three visits. Select Dec 14 in the grid to compare it with Dec 30.
2. **Leg Press.** Both totals are 30. The opening set gained two reps and each of the next two lost one. Switch to pounds. The matched dates stay put.
3. **Deadlift.** Open **All 6 matches**. The weights climb across sets, so matching only the first weight or even the sum of all weights would be misleading. The Dec 17 log swapped the middle weights. **Incline Press** shows what happens when nothing matches.

![A heatmap of four sets across six visits using the same sequence of weights](media/set-again-history.jpg)

## Reading the chart

Each pair uses the same exercise template, a strictly earlier workout and identical ordered weights in kg for every normal set. The comparison ignores warm-ups. A row needs a positive weight, a positive whole rep count and an unambiguous set order. Supersets, failure and drop sets, repeated blocks of the same exercise, timed or distance work and incomplete logs are excluded. The history explains each exclusion.

The app opens the most recent pair it can find across exercises. If none qualifies, it prefers a valid session with earlier entries to inspect. Dates use UTC. The earlier date can be changed without changing the selected workout.

The two-session chart shares one scale across both dates and all sets. A segment is one rep. Above 30 reps the bar becomes continuous. In the grid, darker cells represent more reps across the displayed range. Numbers give the exact counts. The top comparison changes to first versus selected. Each column represents one matching workout, with no interpolation between dates.

An equal weight entry can mean equal assistance. These charts describe logged numbers. They cannot establish equal effort, range of motion, rest time, body weight or machine settings.

## Run locally

Use Node.js 22.19+ and npm. No Hevy account or key is needed to run the demo or tests.

```sh
npm ci
npm test
npm run build
npm run dev
```

Open the local URL printed by Wrangler. `npm run build` rebuilds the single-file sample under `docs/` and performs a local Worker dry run. The sample can also be opened directly as a file. The tests use synthetic data and mocked upstream responses. They cover exact matching, date ordering, missing values, mixed changes, the historical grid, OAuth state, denied access, input limits, paging and the fields returned to the browser.

## Connected build

[Hevy authentication](https://developers.hevy.com/authentication) · [API reference](https://developers.hevy.com/) · [Developer terms](https://developers.hevy.com/terms)

For your own installation, publish an accurate privacy notice with your own contact details, hosting and data arrangements before connecting real accounts.

1. Deploy the Worker with `npx wrangler deploy`. There are no databases or scheduled jobs. Without all three bindings the server offers the example only.
2. Register a Hevy OAuth application with only **read-workout** and one exact redirect URI, `https://your-host.example/oauth/callback`.
3. Set the following bindings on that Worker using the dashboard or `npx wrangler secret put NAME`. Keep the secret out of CLI arguments, logs, client files and version control.

| Binding | Value |
| --- | --- |
| `PUBLIC_ORIGIN` | Exact HTTPS origin with no path or trailing slash |
| `HEVY_CLIENT_ID` | Public client ID from Hevy |
| `HEVY_CLIENT_SECRET` | Encrypted server-side secret binding |

4. Check `/api/config`. An enabled connection requires the configured origin. Use the developer portal review process before opening access to other users. For a local setup use an explicit `http://localhost:PORT` with a registered local callback. Never log a real callback URL.

The server generates a ten-minute browser-bound state cookie after consent. The callback removes the query from the address bar and sends the code and state in a same-origin POST. The Worker exchanges the code, requests up to three pages of ten workouts and returns a reduced log with temporary identifiers. It never saves the tokens or fetches linked media. It rejects redirects and failed or inconsistent pages. The app uses no-store responses and serves its own scripts, styles and fonts. The log is cleared when the page is left or the user selects **Clear my log**. The Hevy grant can be revoked separately in **Apps and AI plugins**.

### Deploy from the Cloudflare dashboard

If you prefer the dashboard editor to Wrangler, run `npm run dashboard` and use `dist/dashboard.mjs` as the entire Worker module. It packages the same server with an in-memory copy of the public files. Rebuild it whenever those files change. Use a compatibility date of 2026-12-22 or later for [redirect handling](https://developers.cloudflare.com/workers/configuration/compatibility-flags/), or enable `fetch_redirect_error` explicitly. Before adding the three bindings above, enable custom logs only and disable invocation logging, tracing and preview URLs. Only the step and its outcome are emitted on the two fixed, query-free POST endpoints for incident investigation. Empty logs and successful imports share an outcome. See the [retention limit](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#limits). Never paste a secret into the editor.

## License

Code and original illustration under [MIT](LICENSE). The bundled variable Space Grotesk Latin font comes from [Fontsource](https://www.npmjs.com/package/@fontsource-variable/space-grotesk/v/6.0.2) and is covered by the [SIL Open Font License](public/OFL.txt).
