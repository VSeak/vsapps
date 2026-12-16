# The Bunny Warren Setup

The Bunny Warren uses the **same Supabase project as the other apps**, and the login you already have. About 2 minutes, once.

## 1. Create its tables

**SQL Editor → New query**, paste all of `bunnies/supabase/schema.sql`. Near the bottom (step 5), change `you@example.com` to the email you sign in to FIRE with. Then **Run**. You should see "Success. No rows returned".

That email is the only one that can use The Bunny Warren. Anyone else who signs in sees "No Access".

Run it after the other apps' schemas: it replaces `login_in_other_app()` with one that knows every app, so it has to be the last.

## 2. Put it online

Push to `main`. GitHub Pages publishes it at `https://vseak.github.io/vsapps/bunnies/`. Its home page card shows once you've signed in there on that device, or tap Welcome 5 times.

## 3. Try it

Sign in, tap **Add Bunny** for each bunny, then add their medicines, weights, and vet visits. **Log** searches and filters all of it.

## Later changes

If your The Bunny Warren tables were made before these, run each once (SQL Editor → New query → paste → Run):

- `bunnies/supabase/migrations/2026-12-16-something-off.sql`: the Something Off notes, and the bunnies' order on Home.
