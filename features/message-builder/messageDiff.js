'use strict';
function matchingBlocks(oldLines, newLines) {
    const positions = new Map();
    for (let index = 0; index < newLines.length; index++) {
        const indexes = positions.get(newLines[index]) || [];
        indexes.push(index);
        positions.set(newLines[index], indexes);
    }
    if (newLines.length >= 200) {
        const popularityLimit = Math.floor(newLines.length / 100) + 1;
        for (const [line, indexes] of positions) if (indexes.length > popularityLimit) positions.delete(line);
    }
    const queue = [[0, oldLines.length, 0, newLines.length]];
    const matches = [];
    while (queue.length) {
        const [oldStart, oldEnd, newStart, newEnd] = queue.pop();
        let bestOld = oldStart, bestNew = newStart, bestLength = 0;
        let previousLengths = new Map();
        for (let oldIndex = oldStart; oldIndex < oldEnd; oldIndex++) {
            const lengths = new Map();
            for (const newIndex of positions.get(oldLines[oldIndex]) || []) {
                if (newIndex < newStart) continue;
                if (newIndex >= newEnd) break;
                const length = (previousLengths.get(newIndex - 1) || 0) + 1;
                lengths.set(newIndex, length);
                if (length > bestLength) {
                    bestOld = oldIndex - length + 1;
                    bestNew = newIndex - length + 1;
                    bestLength = length;
                }
            }
            previousLengths = lengths;
        }
        while (bestOld > oldStart && bestNew > newStart && oldLines[bestOld - 1] === newLines[bestNew - 1]) {
            bestOld--; bestNew--; bestLength++;
        }
        while (bestOld + bestLength < oldEnd && bestNew + bestLength < newEnd &&
            oldLines[bestOld + bestLength] === newLines[bestNew + bestLength]) bestLength++;
        if (!bestLength) continue;
        matches.push([bestOld, bestNew, bestLength]);
        if (oldStart < bestOld && newStart < bestNew) queue.push([oldStart, bestOld, newStart, bestNew]);
        if (bestOld + bestLength < oldEnd && bestNew + bestLength < newEnd) {
            queue.push([bestOld + bestLength, oldEnd, bestNew + bestLength, newEnd]);
        }
    }
    matches.sort((first, second) => first[0] - second[0] || first[1] - second[1]);
    const merged = [];
    for (const block of matches) {
        const previous = merged.at(-1);
        if (previous && previous[0] + previous[2] === block[0] && previous[1] + previous[2] === block[1]) previous[2] += block[2];
        else merged.push(block);
    }
    merged.push([oldLines.length, newLines.length, 0]);
    return merged;
}

function formatDiffLine(prefix, line) {
    if (line !== '') return prefix + ' ' + line;
    if (prefix === '+') return '+ *[ADDED EMPTY LINE]*';
    if (prefix === '-') return '- *[REMOVED EMPTY LINE]*';
    return '  ';
}

function buildDiffLines(oldContent, newContent, compact = false) {
    const oldLines = (String(oldContent).trimEnd() + '\n').split('\n');
    const newLines = (String(newContent).trimEnd() + '\n').split('\n');
    oldLines.pop(); newLines.pop();
    const lines = [];
    let oldPosition = 0, newPosition = 0;
    for (const [oldStart, newStart, length] of matchingBlocks(oldLines, newLines)) {
        for (const line of oldLines.slice(oldPosition, oldStart)) lines.push(formatDiffLine('-', line));
        for (const line of newLines.slice(newPosition, newStart)) lines.push(formatDiffLine('+', line));
        if (length) {
            if (compact && length > 2) lines.push('  ... (' + length + ' unchanged lines) ...');
            else for (const line of oldLines.slice(oldStart, oldStart + length)) lines.push(formatDiffLine(' ', line));
        }
        oldPosition = oldStart + length;
        newPosition = newStart + length;
    }
    return lines;
}

function formatMessageDiff(oldContent, newContent) {
    let result = buildDiffLines(oldContent, newContent).join('\n');
    if (result.length > 1000) {
        result = buildDiffLines(oldContent, newContent, true).join('\n').slice(0, 980) + '\n... [Truncated due to length]';
    }
    return '```diff\n' + (result || '  No text changes') + '\n```';
}


module.exports = { matchingBlocks, buildDiffLines, formatMessageDiff };
