// Strip credentials and Discord webhook tokens from diagnostic messages.
'use strict';

function redactDiagnostic(value, secrets = []) {
    let text = String(value);
    for (const secret of secrets.filter(secret => typeof secret === 'string' && secret.length >= 4)) {
        text = text.split(secret).join('[redacted]');
    }
    return text
        .replace(/(\/interactions\/\d+\/)[^/\s?]+/giu, '$1[redacted]')
        .replace(/(\/webhooks\/\d+\/)[^/\s?]+/giu, '$1[redacted]')
        // Only token-shaped values follow Bot or Bearer here; ordinary words such as "bot RSS" stay readable.
        .replace(/\b(Bot|Bearer)\s+[\w.~+/=-]{20,}/giu, '$1 [redacted]')
        .replace(/((?:password|token|secret|authorization)\s*[=:]\s*)[^\s,;]+/giu, '$1[redacted]')
        .replace(/(mysql(?:s)?:\/\/)[^@\s]+@/giu, '$1[redacted]@');
}

module.exports = { redactDiagnostic };
