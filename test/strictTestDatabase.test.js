'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { answerLikeMysql } = require('../scripts/strictTestDatabase.js');

test('large numbers arrive as text and rows hold only the selected columns', () => {
    const row = { ign_confidence: 1500, rating: 3, message_id: '42' };
    assert.deepEqual(answerLikeMysql('SELECT ign_confidence, rating FROM pvp_scout_messages WHERE message_id = ?', [[row], []]),
        [[{ ign_confidence: '1500', rating: 3 }], []]);
    assert.deepEqual(answerLikeMysql('SELECT t.* FROM pvp_scout_messages t', [[row]]), [[{ ...row, ign_confidence: '1500' }]]);
    assert.deepEqual(answerLikeMysql(`
        SELECT COUNT(*) AS total, MAX(t.ign_confidence) highest, COALESCE(SUM(t.rating), 0) AS sum, MAX(rating) AS best
        FROM pvp_scout_messages t`, [[{ total: 2, highest: 1500, sum: 6, best: 3 }]]), [[{ total: '2', highest: '1500', sum: '6', best: 3 }]]);
});

test('other answers stay as they are', () => {
    const result = [{ affectedRows: 1, insertId: 7 }];
    assert.equal(answerLikeMysql('UPDATE pvp_scout_messages SET rating = ?', result), result);
    assert.deepEqual(answerLikeMysql('SELECT ign_confidence FROM pvp_scout_messages', [[]]), [[]]);
    assert.deepEqual(answerLikeMysql('SELECT ign_confidence FROM pvp_scout_messages', [[{ ign_confidence: null }]]), [[{ ign_confidence: null }]]);
});
