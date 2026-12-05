'use strict';

function createFakeDatabase({ reportCount = 0 } = {}) {
    const calls = [];
    return {
        calls,
        db: {
            async query(sql, params = []) {
                calls.push({ sql: String(sql), params: [...params] });
                if (/SELECT COUNT\(\*\) AS total FROM pvp_scout_messages/u.test(sql)) {
                    return [[{ total: reportCount }], []];
                }
                return [[], []];
            }
        }
    };
}

module.exports = { createFakeDatabase };