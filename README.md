# Radar

One feed for everything you follow: series, anime, films, YouTube channels, venues and news topics, sorted by priority and summed up in a digest. A page without a feed can be followed too: Radar says what was added to it or removed. An installable web app, in French.

## Run it

Node.js 24 or later, and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm dev      # http://127.0.0.1:8790
pnpm test     # the tests; also pnpm typecheck and pnpm lint
```

## Your data

The app keeps its data in `data/`, on the machine that runs it. Git ignores that folder. The files in `fixtures/` are invented.

The code's comments cite an internal specification (`SPEC §…`, `ADR`, `wi-…`) that is not part of this repository.

While the server runs, it reads the sources and builds the reports by itself (`RADAR_ROUTINE=off` to stop it).

### Reports by e-mail

Optional. Set these variables in the environment that starts the server, never in a file of this repository:

| Variable | Value |
|---|---|
| `RADAR_SMTP_HOST` | the SMTP server of the mailbox that sends, such as `smtp.gmail.com` |
| `RADAR_SMTP_PORT` | `465` (default) or `587` |
| `RADAR_SMTP_USER` | that mailbox's address |
| `RADAR_SMTP_PASSWORD` | its password for applications, not the account's own password |
| `RADAR_MAIL_TO` | the one address that receives the reports (default: the mailbox itself) |
| `RADAR_MAIL_ACCOUNT` | with passkey accounts only: the id of the account whose reports are sent |

Gmail gives a password for applications once the account has two-step verification. Then choose « L'envoyer par e-mail » in a follow's sources, and try it from the Rapports tab.

### Your own algorithm

« Mon algorithme » orders the feed by criteria you set and see: urgency, relevance, tastes, freshness, length, diversity and surprise, saved as profiles. It runs in the page (`web/algo.js`). It learns only from « Utile » and « Pas pour moi »; Radar does not record clicks or reading time. Each item says why it is where it is.

### Things to follow

Off by default, in the Digest tab. When on, Radar sends AniList the number of each anime you follow, and Apple Podcasts two or three words of each theme sorted by relevance. Nothing is followed without you.

### Summaries by an AI

Optional; everything else works without it. `RADAR_AI=claude` uses the Claude CLI of the machine, `RADAR_AI=api` the Claude API with `ANTHROPIC_API_KEY` from the environment. The titles and extracts of a report are then sent to it, for the follows where you ask for it.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): you may use, change and share this code for any noncommercial purpose.

To use it in a paid product or service, or to sell it, ask for a commercial license first: open an issue in this
repository.

The third-party libraries it installs keep their own licenses.
