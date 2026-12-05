'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { abortable, abortableDelay, StartupLifecycle } = require('../utils/abortable.js');
const { readResponseBuffer, cancelResponseBody } = require('../utils/readResponseBuffer.js');
const { formatTimestamp, stripBotLogPrefix } = require('../utils/logFormat.js');

function response(headers = {}, body = null, arrayBuffer = async () => new ArrayBuffer(0)) {
    return { headers: { get: name => headers[name.toLowerCase()] ?? null }, body, arrayBuffer };
}

test('abortable returns a result and preserves the original operation error', async () => {
    assert.equal(await abortable(Promise.resolve('ready')), 'ready');
    const expected = new Error('request failed');
    await assert.rejects(abortable(Promise.reject(expected)), error => error === expected);
});

test('abortable rejects on shutdown and observes a later operation rejection', async () => {
    const controller = new AbortController();
    let rejectLate;
    const pending = new Promise((resolve, reject) => { rejectLate = reject; });
    const result = abortable(pending, { signal: controller.signal });
    controller.abort();
    await assert.rejects(result, { code: 'BOT_SHUTTING_DOWN' });
    rejectLate(new Error('late failure'));
    await new Promise(resolve => setImmediate(resolve));
});

test('abortable applies a caller-specific timeout code', async () => {
    await assert.rejects(abortable(new Promise(() => {}), { timeoutMs: 5, timeoutCode: 'TEST_DEADLINE' }),
        { code: 'TEST_DEADLINE' });
});

test('abortable delay and StartupLifecycle stop pending work', async () => {
    const controller = new AbortController();
    const delay = abortableDelay(1000, controller.signal);
    controller.abort();
    await assert.rejects(delay, { code: 'BOT_SHUTTING_DOWN' });
    const lifecycle = new StartupLifecycle();
    lifecycle.stop();
    await assert.rejects(lifecycle.run(() => assert.fail('work ran after stop')), { code: 'BOT_SHUTTING_DOWN' });
    assert.equal(lifecycle.stopping, true);
});

test('StartupLifecycle preload falls back at its deadline while observing background errors', async () => {
    const lifecycle = new StartupLifecycle();
    let finishWork, timeouts = 0, errors = 0;
    const pending = new Promise(resolve => { finishWork = resolve; });
    await lifecycle.preload(() => pending, { timeoutMs: 5, timeoutCode: 'PRELOAD_TIMEOUT',
        onTimeout: () => { timeouts++; }, onError: () => { errors++; } });
    assert.equal(timeouts, 1);
    finishWork();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(errors, 0);
    lifecycle.stop();
});

test('response readers accept bounded array buffers and cancel declared oversized bodies', async () => {
    const data = Buffer.from('safe');
    assert.deepEqual(await readResponseBuffer(response({}, null, async () => data), 4, () => new Error('too large')), data);
    let canceled = 0;
    const error = new Error('body limit');
    await assert.rejects(readResponseBuffer(response({ 'content-length': '5' }, { async cancel() { canceled++; } }), 4, () => error),
        value => value === error);
    assert.equal(canceled, 1);
});

test('response readers enforce actual streamed size and release a failed stream', async () => {
    const chunks = [Uint8Array.from([1, 2]), Uint8Array.from([3, 4])];
    let canceled = 0, released = 0;
    const body = { getReader: () => ({
        async read() { return chunks.length ? { done: false, value: chunks.shift() } : { done: true }; },
        async cancel() { canceled++; }, releaseLock() { released++; }
    }) };
    await assert.rejects(readResponseBuffer(response({}, body), 3, () => new Error('stream too large')), /stream too large/u);
    assert.equal(canceled, 1);
    assert.equal(released, 1);
});

test('response readers join bounded chunks and cancelResponseBody tolerates cancel failures', async () => {
    const chunks = [Uint8Array.from([65]), Uint8Array.from([66, 67])];
    let released = 0;
    const body = { getReader: () => ({
        async read() { return chunks.length ? { done: false, value: chunks.shift() } : { done: true }; },
        async cancel() {}, releaseLock() { released++; }
    }) };
    assert.equal((await readResponseBuffer(response({}, body), 3, () => new Error('too large'))).toString(), 'ABC');
    assert.equal(released, 1);
    await cancelResponseBody({ body: { async cancel() { throw new Error('already closed'); } } });
});

test('log format uses UTC timestamps and strips only Revenant log prefixes', () => {
    assert.equal(formatTimestamp(new Date('2026-12-05T10:11:12.345Z')), '[2026-12-05 10:11:12]');
    assert.equal(stripBotLogPrefix('[REVENANT LOG] [Scout] ready\n[REVENANT LOG] finished'), '[Scout] ready\nfinished');
});