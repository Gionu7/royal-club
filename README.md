# Royal Club Coach

A session planner for the Royal Club youth football academy. Build a training session from a library of games and drills, then run it on the pitch, one activity at a time, with a timer, coaching points and quick notes on each child.

It runs in the browser on a phone, tablet or laptop and works offline once opened. The interface and the library are in **Romanian** (default) **and English**.

It runs in one of two modes:

- **Club mode** (the current setting): one shared database for the whole club, with accounts the admin hands out. See [Club accounts](#club-accounts). The club's database is connected in `js/config.js`.
- **On one device**: no login, every screen open, everything stays in that browser. Set `CLUB_MODE = false` in `js/config.js` to go back to it.

## What it does

**Library.** 44 activities for U5 to U12, with at least two in every category for each age group: a 30-second team prayer to open the session, every game from the U7 plan PDF in this repo (*Plan de antrenament – academia de fotbal U7*), more for the youngest groups (drop-kick-catch, fox tails, bowling, 2 v 2 mini matches, champions' circle, balloon breaths), and drills and games for U8–U12 (foot tennis, pass and move, rondo 4 v 1, 1 v 1 to two gates, receive and turn, 2 v 1 to goal, give-and-go shooting, slalom, pass and shoot, passing square, end-zone game, possession 4 v 4 + 2, 5 v 5 with keepers, a 6 v 6 match with two goals (from U7), dynamic warm-up, penalty finale, stretch and review, a water break with one question). Each one has an age range, setup, how it works, coaching points, easier/harder versions, equipment, a pitch diagram and, where it helps, coach calls ("Sole!", "Green!", "Bunny hops!"). Filter by age group and category (arrival, warm-up, technique, game, finish, break) or search in either language. You can add your own activities, or copy a built-in one and edit it.

**Session builder.** Pick activities from the library, set the minutes for each block, reorder them, add water breaks and a note per block. The builder shows the running clock (0:00–0:05, 0:05–0:08 …), the total against your planned length and a colour bar of the session. The club's own session *Primul antrenament* is ready on first launch (each phone gets the club's sessions once; a deleted one stays deleted). The 60-minute U7 plan from the PDF is a template, and four templates (U5–U6 45 min, U7 60 min, U9–U10 75 min, U11–U12 90 min) give you a ready session for each age group. When you add activities to a session, the picker shows the ones that suit that session's age group first, says how many it hides for other ages, and shows them all with one tap.

**Print or save as PDF.** *Print / PDF* in the session builder lays the plan out as an A4 document: header, schedule table with the key coaching point for each block, an equipment checklist, a register of your players to tick off, one section per activity with its diagram, the coaching reminders for that age group and ruled lines for notes afterwards. Print it for the clipboard, or choose *Save as PDF* in the print window.

**On the pitch.** Press *Start session*:

1. **Who is here?** Tap the children who turned up (or add a new child on the spot).
2. **One screen per activity**, with **Back / Next** at the bottom:
   - a big timer: countdown, stopwatch, or **rounds** (e.g. 3 × 60 s with 30 s rest) that beeps and vibrates at each change; *+1 min*; a full-screen **Big timer** to show the kids. It starts by itself when each activity begins (switch this off in *Settings*)
   - **coach calls** you can tap to flash full-screen in colour, or let the app pick one at random
   - coaching points, how it works, the diagram, setup, easier/harder
   - what's up next, plus coaching reminders for the session's age group (U5–U8 or U9–U12)
   - a session clock and a progress bar you can tap to jump to any block
3. **Players** button: tap a child, pick a quick tag ("Brave dribble", "Used weaker foot" …) or type a note. It is saved to their profile with the activity it happened in.
4. **Finish**: write how it went, then keep the summary with attendance and notes.

The screen stays awake during a session. Arrow keys move between activities and the space bar starts and stops the timer.

**Players.** Add children one at a time or paste a list ("Andrei, 7" puts the shirt number in). Each child has a profile with an "about" field (parent contact, medical notes), attendance across sessions and every note written about them.

**Backup.** In *Settings* you can download a backup file (or copy it as text) and restore it on another phone. In club mode only the admin sees this, and restoring adds the file's items to the club without removing anything.

## Club accounts

In club mode everyone opens the same web address and signs in. What each account can do:

| | Admin | Trainee coach | Viewer (player or parent) |
|---|:-:|:-:|:-:|
| See session plans and the activity library | ✓ | ✓ | ✓ |
| Print a plan / save it as PDF | ✓ | ✓ | ✓ |
| Run a session: timer, attendance, notes on children | ✓ | ✓ | |
| See players, attendance and notes | ✓ | ✓ | |
| Delete their own notes | ✓ | ✓ | |
| Create or change sessions, activities and players | ✓ | | |
| Delete sessions that were held, or anyone's notes | ✓ | | |
| Create accounts, change roles, switch accounts off | ✓ | | |

These rules live in the database itself (`supabase/schema.sql`, row-level security), so a limited account cannot get around them even outside the app. `npm run test:db` checks them against a real Postgres.

The admin creates accounts in the app: **Settings → Manage accounts**. Children and parents without an email get a username (for example `andrei.pop`). Accounts work straight away: the database makes them (`create_account` in `schema.sql`), so no confirmation email and no public sign-up are involved. Changing the role to *Switched off* removes all access at once. **New password** on an account sets a password for someone who forgot theirs.

The app keeps a copy of the club data on each phone, so a session still runs at the pitch without signal; changes are sent when the connection comes back. The dot in the top bar shows the state (green saved, yellow saving, grey offline, red a problem); tap it to see how many changes wait on the phone, when it last saved to the club, and to sync now. A viewer's phone never receives players, attendance or notes. Signing out removes the club data from the phone.

### Setting up club mode (Supabase, free)

You do this once. It takes about 15 minutes.

1. **Create the project.** Sign up at [supabase.com](https://supabase.com), create a new project (choose an EU region, e.g. Frankfurt) and wait for it to start.
2. **Create the tables and rules.** In the project, open **SQL Editor → New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**.
3. **Make yourself admin.** In a new SQL query, run this with your own email and name:
   ```sql
   insert into public.invites (email, role, name) values ('your.email@example.com', 'admin', 'Your Name');
   ```
4. **Create your login.** **Authentication → Users → Add user → Create new user**: the same email, a password, and tick **Auto Confirm User**.
5. **Login settings (recommended).** In **Authentication → Sign In / Providers → Email**, turn **Allow new users to sign up** off, so nobody outside the club can make a login. The app does not need it: accounts are made by the database. **Confirm email** can stay as it is.
6. **Connect the app.** Already done for the club's project (`avyjgyztpxrvkpwrvbql`): its Project URL and **publishable / anon** key are in `js/config.js`. Both are safe to make public. Never put the `service_role` / secret key anywhere in the app. For a different project, change those two lines, or set the GitHub repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY` (**Settings → Secrets and variables → Actions → Variables**), which the Pages workflow writes into `js/config.js` when it deploys. To run on one device only, empty both values.
7. **Deploy and sign in.** With `CLUB_MODE = true` in `js/config.js` (already set), merge into `main` (GitHub Pages must be on, see below), open the site and sign in with your email and password.
8. **Bring your existing data.** On the phone where you already used the app, sign in as admin and open **Settings → Upload this device's data to the club**. A backup file works too: **Settings → Restore**. The club's own session, *Primul antrenament*, is added to the club database the first time an admin signs in.
9. **Hand out accounts** in **Settings → Manage accounts**.

**Free plan notes.** Supabase pauses a free project after 7 days without use. `.github/workflows/keepalive.yml` calls the database every 3 days (using the values in `js/config.js`) to prevent that. It reports a failure until step 2 is done. The free plan's limits (500 MB database, 50,000 monthly users) are far above what a club needs.

**Forgotten passwords.** Everyone can change their own password in **Settings**. For a forgotten one, the admin opens **Settings → Manage accounts**, taps **New password** on that account and tells them the new one.

**After updating the app.** When `supabase/schema.sql` changes, run it again in **SQL Editor** (it is safe to re-run). Until then, account creation falls back to sign-up, which needs **Allow new users to sign up** on and **Confirm email** off.

## Running it

It is a static site: plain HTML, CSS and JavaScript modules, with no build step.

```bash
npm start          # serves on http://localhost:8080 (python3 -m http.server)
npm test           # unit tests: timer, data store, sync, translations (Node 20+)
npm run test:db    # database access rules, against a throwaway local Postgres
npm run test:auth  # accounts made by the database really log in, with Supabase's own auth server (needs Go)
npm run e2e        # browser tests: one device, features, Romanian on every screen, club mode with three people
npm run e2e:real   # the real supabase-js against the real club project
```

Open `http://localhost:8080` on your computer, or use the computer's local IP address to open it on your phone over the same Wi-Fi.

### Putting it online (GitHub Pages)

The workflow in `.github/workflows/pages.yml` publishes the site whenever `main` changes. Turn it on once in the repository settings: **Settings → Pages → Build and deployment → Source: GitHub Actions**. The app then lives at `https://<owner>.github.io/royal-club/`. On a phone, open it and choose **Add to Home Screen** so it opens like an app and works without signal.

## Project layout

```
index.html            app shell
css/app.css           styles (light and dark themes)
js/app.js             screens, navigation and the live session runner
js/library.js         activities from the U7 PDF, age ranges, coaching reminders, session templates
js/library-more.js    activities for U5–U6 and U8–U12
js/diagram-helpers.js helpers for writing diagrams
js/diagram.js         draws the pitch diagrams from data
js/timer.js           countdown / stopwatch / rounds maths, beeps and vibration
js/store.js           plans, players, notes, sessions and backups (localStorage)
js/config.js          club mode switch (CLUB_MODE) and club database settings
js/cloud.js           club mode: login, accounts, syncing with Supabase
js/sync.js            merge rules between the phone and the club database
supabase/schema.sql   tables, roles and access rules for Supabase
supabase/test/        access-rule tests (npm run test:db)
tests/e2e/            browser tests (Playwright); club-mode.cjs fakes Supabase with the same rules
CLAUDE.md, .claude/   instructions and skills for Claude working on this project
js/i18n.js            interface text in English and Romanian
sw.js                 offline cache
tests/                node:test unit tests
```

### Adding a built-in activity

Add an entry to `MORE` in `js/library-more.js`. Text fields take `{ en, ro }` and `ages: [min, max]` sets the age groups (e.g. `[9, 12]` for U9–U12). `rounds: { count, work, rest }` (in seconds) turns on the rounds timer, `calls` adds coach-call buttons (an optional `color` makes the flash that colour), and `diagram` places players, balls, cones, gates, goals and arrows in metres on a pitch. Players can be `blue`, `orange` or `gold` (jokers). `npm test` checks that every activity has both languages and an age range, and that every template adds up to its planned length.

## Limits

- Without club mode, data lives in one browser on one device. Use the backup to move it.
- In club mode, if two people change the same item while one is offline, the last change to be sent wins.
- Activities you create yourself are stored in the language you typed them in.
