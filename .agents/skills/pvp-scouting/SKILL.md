---
name: pvp-scouting
description: Revenant Silver PvP scouting architecture and invariants: one Silver intake channel, MySQL archiving and OCR, report grouping, staff review, and read-only Gold/Cross Server search.
---

# PvP scouting

Revenant ingests PvP scouting messages from one configured Silver channel. It archives eligible messages in MySQL, extracts information from screenshots with OCR, parses opponent names and teams, groups linked reports, and routes uncertain results to staff review. `/scout` defaults to Silver; Gold and Cross Server are read-only lookup options backed by the shared scouting database. Scouting is unavailable until MySQL is configured.

## Module map

| Area | Code |
| --- | --- |
| Server routing | `ScoutServerRegistry.js`: `contexts()` returns configured intake contexts (Silver only); `searchContexts()` also includes two read-only publication contexts for Gold and Silver. `get()`, `forChannel()`, `warmAutocomplete()`, `start()`, and `stop()` own routing and lifecycle. |
| Live events and ingestion | `events/pvpScouting.js` routes message create, update, and delete events to `PvpScoutIngestor.js`, which handles archive refresh, catch-up, grouping, and review alerts. |
| OCR and images | `PvpScoutOcr.js` and the shared worker queue in `utils/runtimeMemoryOcr.js`; `ScoutImageUrls.js` refreshes signed Discord attachment URLs: from the source message (in the channel its source link names) for this guild's reports, and through Discord's `/attachments/refresh-urls` re-signing for the other guild's reports. Renewed URLs are cached in memory, not saved. A 404 on a validly signed URL marks the file as deleted (`SCREENSHOT_DELETED`), which `/scout` explains instead of asking members to retry. |
| Parsing | `PvpScoutParser.js`, `PokemonTeamParser.js`, `PokemonSpecies.js`, and `PokemonVocabulary.js` parse opponent details and teams. `PokemonTeamParser.js` also supplies name matching helpers to `/randompvp`. |
| Storage | `PvpScoutStore.js` stores source messages, groups, checkpoints, corrections, reviews, and autocomplete data. `ScoutDatabase.js` verifies the shared tables with SELECT, provides read-only lookup access, and builds channel-scoped upserts. `ScoutRosterStore.js` manages guild profiles and the friendly list. |
| Review and staff tools | `ScoutReviewLearning.js`, `ScoutCorrectionWindow.js`, `ScoutDeletionReview.js`, `ScoutReportManager.js`, and `ScoutSourceManager.js` implement review, corrections, report editing, deletion handling, and source links. Staff server resolution defaults to Silver. |
| Commands and presentation | `commands/scout.js`, `commands/scout-review.js`, `commands/scout-settings.js`, `commands/scout-stats.js`, `ScoutArchiveView.js`, and `ScoutPresentation.js`. Cross Server results keep each report's source server. |

## Behavior to preserve

- A message from the configured Silver channel is written with `server = 'silver'`. Do not add a Gold monitor or Gold submission path to Revenant.
- The published search stores have no ingestors. Their queries filter published rows by game server and label each report using its Discord channel or guild.
- `/scout` opens Silver by default and offers Gold, Silver, and Cross Server in its result selector. Omit Gold counts and Gold detail labels when no Gold records match.
- `/scout` hides reports about this guild's current Guild Members: `ScoutRosterStore.currentMemberIgns()` reads `guild_members` rows with status `current` and matches their names with the same aliases as the member warning. Each bot hides only its own guild's members, so a Crow Control member stays visible here unless they are also a Revenant member. `loadResults` applies it to IGN lookups, Pokémon searches and counts, and autocomplete uses the cached list (`cachedCurrentMemberIgns`). `/scout-stats` totals and staff tools still include these reports (`test/scoutHiddenMembers.test.js`).
- `/scout-stats` reads the published search contexts, so its totals cover both guilds. Each report's guild comes from the store's `reportOrigin`. It has Total, Crow Control and Revenant pages, plus a Contributors page with a guild filter (`scout-stats:page:<owner>:<token>:<kind>:<scope>:<page>:<slot>` buttons, `scout-stats:filter:` select). Combined lists tag contributors CC or RVNT. Revenant comes first in combined titles. The Crow Control emoji is a copy of the Crow Control guild's `crow_control` emoji, saved as one of this bot's application emojis because Revenant is not in that guild. The Gold and Silver emojis in `ScoutServerSettings.js` are application emoji copies in the same way.
- Staff review, staff report edits, source management, and new report submissions operate on Silver. The configured bot owner may use member and staff scouting controls without a role. There is no per-member server preference prompt or server-selection settings command.
- Delayed staff-review screenshot refreshes stay bound to the displayed archive filter and must not update a reply after its controls switch to another archive.
- Keep source message IDs, reply links, report dates, report grouping, and review history intact. Distinct battles remain distinct unless the existing explicit reply/link rules join them.
- Preserve staff overrides, correction windows, edit review decisions, and learned review evidence when reparsing or refreshing reports. Do not treat uncertain OCR output as confirmed member or staff input.
- Scouting reads and writes only through the shared `SCOUT_DB_*` pool. The shared tables hold reports from both guilds. Revenant scopes updates to its configured Silver channel and roster operations to its guild. Keep this pool exclusive to scouting.
- Preserve database retry and shutdown behavior, the shared OCR worker queue, image download limits, and refreshed attachment handling. Native image processing loads in the OCR helper. Revenant uses a 128 MiB memory budget for recycling and a 20-second OCR idle timeout. Check `scripts/trim-ocr-assets.js` when changing Tesseract versions.
- Crow Control owns the scouting schema. Keep readers and writers compatible with the existing tables. Do not delete or reset live database or ignored runtime recovery data as routine cleanup.
- Scouting times are UTC, like the Discord timestamps stored beside them. The MySQL session clock follows the database server's local time zone, so scouting SQL uses `UTC_TIMESTAMP(3)`, never `CURRENT_TIMESTAMP` or `NOW()`, and every insert sets the `datetime` columns that would otherwise take their `current_timestamp(3)` default. `test/scoutUtcClock.test.js` checks both.

## Change guidance

Start from the affected command, event, store, or parser and inspect its callers. Changes to shared Pokémon parsing can affect both scouting and `/randompvp`. Syntax-check changed JavaScript; use representative fixtures and focused tests when the checkout has a suitable test harness. Do not claim database or Discord behavior was verified without a live check.