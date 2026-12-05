'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createOcrProcessWorker } = require('../utils/ocrProcessWorker');
const { OcrWorkerPool } = require('../utils/runtimeMemoryOcr');

function fixture({ failInit = false, exitOnRecognize = false, failScan = false, sendError = false } = {}) {
    const child = new EventEmitter();
    child.pid = 12345;
    const messages = [], kills = [];
    let options;
    child.send = (message, callback) => {
        messages.push(message);
        if (sendError) return callback(new Error('IPC write failed'));
        callback();
        queueMicrotask(() => {
            if (message.action === 'recognize' && exitOnRecognize) return child.emit('exit', 1, null);
            const error = message.action === 'initialize' && failInit ? 'Language load failed'
                : message.action === 'recognize' && failScan ? 'Bad image' : null;
            child.emit('message', { id: message.id, error, result: message.action === 'recognize'
                ? { data: { text: 'Vegeta111', confidence: 92, blocks: [{ paragraphs: [{ lines: [{ text: 'Vegeta111', bbox: { x0: 1, y0: 2, x1: 20, y1: 10 } }] }] }] } }
                : { ready: true } });
        });
    };
    child.kill = signal => { kills.push(signal); queueMicrotask(() => child.emit('exit', null, signal || 'SIGTERM')); };
    const forkProcess = (script, args, opts) => { options = opts; return child; };
    return { create: () => createOcrProcessWorker({ cachePath: 'cache', forkProcess }), child, messages, kills, options: () => options };
}

test('isolated OCR preserves image bytes, per-call settings, confidence and bounding boxes', async () => {
    const f = fixture();
    const worker = await f.create();
    const bytes = Buffer.from([0, 1, 128, 255]);
    const params = { tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'abc' };
    const output = { text: true, blocks: true };
    const result = await worker.recognize(bytes, params, output);
    assert.deepEqual(f.messages[1].args, [bytes, params, output]);
    assert.equal(result.data.text, 'Vegeta111');
    assert.equal(result.data.confidence, 92);
    assert.equal(result.data.blocks[0].paragraphs[0].lines[0].bbox.x1, 20);
    assert.equal(f.options().serialization, 'advanced');
    assert.equal(f.options().windowsHide, true);
    assert.deepEqual(f.options().execArgv, []);
    await worker.terminate();
    await worker.terminate();
    assert.equal(f.kills.length, 1);
    await assert.rejects(worker.recognize(bytes), /closed/u);
});

test('the helper volunteers as the OOM victim on Linux only and tolerates a refused write', () => {
    const { preferOomKill } = require('../utils/ocrProcessEntry');
    const writes = [];
    assert.equal(preferOomKill({ platform: 'linux', writeFile: (file, value) => writes.push([file, value]) }), true);
    assert.deepEqual(writes, [['/proc/self/oom_score_adj', '1000']]);
    assert.equal(preferOomKill({ platform: 'win32', writeFile: () => assert.fail('No procfs on Windows') }), false);
    assert.equal(preferOomKill({ platform: 'linux', writeFile: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } }), false);
});

test('helper initialization and IPC failures clean up the process', async () => {
    for (const options of [{ failInit: true }, { sendError: true }]) {
        const f = fixture(options);
        await assert.rejects(f.create(), /Language load failed|IPC write failed/u);
        assert.equal(f.kills.length, 1);
    }
});

test('helper termination waits for actual exit rather than reporting idle too early', async () => {
    const f = fixture();
    f.child.kill = () => {};
    const worker = await f.create();
    let stopped = false;
    const closing = worker.terminate().then(() => { stopped = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(stopped, false);
    f.child.emit('exit', 0, null);
    await closing;
    assert.equal(stopped, true);
});

test('a crashed or failed helper rejects its scan and the shared queue can recreate it', async () => {
    for (const failure of [{ exitOnRecognize: true }, { failScan: true }]) {
        const bad = fixture(failure), good = fixture();
        let creates = 0;
        const pool = new OcrWorkerPool({ idleTimeoutMs: 0, workerFactory: () => (++creates === 1 ? bad : good).create() });
        await assert.rejects(pool.run(() => pool.recognize(Buffer.from('a'))), /OCR helper exited|Bad image/u);
        const result = await pool.run(() => pool.recognize(Buffer.from('b')));
        assert.equal(result.data.text, 'Vegeta111');
        assert.equal(creates, 2);
        assert.equal(pool.snapshot().processId, 12345);
        await pool.close();
        assert.equal(pool.snapshot().workers, 0);
    }
});

test('disconnect and job timeout reject pending requests and end the helper', async () => {
    for (const disconnect of [true, false]) {
        const f = fixture();
        const worker = await createOcrProcessWorker({ cachePath: 'cache', timeoutMs: 30,
            forkProcess: () => f.child });
        f.child.send = (message, cb) => { cb(); if (disconnect) queueMicrotask(() => f.child.emit('disconnect')); };
        // The fake child has no OS handle to keep the event loop alive for this timer.
        const keepAlive = setTimeout(() => {}, 1000);
        try { await assert.rejects(worker.recognize(Buffer.from('a')), /disconnected|timed out/u); }
        finally { clearTimeout(keepAlive); await worker.terminate(); }
        assert.equal(f.kills.length, 1);
    }
});

const cachePath = path.join(__dirname, '..', 'data', 'tesseract-cache');
test('real offline OCR returns identical results through IPC and releases its child', {
    skip: !fs.existsSync(path.join(cachePath, 'eng.traineddata')), timeout: 90_000
}, async () => {
    const sharp = require('sharp');
    const { createWorker } = require('tesseract.js');
    const workerOptions = { langPath: cachePath, gzip: false, cacheMethod: 'readOnly' };
    const image = await sharp(Buffer.from('<svg width="700" height="160"><rect width="100%" height="100%" fill="white"/><text x="20" y="95" font-family="Arial" font-size="56" fill="black">Vegeta111</text></svg>')).png().toBuffer();
    const args = [image, { tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.- ' }, { text: true, blocks: true }];
    const direct = await createWorker('eng', 1, { cachePath, ...workerOptions, logger: () => {} });
    let expected;
    try { expected = (await direct.recognize(...args)).data; }
    finally {
        const exited = new Promise(resolve => direct.worker.once('exit', resolve));
        await direct.terminate(); await exited;
    }
    const child = await createOcrProcessWorker({ cachePath, workerOptions });
    try {
        const actual = (await child.recognize(...args)).data;
        assert.match(actual.text, /Vegeta111/u);
        for (const field of ['text', 'confidence', 'blocks']) assert.deepEqual(actual[field], expected[field], field);
    } finally { await child.terminate(); }
    assert.throws(() => process.kill(child.processId, 0), { code: 'ESRCH' });
});


test('OCR process entry accepts fake worker requests without installing Tesseract', async t => {
    const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'revenant-ocr-entry-'));
    const scriptPath = path.join(directory, 'worker.cjs');
    const entryPath = require.resolve('../utils/ocrProcessEntry.js');
    fs.writeFileSync(scriptPath, `const { serveOcrProcess } = require(${JSON.stringify(entryPath)});\nserveOcrProcess(async () => ({\n`
        + `  async recognize(buffer) { return { data: { text: Buffer.from(buffer).toString('utf8'), confidence: 99 } }; },\n`
        + `  async terminate() {}\n}));\n`);
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const worker = await createOcrProcessWorker({ cachePath: path.join(directory, 'cache'), scriptPath, timeoutMs: 2000 });
    try {
        assert.deepEqual(await worker.recognize(Buffer.from('Scout 123')), { data: { text: 'Scout 123', confidence: 99 } });
        assert.equal(typeof (await worker.memoryUsage()).rss, 'number');
        assert.equal(worker.resolveGuild, undefined);
        assert.ok(worker.memorySnapshot().peakRss > 0);
    } finally {
        await worker.terminate();
    }
    assert.throws(() => process.kill(worker.processId, 0), { code: 'ESRCH' });
});