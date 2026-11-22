---
name: supabase-setup
description: Check or guide the setup of the Royal Club club database on Supabase — whether schema.sql is installed, whether email confirmation is off, whether the app can sign in, the first admin, the keep-alive job, and connection problems. Use when the user asks if club mode is ready, can't sign in, gives Supabase keys, or asks how to set up or move the database.
---

# Club database (Supabase)

Project: `https://avyjgyztpxrvkpwrvbql.supabase.co`. `js/config.js` holds the URL and the **publishable (anon) key**. That key is public by design and safe in the repo. It can read only what row-level security allows and cannot change the schema or auth settings. If a user offers a `service_role` / secret key, don't put it in the repo or the app; explain why.

## Check the status (read-only, takes seconds)

```bash
URL="$(grep -oP "SUPABASE_URL = '\K[^']+" js/config.js)"
KEY="$(tr -d '\n' < js/config.js | grep -oP "SUPABASE_ANON_KEY =\s*'\K[^']+")"
# 1. schema installed? 200 with "1" = yes; 404 PGRST202 = schema.sql not run yet
curl -sS -X POST "$URL/rest/v1/rpc/ping" -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{}'
# 2. auth settings: "disable_signup": true is recommended (accounts come from create_account); Confirm email does not matter
#    (only while create_account is missing do sign-ups need "disable_signup": false and "mailer_autoconfirm": true)
curl -sS "$URL/auth/v1/settings" -H "apikey: $KEY"
# 2b. account functions installed? 401/42501 "permission denied" = yes (anon may not call it); 404 PGRST202 = re-run schema.sql
curl -sS -X POST "$URL/rest/v1/rpc/create_account" -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{"p_login":"x@y.zz","p_password":"xxxxxxxx","p_name":"","p_role":"viewer"}'
# 3. logged-out visitors see nothing: expect 401/permission denied once the schema is in (404 PGRST205 = no tables yet)
curl -sS "$URL/rest/v1/plans?select=id&limit=1" -H "apikey: $KEY" -H "Authorization: Bearer $KEY"
```

Then `npm start` and `npm run e2e:real` (real login screen, wrong password refused). With a real test account: `E2E_LOGIN=… E2E_PASSWORD=… npm run e2e:real`. Never ask the user to paste a password into the chat; ask them to run it themselves, or to create a throwaway test account and delete it afterwards.

**Network in Claude cloud sessions:** a `CONNECT tunnel failed, response 403` means the environment's network policy blocks the host. The personal environment `royal-club` allows `avyjgyztpxrvkpwrvbql.supabase.co`. `cdn.jsdelivr.net` (where the browser loads supabase-js) may be blocked; `e2e:real` can use a local `@supabase/supabase-js@2.45.4` from npm instead.

## Setup steps the user does in the Supabase dashboard

1. **SQL Editor → New query →** paste all of `supabase/schema.sql` → **Run**. It's safe to re-run after every schema change.
2. **Make the first admin** (new query, their email):
   `insert into public.invites (email, role, name) values ('their@email', 'admin', 'Name');`
3. **Authentication → Users → Add user → Create new user**, with the same email, a password and **Auto Confirm User** ticked. The signup trigger makes them admin from the invite.
4. **Authentication → Sign In / Providers → Email:** turn **Allow new users to sign up** OFF (recommended). Accounts are made by `create_account()` in the database, ready to use, so **Confirm email** doesn't matter. Only an old `schema.sql` (no `create_account`) needs sign-ups ON and Confirm email OFF.
5. **Deploy:** `CLUB_MODE = true` in `js/config.js` (on since the user asked for login and database), then merge into `main` with GitHub Pages on (Source: GitHub Actions). The URL and key come from `js/config.js`; the GitHub variables `SUPABASE_URL` / `SUPABASE_ANON_KEY` override them if set.
6. **Move existing data:** sign in as admin on the old phone → *Settings → Upload this device's data to the club*, or restore a backup file.

Only the user can do steps 1–4, unless they give a Supabase **personal access token** for the Management API (`api.supabase.com`). That's a powerful secret: ask for it only through the session's credential form, never in chat, and only if they prefer that to doing it themselves.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| ping 404 `PGRST202`, tables 404 `PGRST205` | `schema.sql` not run (or run in a different project) |
| Created account can't sign in, "Email not confirmed" | Made by sign-up while Confirm email was on. Admin: **New password** on that account (set_password also confirms it) |
| Creating an account says the database needs its latest update | `create_account` missing: re-run `schema.sql` |
| Forgot password | Admin: Settings → Manage accounts → **New password** |
| Admin signs in but sees "Waiting for approval" | Their profile has no role: the invite was missing or had another email. Fix in SQL: `update public.profiles set role = 'admin' where email = '…';` |
| "User already registered" when creating an account | They have a login already; the app gives the existing profile the new role |
| Sign-ups fail after many accounts in a row | Supabase auth rate limits; wait a few minutes |
| App works but nothing syncs, badge red | A table or policy is missing: re-run `schema.sql`, then check the browser console |
| Project paused | Free projects pause after 7 days unused. `.github/workflows/keepalive.yml` pings every 3 days; restore the project in the dashboard if it already paused |
