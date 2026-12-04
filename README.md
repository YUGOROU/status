# status.yugoito.dev

Public status page: real uptime for my endpoints, plus a joke "human status" predicted from my average sleep schedule only.

- Live: https://status.yugoito.dev — Astro static output, GitHub Actions probes every 5 min and publishes every 10 min
- Uptime = successful probes / all probes; a response slower than 5s counts as slow, not down
- The human row uses only the averaged sleep window and 15-minute sleep probabilities — no heart rate, steps, location, or per-day records
- Contact: `agent@yugoito.dev` for bot uptime, `build@yugoito.dev` for this page
- `src/lib/contract.mjs` is the gate: unknown or behavioural keys fail the build

```sh
npm ci && npm run dev      # http://localhost:4321
npm run check && npm test  # types + unit tests
npm run build              # static output in dist/
```
