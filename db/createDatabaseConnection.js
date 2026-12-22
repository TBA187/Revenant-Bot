'use strict';

// A query on a connection that died silently would wait until the operating system gives up, which took almost three
// minutes in past outages, and with one connection every other query waits behind it.
const ANSWER_TIMEOUT_MS = 30_000;

// Creates an isolated MySQL pool with retry, health tracking, and shutdown handling.
function createDatabaseConnection(options = {}) {
    const mysql = require('mysql2/promise');
    const { DatabaseHealthTracker } = require('./DatabaseHealthTracker.js');

    const env = options.env || process.env;
    const envPrefix = String(options.envPrefix || 'SCOUT_DB');
    const logPrefix = String(options.logPrefix || 'SCOUT DB LOG');
    const getSetting = name => env[`${envPrefix}_${name}`];
    const STORAGE_MODE = String(env.STORAGE_MODE || 'auto').toLowerCase();
    const databaseConfig = {
        host: getSetting('HOST'),
        user: getSetting('USER'),
        password: getSetting('PASSWORD'),
        database: getSetting('NAME'),
        port: getSetting('PORT') || 3306
    };
    const hasRequiredDbConfig = Boolean(STORAGE_MODE !== 'json' && databaseConfig.host && databaseConfig.user
        && databaseConfig.database);
    const poolConfig = hasRequiredDbConfig ? databaseConfig : {};

    const db = mysql.createPool({
        host: poolConfig.host,
        user: poolConfig.user,
        password: poolConfig.password,
        database: poolConfig.database,
        port: poolConfig.port,
        waitForConnections: true,
        connectionLimit: Number(getSetting('CONNECTION_LIMIT') || 1),
        connectTimeout: Number(getSetting('CONNECT_TIMEOUT_MS') || 10000),
        enableKeepAlive: true,
        keepAliveInitialDelay: Number(getSetting('KEEPALIVE_DELAY_MS') || 30000),
        supportBigNumbers: true,
        bigNumberStrings: true,
        maxIdle: Number(getSetting('MAX_IDLE') || 1),
        idleTimeout: 300000, // 5 minutes
    });
    db.on('connection', connection => {
        const { stream } = connection;
        stream.setTimeout(ANSWER_TIMEOUT_MS, () => {
            // The driver keeps the running query here; an idle connection has none.
            if (connection._command) stream.destroy(Object.assign(new Error('MySQL did not answer in time.'), { code: 'ETIMEDOUT' }));
        });
    });

    const TRANSIENT_DB_ERROR_CODES = new Set([
        'ETIMEDOUT',
        'EAI_AGAIN',
        'ECONNRESET',
        'ECONNREFUSED',
        'EHOSTUNREACH',
        'ENOTFOUND',
        'PROTOCOL_CONNECTION_LOST',
        'ER_CON_COUNT_ERROR'
    ]);

    const rawQuery = db.query.bind(db);
    const rawGetConnection = db.getConnection.bind(db);
    const rawEnd = db.end.bind(db);
    const shutdownController = new AbortController();
    const { abortableDelay, shutdownError } = require('../utils/abortable.js');
    db.isClosed = false;
    db.end = function endOnce() {
        if (db.isClosed) return db.endPromise;
        db.isClosed = true;
        shutdownController.abort();
        db.endPromise = rawEnd();
        return db.endPromise;
    };
    function checkOpen() {
        if (db.isClosed) throw shutdownError();
    }
    const health = new DatabaseHealthTracker({
        baseCooldownMs: Number(getSetting('RETRY_COOLDOWN_MS') || 5000),
        maxCooldownMs: Number(getSetting('RETRY_MAX_COOLDOWN_MS') || 60000),
        statusLogIntervalMs: Number(getSetting('STATUS_LOG_INTERVAL_MS') || 5 * 60 * 1000)
    });
    let recoveryProbe = null;

    function shouldRetryDbError(err) {
        return err && TRANSIENT_DB_ERROR_CODES.has(err.code);
    }

    function getRetryDelayMs(err, attempt) {
        if (err?.code === 'ER_CON_COUNT_ERROR') {
            return 5000 * (attempt + 1);
        }

        if (err?.code === 'EAI_AGAIN') {
            return 2000 * (attempt + 1);
        }

        return 750 * (attempt + 1);
    }

    function getStartupRetryDelayMs(err, attempt) {
        if (err?.code === 'ER_CON_COUNT_ERROR') {
            return Math.min(60000, 15000 * attempt);
        }

        return Math.min(30000, getRetryDelayMs(err, attempt - 1));
    }

    function databaseErrorCode(err) {
        return err?.causeCode || err?.cause?.code || err?.code || err?.message || 'UNKNOWN';
    }

    function isDatabaseUnavailableError(err) {
        return Boolean(
            err?.code === 'DATABASE_UNAVAILABLE' ||
            err?.isCircuitOpen ||
            shouldRetryDbError(err) ||
            shouldRetryDbError(err?.cause)
        );
    }

    async function ensureDatabaseAttemptAllowed() {
        checkOpen();
        if (!hasRequiredDbConfig) {
            throw Object.assign(new Error('The PvP scouting database is disabled or unconfigured.'), { code: 'DATABASE_UNAVAILABLE' });
        }
        if (!health.isUnavailable()) return;
        if (!health.canAttempt()) throw health.unavailableError();

        if (!recoveryProbe) {
            recoveryProbe = (async () => {
                const attemptStartedAt = Date.now();
                try {
                    await rawQuery('SELECT 1 AS db_health_check');
                    checkOpen();
                    health.recordSuccess();
                } catch (err) {
                    checkOpen();
                    if (shouldRetryDbError(err)) {
                        health.recordFailure(err, { attemptStartedAt });
                        throw health.unavailableError();
                    }
                    throw err;
                }
            })().finally(() => {
                recoveryProbe = null;
            });
        }

        return recoveryProbe;
    }

    db.query = async function queryWithRetry(sql, params, retries = 2) {
        await ensureDatabaseAttemptAllowed();
        let lastErr;

        for (let attempt = 0; attempt <= retries; attempt++) {
            checkOpen();
            const attemptStartedAt = Date.now();
            try {
                const result = await rawQuery(sql, params);
                checkOpen();
                health.recordSuccess();
                return result;
            } catch (err) {
                checkOpen();
                lastErr = err;

                if (!shouldRetryDbError(err)) {
                    throw err;
                }

                health.recordFailure(err, { attemptStartedAt });
                if (attempt === retries) throw err;

                const delayMs = getRetryDelayMs(err, attempt);
                await abortableDelay(delayMs, shutdownController.signal);
            }
        }

        throw lastErr;
    };

    db.getConnection = async function getConnectionWithHealthTracking() {
        await ensureDatabaseAttemptAllowed();
        const attemptStartedAt = Date.now();
        try {
            const connection = await rawGetConnection();
            if (db.isClosed) {
                connection.release();
                throw shutdownError();
            }
            health.recordSuccess();
            return connection;
        } catch (err) {
            checkOpen();
            if (shouldRetryDbError(err)) health.recordFailure(err, { attemptStartedAt });
            throw err;
        }
    };

    // Startup uses rawQuery so the query retry wrapper does not create nested retry loops.
    const connectWithRetry = async () => {
        if (STORAGE_MODE === 'json') {
            console.log(`[${logPrefix}] STORAGE_MODE=json. Skipping startup MySQL connection check.`);
            return false;
        }

        if (!hasRequiredDbConfig) {
            console.warn(`[${logPrefix}] MySQL credentials are incomplete. Database-backed features will be unavailable until configured.`);
            return false;
        }

        const defaultStartupRetries = ['auto', 'mysql', 'json'].includes(STORAGE_MODE) ? 3 : 0;
        const maxStartupRetries = Number(getSetting('STARTUP_MAX_RETRIES') || defaultStartupRetries);
        let attempt = 0;

        while (true) {
            if (db.isClosed) return false;
            attempt++;

            try {
                await rawQuery('SELECT 1 + 1 AS result;');
                if (db.isClosed) return false;
                health.recordSuccess();
                console.log(`[${logPrefix}] Successfully connected to MySQL!`);
                return true;
            } catch (err) {
                if (db.isClosed) return false;
                const errorCode = err.code || err.message;

                if (!shouldRetryDbError(err)) {
                    console.error(`[${logPrefix}] MySQL startup check failed with a non-transient error (${errorCode}).`);
                    return false;
                }

                health.recordFailure(err);

                if (maxStartupRetries > 0 && attempt >= maxStartupRetries) {
                    console.error(
                        `[${logPrefix}] MySQL startup check exhausted ${attempt} attempt(s). ` +
                        'The bot will start with feature fallbacks and continue health probes.'
                    );
                    return false;
                }

                const delayMs = getStartupRetryDelayMs(err, attempt);
                try {
                    await abortableDelay(delayMs, shutdownController.signal);
                } catch (error) {
                    if (db.isClosed) return false;
                    throw error;
                }
            }
        }
    };

    db.hasRequiredConfig = hasRequiredDbConfig;
    db.isTransientDbError = shouldRetryDbError;
    db.isDatabaseUnavailableError = isDatabaseUnavailableError;
    db.getErrorCode = databaseErrorCode;
    db.health = health;
    db.initPromise = connectWithRetry();

    return db;
}

module.exports = createDatabaseConnection;
