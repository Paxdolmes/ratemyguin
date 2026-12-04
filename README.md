# RateMyGuin

The independent, community-powered platform for discovering, rating and ranking the best pints of Guinness. Untappd meets TripAdvisor, with the competitive streak of Strava. Launching in London.

RateMyGuin is independent and not affiliated with Guinness or Diageo. Its awards are independent recognition, not official Guinness awards.

Plan: [MVP plan](https://claude.ai/artifact/74aLqdiQFh5jXn6crNKwLd) · Brand board: [v0 chat](https://v0.app/chat/mo1e03Gzeju) · logo, award badges and tokens in [`docs/brand/`](docs/brand)

## What's here

| Path | What it is |
| --- | --- |
| `mobile/` | One Expo (React Native) codebase that builds two store apps: **RateMyGuin** for drinkers and **RateMyGuin for Pubs** for pub owners |
| `mobile/src/domain/` | The Excellence Index, verified visits, anti-fraud, credibility weights, Passport badges and leaderboards, as pure functions with tests |
| `supabase/migrations/` | Postgres schema: pubs, ratings, follows, pub claims and replies, row level security, the `pub_scores` view and `pubs_near` |
| `supabase/tests/` | SQL behaviour tests for verification, anti-fraud, credibility, the Index and replies |

## The Excellence Index

Every pub gets a score out of 100 from the last year of ratings:

| Part | Weight | From |
| --- | --- | --- |
| Pour quality | 40% | pour (double), head and texture |
| Taste and temperature | 20% | taste and temperature |
| Consistency | 15% | how much the overall scores swing (a 3-point spread scores 0) |
| Atmosphere and service | 15% | optional atmosphere score |
| Value for money | 10% | median price against the city median |

Each rating is weighted by reviewer credibility (0 to 2): a verified visit counts fully, an unverified one counts 0.4, receipts add 25%, experienced raters count up to 40% more, new accounts are discounted for a month, and pub staff count for nothing. Scores are shrunk towards 70 until a pub has enough ratings, so one keen regular can't top the chart. A pub needs 3 ratings for a score and 10 to win an award: **Exceptional** 95–100, **Gold Standard** 90–94, **Highly Recommended** 80–89.

The weights are a starting point to refine with customer research. They live in `mobile/src/domain/scores.ts` and are mirrored in the `pub_scores` view; change both together.

Anti-fraud: a rating is verified when the phone is within 75 m of the pub with a GPS fix better than 60 m; one rating per pub every 3 hours; at most 12 a day; and a jump faster than 120 km/h from your last rating is refused. The database enforces these whatever the app sends, and sets verification and weight itself.

## Run the apps

Needs Node 22 and the Expo Go app (or a simulator).

```bash
cd mobile
npm install
npm start            # RateMyGuin (drinkers)
npm run start:pubs   # RateMyGuin for Pubs
```

Without Supabase settings the apps run in **demo mode** with eight made-up London pubs and about 240 sample ratings. The pub names are fictional, not real pubs.

## The live backend

The Supabase project is `yhttayboxljswczexspg` (London). The apps use it whenever `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are set: test and store builds get them from `mobile/eas.json`, and for local runs copy `mobile/.env.example` to `mobile/.env.local`. Without them the apps run in demo mode. Only the publishable key goes in the app, never the secret key.

GitHub Actions workflows look after the database. They need the repository secret `SUPABASE_ACCESS_TOKEN` (and Deploy Supabase also `SUPABASE_DB_PASSWORD`).

- **Deploy Supabase** runs on every merge that touches `supabase/`. It applies new migrations and sets the sign-in code email.
- **Weekly refresh** runs every Monday at 04:17 UTC, with nobody needed, and can be run by hand from the Actions tab:
  1. Reloads every pub in London and Dublin from OpenStreetMap. New pubs appear, renamed ones update (and show under New on the map), and pubs missing from the map for two weeks are marked closed: hidden, never deleted, so their ratings stay. A download missing more than 10% of a city is refused. Owners' own hours and website are kept. OpenStreetMap's free servers are sometimes too busy: then that city stays as it was, the run shows a warning, and next Monday tries again (a city not updated for 20 days fails the run).
  2. Renews offers found on pubs' websites while the page still shows them; the rest lapse after four weeks.
  3. Visits pub websites (respecting `robots.txt`, one page at a time per site) for offers and "Book a table" links. The text is kept on the `scrape-data` branch.
  4. With an `ANTHROPIC_API_KEY` secret, Claude reads the pages that changed and adds new offers, labelled "From the pub's website" with a link. It uses Claude Haiku 5.5 thinking at low effort, which found 37 of the 39 hand-checked offers on 3 December 2026 (the `OFFERS_MODEL` repository variable can name another model); a typical week costs a few cents. Run the workflow by hand with **check** ticked (and an **effort**, if you like) to score a model or setting against the 39 offers checked by hand in November before trusting it.
  5. Sorts pubs into Cosy, Lively, Sports and Traditional for Discover's filters: Claude reads what each pub's website says it's like, and keeps a category only with the words on the page that show it. Each pub is sorted once: the first run reads every pub with a website, for well under a dollar, and after that only new pubs, which costs next to nothing. Pubs also get Sports for live sport on TV (from OpenStreetMap, the owner or drinkers); Traditional for a listed or historic building or opening before 1945, and Lively for live music or karaoke (from OpenStreetMap); and any category two drinkers picked when rating in the last year.
  6. Sends the weekly push digest to phones that switched it on (Expo's push service, free; an optional `EXPO_ACCESS_TOKEN` secret if push security is on).

  "How busy is it?" needs no job: someone rating a pub while there can say how busy it is, and the latest answer shows on the pub's page for two hours. Answers from people who aren't there, or from the pub's own staff, are ignored.

  GitHub Actions is free for public repositories. GitHub only runs schedules from `main`, and switches them off after 60 days without activity in a public repository; the workflow re-enables itself each week, and if it is ever switched off, **Enable workflow** on its Actions page turns it back on.
- **Load pubs from OpenStreetMap** is run by hand to load one area now. Pub data © OpenStreetMap contributors.
- **Quality alerts** emails pubs on the paid plan each morning when their pint scores dip, and emails us the ratings people reported in the last day, to hello@ratemyguin.com or the `MODERATION_EMAIL` variable (needs `RESEND_API_KEY`). A note or photo reported as offensive by two people is hidden at once until someone looks.
- **Remove a rating** takes down a reported rating, or restores it with its note and photo, given the number from the reports email.
- **App Store listing** makes the iPhone app's App Store screenshots (its own screens in demo mode, at the 6.7"/6.9" size) and, with **upload** ticked, sends `mobile/store.config.json`'s description, keywords, links, categories, age rating and screenshots to App Store Connect, sets the reviewers' sign-in and notes and attaches the newest build; **submit** sends it for review. App Store Connect's privacy questions, the EU trader question and the App Review contact are answered on Apple's site.

Sign-in is by email code. Supabase's built-in email sender only allows a few emails an hour, so add your own SMTP provider (Auth → SMTP settings) before inviting testers.

## Checks

```bash
cd mobile && npm run typecheck && npx eslint . && npm test
cd supabase/seed && npm ci && npm test   # the weekly jobs
supabase/tests/run.sh   # needs psql and Postgres with PostGIS (PG* env vars)
```

CI runs all three on every pull request.

## Screenshots (demo mode)

| Discover | Pub profile | Rate your pint | Shareable pint card |
| --- | --- | --- | --- |
| ![](docs/screenshots/drinkers-1-discover.png) | ![](docs/screenshots/drinkers-2-pub.png) | ![](docs/screenshots/drinkers-3-rate.png) | ![](docs/screenshots/drinkers-4-pint-card.png) |

| Guin Passport | Rankings | Pubs: dashboard |
| --- | --- | --- |
| ![](docs/screenshots/drinkers-5-passport.png) | ![](docs/screenshots/drinkers-6-leaderboards.png) | ![](docs/screenshots/pubs-1-dashboard.png) |

## Not built yet

Receipt upload and checking (receipts already count for more in the scores), comments on ratings, embeddable rankings for pubs' own websites, and challenges and seasonal competitions. Booking a table without leaving the app needs a booking partner (DesignMyNight, ResDiary or OpenTable); until then "Book a table" opens the pub's own booking page in an in-app browser.
