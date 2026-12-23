// Remembers in a file when Discord events last arrived, so that the next start knows how long the bot was away.
'use strict';

const { readJsonObject, writeJsonIfChanged } = require('./jsonFile.js');

const SAVE_MS = 60_000;

class LastOnline {
    constructor({ filePath, consoleObject = console }) {
        Object.assign(this, { filePath, console: consoleObject });
        this.onlineAt = null;
        // Start of the time without events that still has to be caught up, or null.
        this.missedSince = null;
        this.latestGap = null;
        try {
            const saved = readJsonObject(filePath);
            this.onlineAt = saved?.onlineAt ?? null;
            this.missedSince = saved?.missedSince ?? this.onlineAt;
        } catch (error) { this.console.error('[REVENANT LOG] The last online time could not be read:', error.message); }
    }

    // Called with the time of each sign that Discord events arrive.
    seen(at) { this.onlineAt = at; }

    missed(since) {
        this.missedSince = Math.min(this.missedSince ?? since, since);
        this.latestGap = since;
        this.save();
    }

    // Everything up to the end of the given gap is caught up. A later gap stays open.
    caughtUp(gap) {
        this.missedSince = this.latestGap === gap ? null : this.latestGap;
        this.save();
    }

    start() {
        this.timer ??= setInterval(() => this.save(), SAVE_MS);
        this.timer.unref?.();
        this.save();
    }

    stop() {
        clearInterval(this.timer);
        this.timer = null;
        this.save();
    }

    save() {
        if (this.onlineAt === null) return;
        try { writeJsonIfChanged(this.filePath, `${this.filePath}.tmp`, { onlineAt: this.onlineAt, missedSince: this.missedSince }); }
        catch (error) { this.console.error('[REVENANT LOG] The last online time could not be saved:', error.message); }
    }
}

module.exports = { LastOnline };
