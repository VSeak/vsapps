# The Bunny Warren

Called Bunny Health until 2026-12-16 (the user renamed it). The folder (`bunnies/`), tables (`bun_*`), and `localStorage` keys kept their names, so no data moved.

The owner's health log for their two older bunnies: medicines with the dose the vet wants now plus every earlier dose, weigh-ins, vet visits, and Something Off notes, all searchable and filterable in one Log. One user: only the owner's login gets in (`bun_owner`).

## How it's built

- Same shape as Kiddo Draw: `index.html` (header and shell), `styles.css`, plain JS in `js/` loaded as classic `<script>` tags that share one global scope; `boot()` runs last. No build step. supabase-js pinned from jsDelivr.
  - `core.js`, `app.js`: copied from Kiddo Draw (helpers, `ask`, `busy`, field errors, `markRequired`, `logError`, install banner, sign-in pages, `route`). `route` reads `#/`, `#/bunny/<id>`, and `#/log?…`.
  - `data.js`: `loadAll` (every table at once, joined: each bunny gets `weights`, `meds`, `visits`, `notices` newest first; bunnies sorted by `position`; each med gets `doses` newest first and `dose`, the current one), weight units, `age`, and every add/edit dialog (`bunnyDialog`, `weightDialog`, `visitDialog`, `newMedDialog`, `editMedDialog`, `doseDialog`, `noticeDialog`, `betterDialog`). Each returns true when the page should redraw.
  - `home.js`: Home (`#/`): a card per living bunny (open Something Off notes as an amber Watching box, latest weight and its change, medicines now with their dose, last vet visit), + Weight / + Medicine / + Vet Visit / + Something Off, Add Bunny, Reorder (the cards show Up/Down and save every `position` on each move; Done, or leaving Home, ends it; the user asked), and Remembered (bunnies with `gone_on`). Bunny page (`#/bunny/<id>`): Something Off (open ones with Better and Edit; Better fold), Medicines (Change Dose adds a dose; Dose History fold; Stopped fold), Weight (lb/kg/g chips, an SVG line chart, Every Weigh-In fold), Vet Visits. `wireCommon` handles the add buttons, unit chips, and every `data-edit="kind:id"` button on all pages.
  - `log.js`: Log (`#/log`): weigh-ins, medicine starts, dose changes, stops, visits, and Something Off notes (plus a "Better:" entry on the day one got better) in one list, newest first, grouped by month. Filters: search words (all must match, across bunny, medicine, dose, vet, reason, and notes), bunny, type, from/to dates. They live in the address (`replaceState`, so no history steps), so bunny pages link to `#/log?b=<id>&t=med`. Tapping an entry opens its edit dialog. Download CSV saves what's shown.
- Something Off (the user asked, instead of daily check-ins): a note when a bunny seems off from their normal ("walking a bit rougher"), an optional area chip (tap the lit one again to clear it), and notes. It stays open (Watching) until marked Better. `AREAS` in `data.js` must match the table's check.
- Add Weight shows a field per living bunny (they're weighed together; blank skips one). Add Vet Visit ticks who went and saves one row each.
- **Same Supabase project as the other apps** (same URL and key). Tables are all `bun_*`; `supabase/schema.sql` creates them. Every table's rule is `bun_is_owner()`: the signed-in email is in `bun_owner` (one row, set in the SQL Editor; the same email as `fire_owner`). Any other login sees "No Access". No sign-up or invite.
- **Names live only in Supabase**, never in the code, like Kiddo Draw: the repo is public. The home card says "Rabbit Care", not their names.
- `login_in_other_app()` is replaced here to answer for `fire_owner`, `xmas_owner`, `pt_owner`, and `bun_owner`. This schema is now the one to run last.
- Errors go to the shared `app_errors` with `app = 'bunnies'` (the schema widens its check).
- The root home page hides its card unless `localStorage` `vsapps.bunOwner` is set (`loadMe` sets or clears it, Sign Out clears it). Tapping Welcome 5 times shows it. Looks only; the tables are what keep it private.

## Data

- `bun_bunnies(id, name, born, notes, gone_on, position)`: `position` is their order on Home (lowest first, ties by name; `2026-12-16-something-off.sql`). `gone_on` = passed; they keep their history and move to Remembered. Names unique ignoring case. Deleting a bunny deletes all their rows (`on delete cascade`; the dialog says so and suggests Passed On).
- `bun_weights(bunny_id, on_date, grams, note)`: grams 100–15000. The page shows lb, kg, or g (`localStorage` `bunnies.unit`, default lb).
- `bun_meds(bunny_id, name, reason, started_on, stopped_on, notes)`: on it while `stopped_on` is null.
- `bun_doses(med_id, from_date, amount, how_often, note)`: a dose change adds a row; the newest `from_date` is the current dose. Amount and how often are free text, as the vet wrote them. A medicine is saved with its first dose (the page deletes the medicine if the dose fails); its last dose can't be deleted from the page.
- `bun_visits(bunny_id, on_date, vet, reason, notes)`.
- `bun_notices(bunny_id, on_date, what, area, notes, better_on)`: Something Off. `area` is '' or one of moving, eating, poops, eyes, teeth, skin, behavior, or other. Open while `better_on` is null (`2026-12-16-something-off.sql`).

## Conventions

- Look: "Cream & Caramel" (the user picked it, 2026-12-16): oatmeal page, charcoal ink (the black of the bunnies' spots), toasted caramel accent (buttons, card tops, chart), dusty rose for Something Off. `--deep` is the strong second color (charcoal in light, cream in dark: chips, weight edge). Fraunces headings, Nunito Sans body. Log entries have a colored left edge by type: charcoal weight, caramel medicine, blue visit, rose Something Off. Tokens on `:root` with dark mode. Logo: the bunnies themselves, drawn from the user's description: white face, black ears, black "mascara" rings around both eyes, pink inner ears and nose (classes `fur`, `spot`, `ear-in`, `nose`; `icon.svg` on a caramel tile, inline in the header, on Home's cards, and on the root home card). The PNG icons were drawn from it with headless Edge.
- Works at ~400px wide. Title case for buttons, headings, and labels; sentence case for hints and messages.
