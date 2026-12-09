// Checks Revenant's side of the screenshot handoff: what it queues for CC-Bot and how it applies the text CC-Bot read.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Collection } = require('discord.js');
const { PvpScoutIngestor } = require('../features/pvp-scouting/PvpScoutIngestor.js');
const { ScoutOcrHandoffRequests, handoffCanHelp } = require('../features/pvp-scouting/ScoutOcrHandoffRequests.js');

const CHANNEL = '2';
const image = { id: 'a', name: 'battle.png', contentType: 'image/png', size: 1000,
    url: 'https://cdn.discordapp.com/attachments/1/2/battle.png' };
const message = (id = '3', attachments = [image]) => ({ id, channelId: CHANNEL, guildId: '1', content: 'Garchomp: Earthquake',
    url: `https://discord.com/channels/1/${CHANNEL}/${id}`, author: { id: 'member', username: 'member', bot: false },
    createdAt: new Date('2026-12-09T00:00:00Z'), attachments: new Collection(attachments.map(item => [item.id, item])) });
const read = attachment => ({ attachmentId: attachment.id, name: attachment.name, url: attachment.url, text: 'Mavywavy surrendered.',
    lines: [], teamLayoutStatus: 'uncertain', focusedIgn: 'Mavywavy', error: null });
const failed = (attachment, error) => ({ attachmentId: attachment.id, name: attachment.name, url: attachment.url, text: null,
    lines: [], teamLayoutStatus: 'uncertain', error });

function ingestorWith({ ocrResult, results = new Map(), request = async () => true, client = { user: { id: 'bot' } } } = {}) {
    const requests = [], ocrCalls = [], alerts = [];
    const ocrHandoff = {
        helperName: 'CC-Bot',
        async results() { return results; },
        async request(job) { requests.push(job); return request(job); }
    };
    const store = { async knownIgnEvidence() { return []; }, async staffReviewLearning() { return null; } };
    const ocr = { async analyzeAttachment(attachment) { ocrCalls.push(attachment.id); return ocrResult(attachment); } };
    const feedback = { async observeMessage() {}, async drain() {} };
    const ingestor = new PvpScoutIngestor({ client, store, ocr, feedback, channelId: CHANNEL, server: 'silver', guildId: '1',
        ocrHandoff, failureAlert: event => alerts.push(event) });
    return { ingestor, requests, ocrCalls, alerts, ocrHandoff };
}

test('only failures that CC-Bot\'s identical OCR could get past are handed over', () => {
    for (const error of ['OCR helper exited (SIGKILL).', 'OCR helper analyzeScout timed out.', 'Image download failed with HTTP 503.',
        'OCR helper disconnected.']) assert.equal(handoffCanHelp(error), true, error);
    for (const error of ['Image exceeds the processing size limit.', 'Image dimensions exceed the processing limit.',
        'Attachment is not an image.', 'Only Discord-hosted image attachments can be processed.', null]) {
        assert.equal(handoffCanHelp(error), false, String(error));
    }
});

test('a screenshot Revenant cannot read is queued for CC-Bot, and the warning says CC-Bot will read it', async t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    const f = ingestorWith({ ocrResult: attachment => failed(attachment, 'OCR helper exited (SIGKILL).') });
    const record = await f.ingestor.buildRecord(message());
    assert.equal(record.ocrResults[0].error, 'OCR helper exited (SIGKILL).');
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.requests[0].message, { id: '3', url: `https://discord.com/channels/1/${CHANNEL}/3` });
    assert.deepEqual(f.requests[0].attachment, { id: 'a', name: 'battle.png', url: image.url });
    assert.equal(f.requests[0].error, 'OCR helper exited (SIGKILL).');
    assert.ok(f.requests[0].memberContext);
    assert.match(warnings.mock.calls[0].arguments[0], /without the screenshot's text; CC-Bot will try to read it\.$/u);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.alerts.length, 1);
});

test('a failure CC-Bot cannot fix is only logged', async t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    const f = ingestorWith({ ocrResult: attachment => failed(attachment, 'Image exceeds the processing size limit.') });
    await f.ingestor.buildRecord(message());
    assert.equal(f.requests.length, 0);
    assert.match(warnings.mock.calls[0].arguments[0], /without the screenshot's text\.$/u);
});

test('text CC-Bot read is used without reading the screenshot again, and a screenshot CC-Bot is reading is skipped', async t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    const second = { ...image, id: 'b', name: 'team.png', url: 'https://cdn.discordapp.com/attachments/1/2/team.png' };
    const results = new Map([['a', { status: 'done', result: read(image) }], ['b', { status: 'waiting', result: null }]]);
    const f = ingestorWith({ results, ocrResult: () => assert.fail('a handed-over screenshot must not be read here again') });
    const record = await f.ingestor.buildRecord(message('3', [image, second]));
    assert.deepEqual(f.ocrCalls, []);
    assert.equal(record.ocrResults[0].text, 'Mavywavy surrendered.');
    assert.equal(record.ocrResults[0].focusedIgn, 'Mavywavy');
    assert.match(record.ocrResults[1].error, /^Waiting for CC-Bot to read it\.$/u);
    assert.equal(f.requests.length, 0);
    assert.equal(warnings.mock.callCount(), 0);
});

test('a missing handoff table is logged once and never stops a message from being saved', async t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    const missing = Object.assign(new Error("Table 'scouts.pvp_scout_ocr_handoffs' doesn't exist"), { code: 'ER_NO_SUCH_TABLE' });
    const f = ingestorWith({ ocrResult: attachment => failed(attachment, 'OCR helper exited (SIGKILL).'),
        request: async () => { throw missing; } });
    f.ocrHandoff.results = async () => { throw missing; };
    await f.ingestor.buildRecord(message());
    await f.ingestor.buildRecord(message('4'));
    const lines = warnings.mock.calls.map(call => call.arguments[0]);
    assert.equal(lines.filter(line => /Screenshot handoff unavailable: the pvp_scout_ocr_handoffs table does not exist yet/u.test(line)).length, 1);
    assert.ok(lines.filter(line => /Could not read screenshot/u.test(line)).every(line => /screenshot's text\.$/u.test(line)));
});

test('screenshots CC-Bot finished are applied once per message: read text saves the message again, failures are reported', async t => {
    const warnings = t.mock.method(console, 'warn', () => {});
    const logs = t.mock.method(console, 'log', () => {});
    const fetched = [];
    const channel = { messages: { async fetch(id) {
        fetched.push(id);
        if (id === '9') throw Object.assign(new Error('Unknown Message'), { code: 10008 });
        return message(id);
    } } };
    const client = { user: { id: 'bot' }, channels: { cache: new Map([[CHANNEL, channel]]) } };
    const f = ingestorWith({ client, ocrResult: () => assert.fail('no screenshot is read while applying') });
    const jobs = [
        { message_id: '3', channel_id: CHANNEL, attachment_id: 'a', attachment_name: 'battle.png', status: 'done' },
        { message_id: '3', channel_id: CHANNEL, attachment_id: 'b', attachment_name: 'team.png', status: 'done' },
        { message_id: '5', channel_id: CHANNEL, attachment_id: 'c', attachment_name: 'card.png', status: 'failed',
            error: 'OCR helper exited (SIGKILL).', source_url: 'https://discord.com/channels/1/2/5' },
        { message_id: '9', channel_id: CHANNEL, attachment_id: 'd', attachment_name: 'gone.png', status: 'done' }
    ];
    const applied = [], saved = [];
    f.ocrHandoff.finished = async () => jobs;
    f.ocrHandoff.markApplied = async (job, status) => { applied.push([job.message_id, job.attachment_id, status]); };
    f.ingestor.saveMessage = async (item, options) => {
        saved.push([item.id, options]);
        return { message_id: item.id, created_at: new Date(), is_deleted: 0 };
    };
    f.ingestor.rebuildGroups = async () => 0;
    await f.ingestor.applyOcrHandoffs();
    assert.deepEqual(fetched, ['3', '9']);
    assert.deepEqual(saved, [['3', { regroup: true, deferReview: true }]]);
    assert.deepEqual(applied, [['3', 'a', 'applied'], ['3', 'b', 'applied'], ['5', 'c', 'failed'], ['9', 'd', 'message_deleted']]);
    assert.ok(warnings.mock.calls.some(call => /CC-Bot could not read screenshot "card\.png" of scout message 5 either/u
        .test(call.arguments[0])));
    assert.ok(logs.mock.calls.some(call => /CC-Bot read screenshot "battle\.png" of scout message 3; the report was updated/u
        .test(call.arguments[0])));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.alerts.length, 1);
    assert.equal(f.alerts[0].messageId, '5');
});

test('the request SQL resets a request CC-Bot gave up on last, and a message is applied only once nothing of it waits', async () => {
    const queries = [];
    const db = { async query(sql, params) { queries.push({ sql, params }); return [[], { affectedRows: 1 }]; } };
    const store = new ScoutOcrHandoffRequests({ db, channelId: CHANNEL });
    await store.request({ message: { id: '3', url: 'https://discord.com/channels/1/2/3' }, attachment: image, error: 'x' });
    await store.finished();
    const assignments = queries[0].sql.split('ON DUPLICATE KEY UPDATE')[1].trim().split(/,\s*\n/u).map(part => part.trim());
    assert.match(assignments.at(-1), /^status = IF\(status = 'failed', 'pending', status\)$/u);
    assert.match(queries[1].sql, /NOT EXISTS[\s\S]+status IN \('pending','reading'\)/u);
    assert.ok(queries.every(({ params }) => params.includes(CHANNEL)));
});
