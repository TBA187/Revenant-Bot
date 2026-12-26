// Revenant's side of the screenshot handoff. Screenshots that Revenant's OCR cannot read on its host with 128 MiB of
// RAM are queued in pvp_scout_ocr_handoffs for CC-Bot, which creates that table and reads them with more memory;
// Revenant then applies the text CC-Bot read (PvpScoutIngestor.applyOcrHandoffs).
'use strict';

const KEY = 'message_id = ? AND channel_id = ? AND attachment_id = ?';

// Errors that CC-Bot's identical OCR pipeline would hit too, so handing the screenshot over cannot help.
const PERMANENT_ERROR = /exceeds the processing (?:size )?limit|dimensions exceed|could not be read\.$|not an image|empty or exceeds|Only Discord-hosted|Invalid image URL/iu;

function handoffCanHelp(error) {
    return Boolean(error) && !PERMANENT_ERROR.test(String(error));
}

function parseJson(value, fallback) {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'object') return value;
    try { return JSON.parse(value); } catch { return fallback; }
}

function jobKey(job) {
    return [String(job.message_id), String(job.channel_id), String(job.attachment_id)];
}

class ScoutOcrHandoffRequests {
    constructor({ db, channelId, helperName = 'CC-Bot' } = {}) {
        this.db = db;
        this.channelId = String(channelId || '');
        this.helperName = helperName;
    }

    // Queues a screenshot for CC-Bot. A request after CC-Bot gave up starts over.
    async request({ message, attachment, error, opponentIgn = null, memberContext = null }) {
        const [result] = await this.db.query(`
            INSERT INTO pvp_scout_ocr_handoffs (message_id, channel_id, attachment_id, attachment_name, image_url, source_url,
                request_json, requester_error, status, attempts, requested_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, UTC_TIMESTAMP(3))
            ON DUPLICATE KEY UPDATE
                attachment_name = VALUES(attachment_name), image_url = VALUES(image_url), source_url = VALUES(source_url),
                request_json = VALUES(request_json), requester_error = VALUES(requester_error),
                attempts = IF(status = 'failed', 0, attempts),
                error = IF(status = 'failed', NULL, error),
                requested_at = IF(status = 'failed', VALUES(requested_at), requested_at),
                claimed_at = IF(status = 'failed', NULL, claimed_at),
                completed_at = IF(status = 'failed', NULL, completed_at),
                applied_at = IF(status = 'failed', NULL, applied_at),
                apply_status = IF(status = 'failed', NULL, apply_status),
                alert_message_id = IF(status = 'failed', NULL, alert_message_id),
                alert_final = IF(status = 'failed', 0, alert_final),
                status = IF(status = 'failed', 'pending', status)
        `, [String(message.id), this.channelId, String(attachment.id), String(attachment.name || 'image').slice(0, 255),
            String(attachment.url || ''), String(message.url || '').slice(0, 255) || null,
            JSON.stringify({ opponentIgn: opponentIgn || null, memberContext: memberContext || null }),
            String(error || '').slice(0, 500) || null]);
        return Number(result?.affectedRows || 0) > 0;
    }

    // The handed-over screenshots of one message by attachment ID: the text CC-Bot read, or that it is still waiting.
    async results(messageId) {
        const [rows] = await this.db.query(`
            SELECT attachment_id, status, result_json FROM pvp_scout_ocr_handoffs
            WHERE message_id = ? AND channel_id = ? AND status IN ('pending','reading','done')
        `, [String(messageId), this.channelId]);
        return new Map((rows || []).map(row => [String(row.attachment_id), row.status === 'done'
            ? { status: 'done', result: parseJson(row.result_json, null) } : { status: 'waiting', result: null }])
            .filter(([, entry]) => entry.status === 'waiting' || entry.result && !entry.result.error));
    }

    // Screenshots CC-Bot finished that Revenant has not applied yet, oldest first. A message is returned only once
    // none of its screenshots is still waiting, so it is saved again once with all of their text.
    async finished(limit = 20) {
        const [rows] = await this.db.query(`
            SELECT handoff.* FROM pvp_scout_ocr_handoffs handoff
            WHERE handoff.channel_id = ? AND handoff.status IN ('done','failed') AND handoff.applied_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM pvp_scout_ocr_handoffs waiting
                WHERE waiting.message_id = handoff.message_id AND waiting.channel_id = handoff.channel_id
                  AND waiting.status IN ('pending','reading'))
            ORDER BY handoff.completed_at, handoff.message_id LIMIT ?
        `, [this.channelId, Number(limit)]);
        return rows || [];
    }

    async markApplied(job, applyStatus) {
        await this.db.query(`
            UPDATE pvp_scout_ocr_handoffs SET applied_at = UTC_TIMESTAMP(3), apply_status = ?
            WHERE ${KEY} AND status = ? AND applied_at IS NULL
        `, [applyStatus, ...jobKey(job), job.status]);
    }
}

module.exports = { ScoutOcrHandoffRequests, handoffCanHelp };
