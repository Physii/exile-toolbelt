# Exile Toolbelt: source code

How to build, change and test the app. For what it does and how to install it, see the [main README](../README.md).
Run every command below in this folder.

## Run and build

- **Run it:** `npm install`, then `npm start`. Quit the installed app first, because only one copy runs at a time.
- **Release a new version:**
  1. Raise `version` in `package.json`.
  2. Run `npm run dist`. It makes `release/Exile-Toolbelt-Setup.exe` and `release/latest.yml`, which tells installed
     copies about the update. The installer is kept small with strong compression, English language files only and no
     debugging files.
  3. Test it: `npm run background:exe`, `npm run smoke:exe` and `npm run hotkeys:exe`, then install it yourself.
  4. Commit and push, then run `npm run release -- "What changed"`. It puts both files on GitHub Releases. It refuses if
     anything isn't committed or pushed, or the version is already there. **Everyone's Toolbelt finds it within six
     hours**, so only release a version you've tried.
- **Updates** (`src/main/updates.ts`) use electron-updater with GitHub Releases. It checks 15 seconds after starting,
  then every 6 hours, and rejects a download that doesn't match the fingerprint in `latest.yml`. The installer isn't
  code-signed, so there's no publisher check: anyone who can publish releases on the GitHub account can update
  everyone's Toolbelt. Updates never open a window over the game. In "ask" mode Toolbelt shows a notification and a
  dot on the Settings tab. In "auto" mode it downloads, then installs when Toolbelt closes.
- Installers aren't committed to Git, so the project doesn't grow with each version.

## Rules this app follows

- **GGG** (https://www.pathofexile.com/developer/docs): never touches the game's process, memory or files. Each press
  of an item hotkey sends one Ctrl+Alt+C (one action) and reads the clipboard at most once. Holding the key doesn't
  repeat it. No price popups on hover: copying or reading the screen without a key press is not allowed.
  **Paste in game** (Regex tab) is the only other input: one click on it puts the search on the clipboard, focuses the
  game and presses Ctrl+F, Ctrl+V, Enter, as Awakened PoE Trade's stash search does. That only types in the game's
  search box, which stays on the PC, then puts the old clipboard back. It never runs on its own or from a hotkey.
- **Live listings** (`src/main/trade-api.ts`) use the web API behind GGG's trade site, as Awakened PoE Trade does.
  **GGG doesn't document this API for apps.** Its rules forbid reverse-engineering
  undocumented endpoints, and say breaking its rules can get accounts terminated, including users' accounts. The price
  panel and Settings tell users it's at their own risk. Keep those notes, and keep to these limits:
  - Only request listings when the user presses Search or More. Never use a timer, and never search on hover.
  - Follow the limits GGG sends and leave one request spare. Wait as long as it says.
  - Keep the session separate and signed out, so no login is sent. Keep Toolbelt's real name in the user agent.
  - If GGG or Cloudflare refuses a request, stop and say so. Never work around sign-in, limits or security checks.
- **GGG's site has its own saved logins** (`src/main/web-view.ts`). The ad blocker runs a script in every page it
  covers, so it must never be used there. Other tools send pathofexile.com links to GGG's session.
- **poe.ninja** (https://poe.ninja/docs/api), in `src/shared/ninja.ts`: only the documented economy lists, downloaded
  directly. **poe.ninja says desktop apps should use their own backend** and that it blocks apps that overuse these
  lists. Toolbelt goes direct, so keep the limits: use its expiry times (never under 5 minutes), only re-download
  lists that changed, download one at a time, load at most 8 item lists per price check, and stop for at least 5 minutes
  if it refuses a request. It also asks for a contact: `CONTACT` in `src/shared/config.ts` is Toolbelt's GitHub
  page. **If you share your own version, change it to your own public contact.** It says not to use its API to directly replicate its site. Its builds API is off-limits, so
  builds open on its site.
- Uses no code or art from other overlay apps. `static/trade-data.json` (stat ids, base types and gem variants) is
  adapted from [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade) under its MIT licence, which ships
  with the app. `static/regex-data.json` uses [RePoE](https://github.com/repoe-fork/repoe) (MIT code) and the same
  Awakened data. RePoE's licence says its game data belongs to Grinding Gear Games and must follow GGG's terms. Only
  include the names, wording and rolls that the search builder needs. After a new league, run `npm run update-data -- master`, then `npm test`.

## Code

- `src/shared/mods.ts` reads an item's mods and finds their trade stats. `src/shared/search.ts` turns them into
  filters and a trade link.
- Filters use the exact numbers on the item. Every mod starts ticked, except map mods and unique mods that are the
  same on every copy. Anything worked out (totals and DPS) starts hidden, unticked and labelled. Don't add margins.
- `src/shared/listings.ts` turns GGG's answers into rows, and `src/shared/rate-limit.ts` follows its limits.
- `npm run trade-live` runs the real listings code against GGG (about 6 requests, signed out, no windows). Don't run
  it repeatedly.
- `src/shared/`: item parser, price matching, links and regex. No Electron, covered by `npm test`.
- `src/main/game.ts`: the only code that deals with the PoE window (checks its title and position, sends the copy).
- `src/main/tools.ts`: the Tools tab. Each tool keeps its own page until Toolbelt quits. Links to other sites, and
  lookups, open as separate pages (up to 8 linked pages). The list of tools is in `src/shared/tools.ts`.
- `src/main/library.ts` reads and changes notes and saved searches. It checks every part of a path, so nothing outside
  their folders can be reached. It never replaces a file when moving or renaming, and deletes to the Recycle Bin. If
  another app changed a file, it keeps both versions. `src/renderer/library.ts` is the folder list that the Notes and
  Regex tabs share. It saves before every other change, one at a time, so no work is lost.
- **Search builder:** `src/shared/regex.ts` has the list of builders (`TARGETS`), their filters and the code that
  writes a search. `src/shared/regex-match.ts` finds text that's on the wanted options and nothing else. The data in
  `static/regex-data.json` comes from `npm run update-regex-data`. **After each patch that changes modifiers**, run
  `npm run update-data -- master`, then that, then `npm test`. The tests check that every option finds itself and
  nothing else on the same kind of item, in normal and advanced descriptions. They can't check PoE itself.
- `src/main/ad-blocker.ts`: Ghostery's ad blocker (MPL-2.0). It downloads its lists from GitHub when you open the
  first tool, and again when they're over 3 days old.
- `src/main/`: windows, hotkeys, price cache, settings.
- `src/renderer/`: the interface. Item data is always inserted as text, never as HTML.
- **Design:** made to blend in with the game. The colours and rules are at the top of `src/renderer/app.css`. Use
  shading instead of lines, and keep verdigris for what's chosen and the main action. The glowing line is the only
  decoration. It's under the open tab, and under an item's name in its rarity colour. Both windows start solid,
  and people can make them see-through in Settings, so check text over bright scenes too. Don't copy PoE's own interface. Icons are
  drawn in `src/renderer/dom.ts`. The Alegreya fonts (SIL Open Font License) are copied in by `build.mjs` with their
  licences. `static/make-icon.py` draws the app icon.
- `npm run typecheck` checks types. `npm run smoke` opens the real app, uses each tab, prices a few items as Ctrl+D would
  (through `checkText`, which only the tests and `readme-shots` use since the Price check tab went) and saves screenshots to
  `tests/shots/`. Run both after changes: esbuild doesn't check types, and Electron 45's clipboard calls are async.
- `npm run panel` (the price panel's page) and `npm run background` (the real app, with no hotkeys) show no windows. Nor does
  `npm run shots`, which saves pictures of every tab, the price panel and the quick bar. They're the only app tests that are safe to run while playing.
- `npm run hotkeys` presses the real hotkeys over a stand-in PoE window. It uses the keyboard and mouse for about
  30 seconds and restores your clipboard (text, images or files) afterwards. Close PoE, Toolbelt and Awakened first.
- `npm run readme-shots` retakes the pictures in `docs/` for the main README, from the real app with live prices and one
  live trade search. It turns every hotkey off and presses no keys, but its windows show for a few seconds.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
