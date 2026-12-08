// Keeps scouting SQL on the UTC clock that Discord message times use.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// Shared-table datetime columns whose current_timestamp(3) default follows the session time zone.
const DEFAULTED_DATETIME_COLUMNS = {
    pvp_scout_review_events: ['created_at'],
    pvp_scout_review_alerts: ['created_at'],
    pvp_scout_edit_reviews: ['requested_at'],
    pvp_scout_friendly_list: ['created_at'],
    guild_members: ['first_seen_at'],
    pvp_scout_member_seed: ['seeded_at'],
    pvp_scout_deletions: ['created_at']
};
const SESSION_CLOCK = /(?<![.\w])(?:CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|LOCALTIMESTAMP|LOCALTIME|NOW|CURDATE|CURTIME|SYSDATE|UNIX_TIMESTAMP|FROM_UNIXTIME)\b(?!_)/giu;

function scoutingSources() {
    const files = [];
    for (const directory of ['features/pvp-scouting', 'commands']) {
        for (const name of fs.readdirSync(path.join(ROOT, directory))) {
            if (name.endsWith('.js')) files.push(path.join(directory, name));
        }
    }
    return files.map(file => ({ file, source: fs.readFileSync(path.join(ROOT, file), 'utf8') }))
        .filter(({ source }) => /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]*\b(?:pvp_scout_\w+|guild_members)\b/u.test(source));
}

function sqlLiterals(source) {
    return [...source.matchAll(/`[^`]*`|'(?:[^'\\\n]|\\.)*'/gu)].map(match => match[0])
        .filter(text => /\b(?:SELECT|INSERT|UPDATE|DELETE|VALUES|SET)\b/u.test(text));
}

test('scouting SQL reads the UTC clock instead of the session time zone', () => {
    const sources = scoutingSources();
    assert.ok(sources.some(({ file }) => file.endsWith('PvpScoutStore.js')));
    const offenders = sources.flatMap(({ file, source }) => sqlLiterals(source)
        .flatMap(text => [...text.matchAll(SESSION_CLOCK)].map(match => `${file}: ${match[0]}`)));
    assert.deepEqual(offenders, []);
});

test('scouting inserts date every datetime column that would default to the session clock', () => {
    const missing = [];
    let checked = 0;
    for (const { file, source } of scoutingSources()) {
        for (const match of source.matchAll(/INSERT\s+(?:IGNORE\s+)?INTO\s+(\w+)\s*\(([^)]*)\)/giu)) {
            const required = DEFAULTED_DATETIME_COLUMNS[match[1]];
            if (!required) continue;
            checked++;
            const columns = match[2].split(',').map(column => column.trim().replace(/`/gu, ''));
            for (const column of required) if (!columns.includes(column)) missing.push(`${file}: ${match[1]}.${column}`);
        }
    }
    assert.ok(checked >= Object.keys(DEFAULTED_DATETIME_COLUMNS).length);
    assert.deepEqual(missing, []);
});
