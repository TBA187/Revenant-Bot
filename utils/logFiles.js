/**
 * @fileoverview Write monthly bot logs and maintain retention, storage caps and free-space targets.
 * Rotate the active file at its size limit and prune completed logs.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIB = 1024 * 1024;
const CAPACITY_WARNING = 'Log maintenance could not reach its configured storage target. The active monthly log was kept; check log size and available disk space.';

function nonnegativeInteger(value) {
    return Math.max(0, Math.trunc(Number(value) || 0));
}

function escapeRegex(value) {
    return value.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');
}

/**
 * Append to the local calendar month's log and prune only completed matching logs.
 * Synchronous writes preserve output through the bot's process.exit shutdown path.
 */
class MonthlyFileHandler {
    constructor(basePath, retentionMonths, {
        maxTotalBytes = 0,
        maxActiveBytes = 0,
        minFreeBytes = 0,
        cleanupTargetFreeBytes = 0,
        now = () => new Date(),
        fsImpl = fs
    } = {}) {
        this.basePath = path.resolve(basePath);
        this.retentionMonths = retentionMonths;
        this.maxTotalBytes = nonnegativeInteger(maxTotalBytes);
        this.maxActiveBytes = nonnegativeInteger(maxActiveBytes);
        this.minFreeBytes = nonnegativeInteger(minFreeBytes);
        this.cleanupTargetFreeBytes = Math.max(this.minFreeBytes, nonnegativeInteger(cleanupTargetFreeBytes));
        this.baseFilename = '';
        this._fs = fsImpl;
        this._now = now;
        this._fd = null;
        this._month = null;
        this._activeBytes = 0;
        this._pendingMaintenanceMessages = [];

        const parsed = path.parse(this.basePath);
        this._directory = parsed.dir;
        this._stem = parsed.name;
        this._suffix = parsed.ext || '.log';
        this._namePattern = new RegExp('^' + escapeRegex(this._stem) + '-(\\d{4}-\\d{2})(?:-previous)?' + escapeRegex(this._suffix) + '$');
        // Null when there is no earlier log file.
        this.previousEntryAt = this._lastModified();
        this._openForMonth(this._now());
    }

    _lastModified() {
        try { return Math.max(0, ...this._matchingLogFiles().map(filename => this._fs.statSync(filename).mtimeMs)) || null; }
        catch { return null; }
    }

    write(formattedText) {
        this._openForMonth(this._now());
        let entry = String(formattedText) + '\n';
        let size = Buffer.byteLength(entry);
        if (this.maxActiveBytes && size > this.maxActiveBytes) {
            entry = '[Log entry exceeded the file size limit. Full entry is available in the console.]\n';
            size = Buffer.byteLength(entry);
            if (size > this.maxActiveBytes) return;
        }
        if (this.maxActiveBytes && this._activeBytes + size > this.maxActiveBytes) {
            this._rotateActive();
        }
        this._fs.writeFileSync(this._fd, entry, { encoding: 'utf8' });
        this._activeBytes += size;
    }

    close() {
        if (this._fd === null) return;
        const fd = this._fd;
        this._fd = null;
        this._fs.closeSync(fd);
    }

    enforceLimits() {
        const messages = this._pendingMaintenanceMessages.splice(0);
        messages.push(...this._pruneOldLogs());
        return messages.filter((message, index) => message !== CAPACITY_WARNING || messages.indexOf(message) === index);
    }

    _monthlyPath(month) {
        return path.join(this._directory, this._stem + '-' + month + this._suffix);
    }

    _openForMonth(now) {
        const month = String(now.getFullYear()).padStart(4, '0') + '-' + String(now.getMonth() + 1).padStart(2, '0');
        if (month === this._month && this._fd !== null) return;
        this.close();
        const filename = this._monthlyPath(month);
        this._fs.mkdirSync(this._directory, { recursive: true });
        this._fd = this._fs.openSync(filename, 'a');
        this._month = month;
        this.baseFilename = filename;
        this._activeBytes = this._fileSize(filename);
        try {
            if (this.maxActiveBytes && this._activeBytes > this.maxActiveBytes) this._rotateActive();
            else this._pendingMaintenanceMessages.push(...this._pruneOldLogs());
        } catch (error) {
            this.close();
            throw error;
        }
    }

    _rotateActive() {
        const previous = path.join(this._directory, this._stem + '-' + this._month + '-previous' + this._suffix);
        this.close();
        try {
            this._fs.renameSync(this.baseFilename, previous);
        } finally {
            this._fd = this._fs.openSync(this.baseFilename, 'a');
            this._activeBytes = this._fileSize(this.baseFilename);
        }
        this._pendingMaintenanceMessages.push(...this._pruneOldLogs());
    }

    _matchingLogFiles() {
        try {
            return this._fs.readdirSync(this._directory)
                .filter(name => this._namePattern.test(name))
                .map(name => path.join(this._directory, name));
        } catch {
            return [];
        }
    }

    _fileSize(filename) {
        try {
            return Math.max(0, this._fs.statSync(filename).size);
        } catch {
            return 0;
        }
    }

    _freeDiskBytes() {
        try {
            const stats = this._fs.statfsSync(this._directory, { bigint: true });
            return Number(stats.bavail * stats.bsize);
        } catch {
            return null;
        }
    }

    _pruneOldLogs() {
        let files = this._matchingLogFiles().sort().reverse();
        const deleted = [];
        const currentPath = this._month ? this._monthlyPath(this._month) : null;
        const retainedMonths = new Set(this._month ? [this._month] : []);
        for (const filename of files) {
            if (retainedMonths.size >= this.retentionMonths) break;
            retainedMonths.add(this._namePattern.exec(path.basename(filename))[1]);
        }
        for (const filename of files) {
            if (retainedMonths.has(this._namePattern.exec(path.basename(filename))[1])) continue;
            try {
                this._fs.unlinkSync(filename);
                deleted.push(filename);
            } catch {
                // A failed deletion must never prevent logging or prune other data.
            }
        }

        files = this._matchingLogFiles();
        let totalBytes = files.reduce((total, filename) => total + this._fileSize(filename), 0);
        let freeBytes = this._freeDiskBytes();
        const diskRecoveryNeeded = freeBytes !== null && this.minFreeBytes > 0 && freeBytes < this.minFreeBytes;
        const targetFreeBytes = diskRecoveryNeeded ? this.cleanupTargetFreeBytes : 0;
        const completedFiles = files.filter(filename => filename !== currentPath).sort();

        while (completedFiles.length && (
            (this.maxTotalBytes > 0 && totalBytes > this.maxTotalBytes) ||
            (targetFreeBytes > 0 && (freeBytes || 0) < targetFreeBytes)
        )) {
            const filename = completedFiles.shift();
            const size = this._fileSize(filename);
            try {
                this._fs.unlinkSync(filename);
            } catch {
                continue;
            }
            deleted.push(filename);
            totalBytes = Math.max(0, totalBytes - size);
            freeBytes = this._freeDiskBytes();
        }

        const messages = [];
        if (deleted.length) {
            messages.push('Log maintenance deleted ' + deleted.length + ' completed monthly log file(s) to enforce retention/storage limits.');
        }
        const capacityUnresolved = this.maxTotalBytes > 0 && totalBytes > this.maxTotalBytes;
        const diskUnresolved = targetFreeBytes > 0 && (freeBytes === null || freeBytes < targetFreeBytes);
        if ((capacityUnresolved || diskUnresolved) && !completedFiles.length) messages.push(CAPACITY_WARNING);
        return messages;
    }
}

function createMonthlyFileHandler(basePath, {
    retentionMonths,
    maxTotalMib,
    maxActiveMib = 0,
    minFreeMib,
    cleanupTargetFreeMib,
    ...overrides
}) {
    return new MonthlyFileHandler(basePath, retentionMonths, {
        maxTotalBytes: maxTotalMib * MIB,
        maxActiveBytes: maxActiveMib * MIB,
        minFreeBytes: minFreeMib * MIB,
        cleanupTargetFreeBytes: cleanupTargetFreeMib * MIB,
        ...overrides
    });
}

module.exports = { MonthlyFileHandler, createMonthlyFileHandler, MIB };
