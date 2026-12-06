---
name: discord-command
description: Add or change Revenant slash commands, controls, and Discord event modules. Covers app/moduleLoader.js discovery, the command class contract, interaction routing, guild command registration, and command-specific checks.
---

# Discord commands and events

`AGENTS.md` contains the project rules. This skill maps new commands and event handlers to Revenant's loader and router. The code is the source of truth: `app/moduleLoader.js`, `app/interactionRouter.js`, `app/createBotApplication.js`, and `app/BotApplication.js`.

## Command files

- `app/moduleLoader.js` discovers `.js` files directly in `commands/` and one directory below it, then constructs each export with `new Command(commandConfig)`. Keep helpers in `features/` or `utils/` so the loader does not try to instantiate them.
- Event modules in `events/` export either `register(client, config)` or `name`, `execute(...args, config)`, and optional `once`.
- Start with `/scout` or `/randompvp` for guild-member commands, `/welcome` for staff access patterns, and the message or dungeon feature skill for those larger flows.

## Command contract

```js
class Example {
    constructor(config) {
        this.name = 'example';
        this.data = new SlashCommandBuilder().setName('example').setDescription('...');
    }

    async execute(interaction) {}
}

module.exports = Example;
```

- `config` is built in `app/createBotApplication.js`. Reuse injected stores, IDs, `db`, `onCooldown`, and `shutdownSignal`; do not open database connections inside commands.
- `data` can be a single builder or an array of builders. Every definition is registered and mapped to its command.
- Use `canUseGuildSettings` for the established Revenant member/staff access rule where appropriate. Role-gated commands also accept `isBotOwner` from `utils/botOwner.js`. Repeat authorization checks in button, select, and modal handlers and keep private controls bound to their session owner.

## Components and interactions

- The router dispatches buttons, selects, modals, and autocomplete to command handlers. A handler returns `false` without acknowledging an interaction it does not own, and returns `true` after handling its own interaction.
- Give each component family a unique, stable prefix and keep custom IDs within Discord's limit. Validate owner IDs and current guild/role permissions on every callback.
- Acknowledge slow work with the existing defer and loading helpers. Keep autocomplete within Discord's deadline and use cached results when database work is slow.
- Add explicit routes to `app/interactionRouter.js` only when a control needs routing outside the command fallback loop.

## Registration and lifecycle

`BotApplication.bootstrap()` loads commands, registers events, and replaces the guild's command set when `config.json` has a `guildId`. A new or removed command takes effect after the bot starts and registration succeeds. Do not import `index.js` as a smoke test because it starts the bot.

For new events or long-running work, preserve shutdown behavior and ensure timers or listeners have a cleanup path. See the `wire-bot-feature` skill when a command needs a monitor, store, setting, or schema.

## Checks

Syntax-check changed JavaScript with `node --check`. Add focused `node:test` coverage when the change adds logic or fixes a regression and a suitable test harness is available. Report when command registration or Discord appearance was not checked against a test guild.