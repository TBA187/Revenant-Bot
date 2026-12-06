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
| OCR and images | `PvpScoutOcr.js` and the shared worker queue in `utils/runtimeMemoryOcr.js`; `ScoutImageUrls.js` refreshes signed Discord attachment URLs. |
| Parsing | `PvpScoutParser.js`, `PokemonTeamParser.js`, `PokemonSpecies.js`, and `PokemonVocabulary.js` parse opponent details and teams. `PokemonTeamParser.js` also supplies name matching helpers to `/randompvp`. |
| Storage | `PvpScoutStore.js` stores source messages, groups, checkpoints, corrections, reviews, and autocomplete data. `ScoutDatabase.js` verifies the shared tables with SELECT, provides read-only lookup access, and builds channel-scoped upserts. `ScoutRosterStore.js` manages guild profiles and the friendly list. |
| Review and staff tools | `ScoutReviewLearning.js`, `ScoutCorrectionWindow.js`, `ScoutDeletionReview.js`, `ScoutReportManager.js`, and `ScoutSourceManager.js` implement review, corrections, report editing, deletion handling, and source links. Staff server resolution defaults to Silver. |
| Commands and presentation | `commands/scout.js`, `commands/scout-review.js`, `commands/scout-settings.js`, `commands/scout-stats.js`, `ScoutArchiveView.js`, and `ScoutPresentation.js`. Cross Server results keep each report's source server. |

## Behavior to preserve

- A message from the configured Silver channel is written with `server = 'silver'`. Do not add a Gold monitor or Gold submission path to Revenant.
- The published search stores have no ingestors. Their queries filter published rows by game server and label each report using its Discord channel or guild.
- `/scout` opens Silver by default and offers Gold, Silver, and Cross Server in its result selector. Omit Gold counts and Gold detail labels when no Gold records match.
- Staff review, staff report edits, source management, and new report submissions operate on Silver. The configured bot owner may use member and staff scouting controls without a role. There is no per-member server preference prompt or server-selection settings command.
- Delayed staff-review screenshot refreshes stay bound to the displayed archive filter and must not update a reply after its controls switch to another archive.
- Keep source message IDs, reply links, report dates, report grouping, and review history intact. Distinct battles remain distinct unless the existing explicit reply/link rules join them.
- Preserve staff overrides, correction windows, edit review decisions, and learned review evidence when reparsing or refreshing reports. Do not treat uncertain OCR output as confirmed member or staff input.
- Scouting reads and writes only through the shared `SCOUT_DB_*` pool. The shared tables hold reports from both guilds. Revenant scopes updates to its configured Silver channel and roster operations to its guild. Keep this pool exclusive to scouting.
- Preserve database retry and shutdown behavior, the shared OCR worker queue, image download limits, and refreshed attachment handling. Native image processing loads in the OCR helper. Revenant uses a 128 MiB memory budget for recycling and a 20-second OCR idle timeout. Check `scripts/trim-ocr-assets.js` when changing Tesseract versions.
- Crow Control owns the scouting schema. Keep readers and writers compatible with the existing tables. Do not delete or reset live database or ignored runtime recovery data as routine cleanup.

## Change guidance

Start from the affected command, event, store, or parser and inspect its callers. Changes to shared Pokémon parsing can affect both scouting and `/randompvp`. Syntax-check changed JavaScript; use representative fixtures and focused tests when the checkout has a suitable test harness. Do not claim database or Discord behavior was verified without a live check.