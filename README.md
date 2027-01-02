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

### Your own ready-made themes

A theme with its sources, its keywords and its report can be added in one click from the Suivis tab. Write yours in `data/packs.json`, which Git ignores; `fixtures/packs.json` shows the form, with an invented theme.

### Ready-made by trade

On its first start Radar asks for your trade: manager, human resources, teacher, craftsperson or small business. Each recipe is a theme with public feeds, most of them of the French administration, its keywords and its monthly report (`src/core/trades.ts`). They stay in the Suivis tab, under « Partir d’un métier ». None uses Google News, whose feeds are for a personal use.

### On your phone

At first Radar answers this computer alone, with no sign-in. To read it on your other devices, on your own private network:

1. On Windows with [Tailscale](https://tailscale.com), or a control server of your own such as Headscale, run `.\tools\phone.ps1`. It makes a certificate on this computer, good for its private name alone, throws away the key that signed it, and asks Tailscale to carry the port.
2. In Radar, Digest tab, « Sur ton téléphone »: « Installer le certificat » shows a code to scan. The page it opens says what to do, once a phone.
3. Then « Ouvrir » and scan the second code. That link works once, for ten minutes.
4. On the phone, add a passkey, so that you can come back without a link. Install the page on the home screen to get its notifications.

If your address has a public certificate already (`tailscale serve --bg --https=8790 http://127.0.0.1:8790`), skip the script and the certificate, and enter the address in Radar. `.\tools\phone.ps1 -Remove` takes everything back. The certificate lasts about two years.

Once open, every device signs in, this computer too: its desktop shortcut does it by itself. « Refermer » closes it at once and keeps your data. Radar stays yours alone: it makes no link for someone else.

### Copies and updates

While it runs, Radar makes one checked copy of its database a day, before anything else at its start, and keeps them 14 days. They are in your own folder, `.brain/app-copies/radar`, so that deleting Radar's folder leaves them. Every 28 days it restores the newest one apart, to see that it is whole. They hold the follows, the articles and the reports; the settings, the keys and the audio beside the database are not in them.

```bash
node tools/app.mjs status           # the version, running or not, the copies
node tools/app.mjs copy             # one more copy, now
node tools/app.mjs update           # what the published version brings
node tools/app.mjs update --apply   # takes it
```

An update copies the data, takes the published version, installs it, starts it and asks whether it answers. If anything fails, the former version and its data come back.

Radar looks for a new version when it starts, then once a day. Its page then says « Mise à jour disponible », with what is new and « Mettre à jour et relancer »: the page waits, loads itself again, and says whether the new version runs or the former one is back, and why. Nothing is taken without that click, and only the computer that runs Radar has the button: your phone shows the announcement alone. A Radar that the hub starts leaves its updates to the hub.

On Windows, « Radar - Mettre à jour » in the Start menu does it (`.\install.ps1 -Apply` puts it there). It refuses a folder whose code you changed.

### With accounts

`RADAR_AUTH=passkey` gives each person an account of their own. The first person makes theirs; each other one needs a code, which the first draws in the account's page, for one person, once, for seven days. `RADAR_SIGNUP=open` takes anyone, and `RADAR_INVITE` asks a code of the first account too: on Cloudflare, nobody signs up until that secret is set. A session nobody used for 14 days ends. Over https, one more passkey, a new way in and the account's end ask the passkey again. A device that never came before, and unusual refusals, are told by the notifications.

### What runs, and when

Digest tab, « Au démarrage et en arrière-plan »: whether Radar starts with Windows, whether it reads your sources and prepares your reports by itself, and whether the AI writes their summaries. A change applies at once. If the file of these choices (`data/services.json`) is damaged, the reports and the AI stay off until you turn them on again. The start with Windows is a scheduled task of your user, `\Radar\Demarrer`, that the switch makes, enables or disables; it can be changed on that computer only. `.\tools\startup.ps1` says its state, `-On` and `-Off` change it.

### Reports by e-mail

Optional. On Windows, `.\tools\settings.ps1` asks for the mailbox and its password on the computer, keeps them encrypted by Windows in `data/settings.xml`, and starts Radar again. Elsewhere, set these variables in the environment that starts the server, never in a file of this repository:

| Variable | Value |
|---|---|
| `RADAR_SMTP_HOST` | the SMTP server of the mailbox that sends, such as `smtp.gmail.com` |
| `RADAR_SMTP_PORT` | `465` (default) or `587` |
| `RADAR_SMTP_USER` | that mailbox's address |
| `RADAR_SMTP_PASSWORD` | its password for applications, not the account's own password |
| `RADAR_MAIL_TO` | the one address that receives the reports (default: the mailbox itself) |
| `RADAR_MAIL_ACCOUNT` | with passkey accounts only: the id of the account whose reports are sent |

Gmail gives a password for applications once the account has two-step verification. Then choose « L'envoyer par e-mail » in a follow's sources, and try it from the Rapports tab.

### A company, a right or a question

In the Suivis tab, « Suivre une entreprise, un droit, un prix… » asks for a name and adds the news of the last month, sorted by relevance. The search goes to Google News, with the name you typed. The pages you give are watched for their changes. Job offers are not collected.

The limits written on watched pages (« dépôt avant le 30 juin 2027 ») appear above the feed, with the line that says them. They are read by rules, in French: check the page before you rely on one.

A question is followed with the words that name its two sides. Its monthly report gathers what was published on both; with the AI of the summaries on, it answers the question from those titles and extracts, starting from the answer of the month before.

« Les outils d’une app » takes a `package.json`, a `requirements.txt` or a list, and follows each package: its new versions, patches left out, and the known flaws of the npm and PyPI versions you use, from npm and OSV. Radar sends npm, PyPI, OSV or GitHub the name of each package, and its version to look for flaws, never the file.

« Ce qui se passe près de chez moi » reads public calendars, an iCalendar address (`.ics`) or a page that describes its events with schema.org: concerts, exhibitions, associations, conferences. Each event to come is told once, and again when its date changes. A repeated event counts for its first date only.

« Les études et les livres sur un sujet » searches HAL, the BnF's catalogue and, with English words, arXiv, once a day, through their public APIs. Radar sends them the words, nothing else.

« Le prix d’un produit » reads the price a shop writes on its page for the search engines (schema.org) and says when it goes down, or when it reaches yours. « Un bien immobilier » watches the pages you give. « Un abonnement » keeps its renewal date and its notice, and puts the last day to cancel among the dates not to miss. Radar reads robots.txt first, and a site that refuses is not read.

### leboncoin, Dealabs and idealo, by their e-mail alerts

leboncoin and idealo forbid robots, so Radar never opens their pages. You save a search there and turn on its e-mail (« Mes recherches », then the envelope), or make a keyword alert on Dealabs, or a price alert on idealo; Radar reads those e-mails.

1. Best make a mailbox for these alerts alone: its password opens nothing of yours. In your usual mailbox, a filter on the senders forwards them to it ([Gmail's steps](https://support.google.com/mail/answer/10957)).
2. On Windows, `.\tools\settings.ps1` asks for that mailbox and its password for applications. Elsewhere, set the variables below.
3. In the Suivis tab, choose « Un produit sur leboncoin, Dealabs et idealo » with the words of your alert and your maximum price, or « Les erreurs de prix signalées sur Dealabs ».

| Variable | Value |
|---|---|
| `RADAR_INBOX_HOST` | the IMAP server of that mailbox, such as `imap.gmail.com` |
| `RADAR_INBOX_PORT` | `993` (default) |
| `RADAR_INBOX_USER` | its address |
| `RADAR_INBOX_PASSWORD` | its password for applications |
| `RADAR_INBOX_FOLDER` | the one folder read, or the Gmail label (default `INBOX`) |

Every ten minutes Radar asks for the e-mails of the last 7 days from these three senders, and downloads only those. It opens the folder read-only: nothing is marked read, moved or deleted. A listing at your price comes first in the feed, with a notification between 8:00 and 22:00 when they are on. One far below (under 40 % of your maximum, or under the price you set in the follow's sources) is marked « à vérifier »: on leboncoin it is often a scam or a broken object. Radar checks neither the seller nor the deal.

With the hub's common folder (`HUB_DATA`), Radar and the app Erreurs de prix see each other's products that have a maximum price. Radar writes `radar/shared/followed-products.json` there, reads `erreurs-de-prix/shared/followed-products.json`, and changes only its own.

In the same folder, Radar keeps the releases to come of what you follow in `radar/shared/agenda.json`, for a calendar that gathers the dates of several apps. It writes the file again when a date changes. Without `HUB_DATA`, it writes nothing. The hub gives it to the apps it starts; for Radar opened by its own icon on Windows, `.\tools\settings.ps1 -Common <folder>` keeps it.

### One fact, several publishers

Articles whose titles tell the same fact within five days are one card in the feed, with the other publishers under it, and the reports list the facts told the most. The grouping compares the titles' rare words. It says how many publishers tell a fact, not that it is true: they often repeat one another.

### Ask your own watch

« Interroger ta veille », in the Gardés tab, takes a question in plain French, such as « Qu'ai-je lu sur le feedback cette année ? ». Radar reads the words and the period in it by rules, shows what it understood, and lists the articles you read or kept that hold those words, the most telling first. You can look in what you kept only, or in all of Radar. It compares words, in titles, extracts, publishers and themes: a synonym is not found.

With the AI of the summaries on, « Rédiger une réponse » sends it your question and the titles and extracts of the first 20 articles. Its answer puts the number of a source after each claim; a number that matches no source is removed. At most 20 questions a day.

The date of a reading is kept since this version. What you saw before has none, and is found with « Tout Radar » unless you kept it.

### What rises

« Ce qui monte », in the Digest tab, lists the words and the pairs of words that the titles of the last 14 days hold much more than those of the 8 weeks before, with the articles. « Masquer » hides one, and « Remettre » brings it back. A fact told by ten publishers counts once, and at least three publishers must hold the subject. The reports list those none of their follow's keywords names. It compares words, so read the articles before you conclude. A follow needs a past first: at least 15 titles in those 8 weeks.

The thresholds are in `src/core/signals.ts`. To change some, write them in `data/signals.json`, which Git ignores and Radar reads each time:

```json
{ "recentDays": 21, "publishers": 2, "strength": 2 }
```

### Where the sources do not agree

Under it, « Où tes sources ne sont pas d'accord » shows the facts whose titles give different figures for one thing (« 300 postes », « 450 postes ») or speak of a denial, and the subjects, among your keywords and what rises, on which publishers take opposite sides. The feed and the reports say it too. Rules on the words of the titles find them (`src/core/debates.ts`): a title that asks a question, denies, or holds words of both sides is left out. They miss some, and take some irony at its word; they never say who is right.

### The month, aloud

« À écouter », in the Rapports tab, tells the last month and the one under way in a few minutes: for each theme, the first thing to read, the facts several publishers tell, what rises and the opposite views. Rules write the text; a report's AI summary is read too when there is one.

On Windows, « Préparer l'audio » makes a file with a French voice of the system, kept in `data/audio` (about 2 MB a minute, the last four files). It plays on a phone with the screen locked, and downloads for a commute without network. `RADAR_VOICE=off` turns it off. Without that voice, the device you read Radar on reads the text with a voice of its own. No text is sent to a service.

### Prepare an action, for a project

« Préparer » under an article opens a draft: a task, an event or a message, filled in from the title, the extract and the first date limit they hold. Change it, then keep it: it waits in « À faire », in the Gardés tab. Radar sends nothing. You carry it yourself: an event as a file your calendar opens, a message in your own mail app, without a recipient, and any of them as a text to paste.

In « Mes projets », name a project and the words that concern it. An article whose title holds one of them says « Touche : » and the project's name, and the draft is linked to it. Radar compares words only.

### From reading to doing

A report proposes one thing to try with your team when one of its articles says how to do something. With the AI of the summaries on, for a follow that asks for it, the idea is worded for you, from that article or from the favourite; else you word it. « Essayer », in the Rapports tab, keeps it with a day.

On that day Radar asks above the feed whether it worked (« Pas encore » asks again a week later, and keeps what you had noted), and by a notification when they are on, never before 9. Under the reports, « Ton bilan » counts by month what you marked seen, kept and applied (the actions done and the trials answered). It counts your own gestures only: Radar still does not record clicks or reading time.

### People, for a project

A project can follow people and themes: in « Mes projets », tick them, and all they publish is gathered under it. A person is a follow like another, with one source or more: a YouTube channel (it needs your key, which `.\tools\settings.ps1` asks for), an RSS feed, a PeerTube channel.

Radar does not read TikTok, Instagram or X by itself. Paste the address of a post in the Gardés tab, open « C'est le post de quelqu'un que je suis », pick the person, and paste the caption: Radar files it under them.

With the AI of the summaries on, « Me proposer jusqu'à trois idées par semaine » sends it, once a week, the project's name and description, and the titles and captions of what touched the project in the last seven days. It proposes at most three changes, each with a small test and its post. « Je la prends » adds one to « À faire ». Radar counts how many you took. The AI does not watch the videos: open the post before you decide.

### With your own log of decisions

Set `RADAR_BRAIN` to a folder on the machine that runs Radar (on Windows, `.\tools\settings.ps1 -Brain <folder>` keeps it), and an article that touches a project also shows up to three decisions of that project to read again: those that hold the same word, those that say it in their title first. A decision that a later « REVERSAL: <its title> » takes back is left out. Radar says that both speak of the word, not that the decision is wrong.

The folder holds `projects.yaml`, a registry:

```yaml
my-house:
  title: My house, its works and its bills
  root: .                      # relative to the folder; without it, no decisions
  decisions: notes/house.md    # relative to the root, one path or a list; notes/decisions.md by default
```

A log is Markdown, one heading for each decision: `## 2027-01-31 — The title`, or `## ADR-012: The title (2027-01-31)`. Beside `house.md`, the files of a folder `house/` are read too. In « Mes projets », pick the project by its name in the registry.

Radar only reads that folder, for the machine's own account. Nothing of it is stored in Radar, shared, put in a report or sent to an AI.

### Links to read later

Paste one in the Gardés tab, or share it to Radar from a phone where the app is installed (Android; an iPhone does not offer this to web apps). Radar reads the page once for its title, removes the usual trackers from the address, and puts the link in the feed and among what you keep.

### Videos to see

« Vidéos à voir », in the Gardés tab, gathers the videos you have not seen: those of the channels you follow, and the links you kept. Say how much time you have, and it shows those that fit. A PeerTube channel needs nothing; a YouTube one needs your key for its official API (`RADAR_YOUTUBE_KEY`), which also gives a YouTube link its title and its length.

### Your own algorithm

« Mon algorithme » orders the feed by criteria you set and see: urgency, relevance, tastes, freshness, length, diversity and surprise, saved as « recettes ». It runs in the page (`web/algo.js`). It learns only from « Utile » and « Pas pour moi »: about a follow, a publisher, a keyword, and a word of the titles once two answers agree on it. An old answer counts for less, half after six months (`LEARN` in `web/algo.js`). Radar does not record clicks or reading time. The panel « Régler » lists all it learned; correct one, « Oublier » one, or erase everything. With the algorithm on, the reports order their articles by these tastes too. Each item says why it is where it is.

### Things to follow

Off by default, in the Digest tab. When on, Radar sends AniList the number of each anime you follow, and Apple Podcasts two or three words of each theme sorted by relevance. Nothing is followed without you.

### The hub's logbook

Off until you attach it: on the PC that runs the hub, a follow can take the source « Journal de bord du hub ». Radar then tells, as lines of your feed, what your other apps did: a work session ended in App Focus, a plant watered. The words come from a short table (`src/sources/hub-journal.ts`, the hub's `contracts/logbook.json`), never from the apps' messages, and the lines stay private like the rest of your feed.

Radar reads the household journal the hub's bridge keeps, at `http://127.0.0.1:8795` (`HUB_JOURNAL_URL` names another port of this computer). The bridge serves it on its own PC only: a Radar installed on another PC than the hub's cannot read it yet, and the source says so.

### With the hub's notification centre

On the PC that runs the hub, Radar and its notification centre work together:

- a report that is ready, for a follow where you ask for a notification, is also told to the centre by the hub's bus. Radar's own notifications stay.
- what the alerts of leboncoin, Dealabs and idealo brought at your price is told too: the name of your follow and how many, never the listing, its price or its link.
- what the centre keeps for the digest is shown at the end of the Digest tab, « Dans tes autres apps ». Radar reads one file, `notices/digest.json` in the hub's cache folder: the one the hub names when it starts Radar (`HUB_CACHE`), else its usual one under `%LOCALAPPDATA%` (`src/node/hub-folder.ts`); `RADAR_HUB_DIGEST` names another, or `off`.

Without the hub nothing changes.

### Summaries by an AI

Optional; everything else works without it. `.\tools\settings.ps1` asks for it too. `RADAR_AI=claude` uses the Claude CLI of the machine, `RADAR_AI=api` the Claude API with `ANTHROPIC_API_KEY` from the environment. The titles and extracts of a report are then sent to it, for the follows where you ask for it.

### Publishing what you make

The Publier tab is your own channel: an application, some code, an artefact, an idea or an opinion, each with a title, a few lines or an https link, and a theme; or a photo. You write it, correct it and take it back. All of it is private, and nothing of your watch goes there: no follow, no source, no report. Your own tools can read it by an address of its own (« Créer une adresse »), as below; the reading API also lists what you took back since a date, in `removed`. The code is in `src/core/creations.ts`.

The box at the top publishes in one go: a few words, whose first line becomes the title and whose link is found, or photos (`web/quick.js`). What you write there stays on the device until it is sent. « Garder en brouillon » keeps a publication that is not finished: no address, feed or tool shows it, publishing it dates it that day, and deleting it leaves nothing.

« Aperçu » shows the publication as the channel will, with its photos, and says who will read it: you, or also whoever has one of the channel's addresses, by their names. « Modifier » goes back, « Publier » sends it. It is optional while you are the only reader; once an address exists, or when that cannot be checked, « Publier » shows it first.

On an Android phone where Radar is installed, share photos or a text from another app to Radar and the box opens filled; a link goes to the Gardés tab as before, with « Le publier plutôt ». A long press on Radar's icon offers « Publier ». An iPhone gives installed pages neither: open the tab there.

On the PC that runs the hub, your other apps can propose a publication there, from the journal the hub's bridge keeps. You choose which ones in the Digest tab, « Ce que tes apps peuvent proposer »: all are off at first, and one turned off proposes nothing more. « Relire et publier » opens the form already filled; nothing is published without you, and « Écarter » ends a proposal. App Focus and Plantes propose one line for the week that ended; any other app proposes what it sends itself on `hub/<app>/publication`, until it takes it back (`hub/<app>/publication_retiree`). Radar keeps no copy of a proposal, only your answer (`src/sources/app-creations.ts`).

The search field finds your publications by any of their words, accents aside, and by their date (« janvier 2027 »). « Mon année » shows a year month by month, with its themes and its photos; the page counts it itself, without an AI (`web/year.js`).

A publication holds up to ten photos; the first one is its cover. Its readers get them all in the JSON feed and the reading API, and the first one in the RSS feed, which has room for one. Of a photo, Radar keeps a copy of 2048 pixels and 1.4 MB at most, made on your device, and removes what the file says of the place, the date and the camera (`src/core/photo.ts`). It can carry a link to the original, in Immich for instance; the copy shows whether that library answers or not. An iPhone's photo (HEIC) is read on your device too, by [libheif](https://github.com/strukturag/libheif) where the browser cannot. An original at an `http` address, such as a library at home, is shown to you and not told to your tools.

### Reading Radar elsewhere

Each « recette » can be read as an RSS or JSON feed, from the panel « Régler ». Each theme that has a report has a channel in the Rapports tab: its finished reports arrive there private, and the channel's link shows only those you share, with the titles, links and publishers they cite; the page says so before you share. Every address holds its own secret, opens one recipe, one channel, one project or your own publications for reading, and can be cut. Radar shows it once and keeps only its hash.

A project's news go to the app that works on it: « Montrer ailleurs », on the project in the Gardés tab, gives a key. Paste it in the project's page of the Console, or in any tool that reads the API below. It opens that project's news, read or not, newest first, without those marked « Pas pour moi ».

Our tools can use the reading API with the same token:

```bash
curl -H "Authorization: Bearer <token>" "http://127.0.0.1:8790/api/flux/publications?since=2026-12-01T00:00:00Z&limit=50"
```

It answers publications (`src/core/publication.ts`). `since` compares when Radar found the item, or when you shared the report. Only https links go out.

Radar listens on this machine only. To share outside, set both variables and point an https tunnel at the second port, never at the first:

| Variable | Value |
|---|---|
| `RADAR_SHARE_PORT` | a port that answers these reads and nothing else of Radar, such as `8791` |
| `RADAR_SHARE_ORIGIN` | the https address the tunnel gives it |

### For your own agents

Claude Code and other tools that speak MCP can read Radar on the computer that holds it: search what you read, kept or received, see what is new, for one project too, and read the reports. From Radar's folder, in PowerShell:

```powershell
claude mcp add --scope user radar -- node "$PWD\node_modules\tsx\dist\cli.mjs" "$PWD\src\node\mcp.ts"
```

It opens the store's file read-only, so an agent can change nothing, and it works whether Radar runs or not. It opens no port. What an agent reads there goes to the AI that agent uses. `claude mcp remove --scope user radar` takes it back.

## The screens, described

`screens/` holds one file per screen: whom it is for, its question, its pieces, what each button does and which fields it saves. `screens/parcours.json` holds the journeys from one screen to the next. `tests/screens.test.ts` compares them with the page and the server, so a pull request that changes a button or a field changes its file too.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): you may use, change and share this code for any noncommercial purpose.

To use it in a paid product or service, or to sell it, ask for a commercial license first: open an issue in this
repository.

The third-party libraries it installs keep their own licenses.
