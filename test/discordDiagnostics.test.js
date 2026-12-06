'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { redactDiagnostic } = require('../utils/discordDiagnostics.js');

test('diagnostic messages redact credentials and Discord interaction tokens', () => {
    const text = [
        'https://discord.com/api/v10/interactions/123/interaction-token/callback',
        'https://discord.com/api/v10/webhooks/123/webhook-token/messages/456',
        'Bot fake-discord-authorization-token',
        'Bearer fake-bearer-authorization-token',
        'password=configured-password',
        'mysql://account:db-password@localhost/database',
        'configured-secret'
    ].join('\n');
    const clean = redactDiagnostic(text, ['configured-secret']);
    for (const secret of ['interaction-token', 'webhook-token', 'fake-discord-authorization-token',
        'fake-bearer-authorization-token', 'configured-password', 'account:db-password', 'configured-secret']) {
        assert.ok(!clean.includes(secret), secret);
    }
    assert.match(clean, /interactions\/123\/\[redacted\]\/callback/u);
    assert.match(clean, /messages\/456/u);
    assert.equal(redactDiagnostic('bot RSS 57 MiB'), 'bot RSS 57 MiB');
});
