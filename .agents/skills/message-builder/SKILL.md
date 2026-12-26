---
name: message-builder
description: Architecture, permissions, media handling, draft sessions, message publication, and tests for Revenant's staff embed builder.
---

# Revenant message builder

## Module map

- `commands/send_message.js` registers `/send_message` and the **Edit Bot Embed (Officer)** message context menu.
- `features/message-builder/draft.js` validates and builds messages, embeds, attachments, and versioned JSON exports.
- `features/message-builder/editor.js` owns private draft sessions, modals, controls, authorization checks, publication, and audit messages.
- `features/message-builder/savedSessions.js` saves each open session in `data/message_drafts/` after every change, with uploaded files and the meaning of its custom IDs. A click or form of an unknown session restores it, so previews keep working after a restart for up to 30 days.
- `features/message-builder/permissions.js` contains shared current-member and staff-role checks.
- `features/message-builder/messageDiff.js` formats the content diff included in edit audit records.
- The local Revenant image is `images/revenant_logo.webp`; channel audit and blocked-edit settings are in `config.json`.

## Invariants

- Builder previews are private and owner-bound. Every control rechecks access through the configured bot owner or the user's current staff roles. Publish or edit only after the user confirms.
- Discord adds link previews to a message's embeds. `ownEmbeds` leaves them out, so an edit never saves them as the bot's own embeds. A new message is sent with a nonce, so a repeated request posts it once.
- Preserve stable `send_message:` custom IDs, component ownership, acknowledgement behavior, and cleanup of failed or expired sessions.
- Keep message and embed limits, URL validation, attachment size checks, embed media uploads, and restoration of unrelated attachments intact.
- The context menu may edit only messages authored by this bot and must honor `blockedEditBotMsgChannels`. Audit messages honor `ignoredLogChannels` and `logChannelID`.
- The Revenant JSON export label is `revenant-custom-message`. Imports continue accepting CC-Bot custom exports and normal Discord message/embed JSON.
- Branding defaults use the Revenant accent and `revenant_logo.webp`; manually supplied custom footer, thumbnail, and color values remain untouched.

## Tests

- `test/messageBuilderAccess.test.js` verifies live staff access on component controls.
- `test/messageBuilderDraft.test.js` covers validation, image media, attachments, timestamps, and JSON import/export.
- `test/messageBuilderSessions.test.js` restarts the builder between every step.
- `test/messageBuilderEditor.test.js` covers drafts, modals, permissions, publication, races, failures, and import/export flows.
- `test/messageBuilderRouting.test.js` covers the message context menu and application routing.

Use fake Discord interactions and local or in-memory attachments. Do not publish messages or inspect live bot channels during offline checks.
