---
name: pvp-scouting
description: Revenant Silver PvP scouting architecture and invariants: one Silver intake channel, MySQL archiving and OCR, report grouping, staff review, and read-only Gold/Cross Server search.
---

# PvP scouting

Revenant ingests PvP scouting messages from one configured Silver channel. It archives eligible messages in MySQL, extracts information from screenshots with OCR, parses opponent names and teams, groups linked reports, and routes uncertain results to staff review. `/scout` defaults to Silver; Gold and Cross Server are read-only lookup options backed by the shared scouting database. Scouting is unavailable until MySQL is configured.

## Module map

| Area | Code |
| --- | --- |
| Server routing | `ScoutServerRegistry.js`: `contexts()` returns configured intake contexts (Silver only); `searchContexts()` also includes the read-only Gold database context. `get()`, `forChannel()`, `warmAutocomplete()`, `start()`, and `stop()` own routing and lifecycle. |
| Live events and ingestion | `events/pvpScouting.js` routes message create, update, and delete events to `PvpScoutIngestor.js`, which handles archive refresh, catch-up, grouping, and review alerts. |
| OCR and images | `PvpScoutOcr.js` and the shared worker queue in `utils/runtimeMemoryOcr.js`; `ScoutImageUrls.js` refreshes signed Discord attachment URLs. |
| Parsing | `PvpScoutParser.js`, `PokemonTeamParser.js`, `PokemonSpecies.js`, and `PokemonVocabulary.js` parse opponent details and teams. `PokemonTeamParser.js` also supplies name matching helpers to `/randompvp`. |
| Storage | `PvpScoutStore.js` stores source messages, groups, checkpoints, corrections, reviews, and autocomplete data. `ScoutSchema.js` reads `sql/create_pvp_scout_tables.sql`. `ScoutRosterStore.js` manages guild profiles and the friendly list. |
| Review and staff tools | `ScoutReviewLearning.js`, `ScoutCorrectionWindow.js`, `ScoutDeletionReview.js`, `ScoutReportManager.js`, and `ScoutSourceManager.js` implement review, corrections, report editing, deletion handling, and source links. Staff server resolution defaults to Silver. |
| Commands and presentation | `commands/scout.js`, `commands/scout-review.js`, `commands/scout-settings.js`, `commands/scout-stats.js`, `ScoutArchiveView.js`, and `ScoutPresentation.js`. Cross Server results keep each report's source server. |

## Behavior to preserve

- A message from the configured Silver channel is written with `server = 'silver'`. Do not add a Gold monitor or Gold submission path to Revenant.
- The Gold search store has no channel or ingestor. Its `searchAllServer` queries use the `server` column so existing Gold reports in the shared database remain searchable without changing their source identity.
- `/scout` opens Silver by default and offers Gold, Silver, and Cross Server in its result selector. Omit Gold counts and Gold detail labels when no Gold records match.
- Staff review, staff report edits, source management, and new report submissions operate on Silver. There is no per-member server preference prompt or server-selection settings command.
- Delayed staff-review screenshot refreshes stay bound to the displayed archive filter and must not update a reply after its controls switch to another archive.
- Keep source message IDs, reply links, report dates, report grouping, and review history intact. Distinct battles remain distinct unless the existing explicit reply/link rules join them.
- Preserve staff overrides, correction windows, edit review decisions, and learned review evidence when reparsing or refreshing reports. Do not treat uncertain OCR output as confirmed member or staff input.
- Scouting reads and writes only through the shared `SCOUT_DB_*` pool. No separate Revenant database is configured; keep this pool exclusive to scouting.
- Preserve database retry and shutdown behavior, the shared OCR worker queue, image download limits, and refreshed attachment handling.
- SQL definitions and readers/writers must remain compatible. Do not delete or reset live database or ignored runtime recovery data as routine cleanup.

## Change guidance

Start from the affected command, event, store, or parser and inspect its callers. Changes to shared Pokémon parsing can affect both scouting and `/randompvp`. Syntax-check changed JavaScript; use representative fixtures and focused tests when the checkout has a suitable test harness. Do not claim database or Discord behavior was verified without a live check.