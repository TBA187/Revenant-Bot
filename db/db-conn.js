'use strict';

require('dotenv').config({ quiet: true });
const createDatabaseConnection = require('./createDatabaseConnection.js');

module.exports = createDatabaseConnection({
    env: process.env,
    envPrefix: 'DB',
    logPrefix: 'DB LOG'
});
