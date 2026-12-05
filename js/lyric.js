function parseLyric(lrc) {
    const offset = Number(lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] || 0) / 1000;
    const lines = new Map();

    for (const line of lrc.split(/\r?\n/)) {
        const timestamp = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
        const text = line.replace(timestamp, "").trim();
        for (const [, minutes, seconds, fraction] of line.matchAll(timestamp)) {
            const time = Math.max(0, Number(minutes) * 60 + Number(seconds) + Number("0." + (fraction || "0")) + offset);
            const previous = lines.get(time);
            lines.set(time, [previous, text].filter(Boolean).join("\n"));
        }
    }

    return Array.from(lines, ([time, text]) => ({ time, text })).sort((a, b) => a.time - b.time);
}
