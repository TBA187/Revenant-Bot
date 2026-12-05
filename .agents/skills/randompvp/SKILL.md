---
name: randompvp
description: Architecture and invariants for the /randompvp Pokémon set lookup, catalog, autocomplete, Components V2 presentation, and application-owned emoji loading.
---

# Random PvP

`/randompvp` searches a local catalog of Pokémon competitive sets and returns private Components V2 cards. It has no database dependency. It shares Pokémon species and name-matching helpers with scouting.

## Module map

| Area | Code |
| --- | --- |
| Command | `commands/randompvp.js`: permissions, autocomplete, list resolution, ephemeral responses, and the Go to Top follow-up. |
| Catalog | `features/random-pvp/RandomPvpSets.js` and `randomPvpSets.json`: set data, form relationships, aliases, matching, and suggestion results. Preserve the dataset attribution. |
| Presentation | `RandomPvpPresentation.js`: Pokémon cards, type colors, item/Pokémon icons, Components V2 message splitting, and top-link placement. |
| Emoji lookup | `RandomPvpEmojis.js`: normalizes Pokémon/item names and refreshes the bot application's emoji collection in the background. |
| Shared helpers | `features/pvp-scouting/PokemonTeamParser.js`, `PokemonSpecies.js`, and `utils/goToTop.js`. |

## Invariants

- The command is available to the same configured guild members and staff as `/scout`; unauthorized requests are rejected privately.
- Input resolves one to six Pokémon. Preserve autocomplete deadlines, unknown-name feedback, ambiguous-name feedback, and the set/form matching rules.
- Each selected Pokémon and its forms retain the catalog order and set data. Keep the credited source attribution in the footer.
- Results remain ephemeral and use `allowedMentions: { parse: [] }`. Split responses before Discord's text/component limits; keep the Go to Top button linked to the first result message when needed.
- Emoji names are normalized through `emojiName()`. Missing custom emojis return `null` and the card remains readable; do not make command success depend on emoji fetch success.
- Emoji refresh is cached and rate-limited in-process. Keep the fetch in the background so autocomplete and command replies do not wait on it.
- Shadow type cards use the Revenant Silver accent, and the footer uses the Revenant application emoji.

## Change guidance

Keep the set catalog as JSON reference data and avoid unrelated changes to it. When name resolution changes, inspect its shared Pokémon parser callers. Syntax-check changed JavaScript and add focused tests when a suitable test harness is available.