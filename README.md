# Exile Toolbelt

A free overlay for **Path of Exile 1** on Windows. Check prices, build searches, keep notes and use your favourite PoE
sites without leaving the game.

## Download

1. Download **[Exile-Toolbelt-Setup.exe](https://github.com/Physii/exile-toolbelt/releases/latest/download/Exile-Toolbelt-Setup.exe)**,
   the latest version. Older versions and what changed are on the [Releases page](https://github.com/Physii/exile-toolbelt/releases).
2. Run it. It isn't code-signed, so Windows SmartScreen may warn you. Only continue if you trust where you got it.
3. Set PoE to **Windowed** or **Windowed Fullscreen**.
4. Press **Alt+Q** to open Toolbelt. It starts in the system tray, without opening a window.

Toolbelt checks GitHub for updates. Settings shows **Up to Date!**, or offers the new version. You can also have it
download updates and install them when Toolbelt closes. Your settings, notes and saved searches are kept.

## Help, updates and ideas

Join the **[Physii Palace Discord](https://discord.gg/AgBvKeVnZm)**. New versions are posted in `#📦・toolbelt-updates`,
and bugs, questions and ideas go in `#🐛・toolbelt-help`. You can also
[open an issue](https://github.com/Physii/exile-toolbelt/issues). Settings has buttons for both.

## What it does

- **Price check:** hover over an item and press Ctrl+D. Choose which mods matter, starting from the exact numbers on
  your item, then search live listings. No sign-in needed. Valdo maps are searched by the unique they reward.

  <img src="source/docs/price-check.png" alt="Price check on a rare chest: its mods with tiers and roll ranges, ticked, and live listings cheapest first" width="420">

- **Market:** poe.ninja prices, with 7-day trends, a heatmap and a watchlist.

  ![The Market tab: currency prices in divine and chaos, 7-day change, trend lines and volume](source/docs/market.png)

- **Search builder:** make stash and vendor searches for maps, gear, cluster jewels, Valdo maps, beasts, gems, currency
  and more, then save them in folders. Pick an item type to see only the mods that can roll on it. With your stash or a
  vendor open, **Paste in game** types a search straight into its search box.

  ![The search builder: a map search that avoids reflect and no-regen, with Paste in game and Add to quick bar](source/docs/search-builder.png)

- **Quick bar:** press Alt+R in game for a small bar of your searches, in groups. Click one to type it into your stash or
  vendor search. Drag the bar where you want it, and click Edit to change it.

  ![The quick bar: Maps, Vendors and Gear groups, with the Maps searches open](source/docs/quick-bar.png)

- **Notes:** keep notes in folders, saved as ordinary Markdown files.
- **Tools:** the trade site, wiki, Craft of Exile, PoEDB, poe.ninja and any sites you add. Each one keeps its place when
  you switch. An ad blocker covers every site except GGG's.

## Hotkeys

You can change these in Settings, along with how see-through Toolbelt is.

| Hotkey | What it does |
|---|---|
| Alt+Q | Show or hide Toolbelt |
| Ctrl+D while hovering over an item | Check its price |
| F6 while hovering over an item | Open its wiki page |
| Alt+R | Show or hide the quick bar |

- Ctrl+D, F6 and Alt+R only work in Path of Exile 1. They copy the item, which replaces what's on your clipboard.
- **Awakened PoE Trade also uses Ctrl+D**, so close it or change one of the hotkeys.
- If you run PoE as administrator, run Toolbelt as administrator too.

## Please read before using it

- **Live listings are at your own risk.** They use the web API behind GGG's trade site. GGG doesn't document it for apps,
  and its [rules](https://www.pathofexile.com/developer/docs) forbid reverse-engineering undocumented endpoints. GGG says
  breaking its rules can get accounts terminated, including users' accounts. Toolbelt only requests listings when you
  ask, follows GGG's request limits and never sends your login. The feature could also stop working at any time.
- **Prices are estimates.** Check live listings before selling anything valuable. Very cheap listings are often bait.
- **Test each search before you rely on it**, especially one that avoids dangerous map mods. Unidentified maps hide their
  mods. Searches are based on game data from PoE 3.30 and may need updating after a patch.
- Toolbelt never reads or changes the game's memory or files.

## Your files

Settings, notes and saved searches are in `%APPDATA%\Exile Toolbelt` on your PC. **Show files** in the Notes and Regex
tabs opens their folders, so you can back them up.

## Credits

- Average prices come from [poe.ninja](https://poe.ninja).
- Trade stat data is adapted from [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade) (MIT licence).
- Search builder data comes from [RePoE](https://github.com/repoe-fork/repoe) (MIT code) and Awakened PoE Trade. The
  game text and data belong to Grinding Gear Games.
- Ads are blocked with [Ghostery's ad blocker](https://github.com/ghostery/adblocker) (MPL-2.0).
- The [Alegreya](https://github.com/huertatipografica/Alegreya) and
  [Alegreya Sans](https://github.com/huertatipografica/Alegreya-Sans) fonts are by Huerta Tipográfica (SIL Open Font
  License).

## Licence and code

Toolbelt's own code is under the [MIT licence](LICENSE). You can use, change and share it if you keep the copyright and
licence notice. **This doesn't cover Path of Exile's game text and data, which belong to Grinding Gear Games, or the
other projects and fonts listed in the credits.** Those keep their own licences and terms.

The code, and how to build it, is in [`source`](source). Found a problem? Please
[open an issue](https://github.com/Physii/exile-toolbelt/issues).

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
