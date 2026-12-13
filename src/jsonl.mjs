import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

const CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * Streams a JSONL file line by line and calls `onRecord(record, lineNo)` for
 * each line that parses as a JSON object.
 *
 * The file is read in fixed-size chunks, so memory use does not grow with the
 * file (a whole 500 MB transcript would not fit in one JavaScript string).
 * Blank lines are ignored; lines that are not valid JSON (for example a last
 * line cut off while the agent was still writing) are counted and skipped.
 *
 * Returns { lines, records, malformed }.
 */
export function readJsonl(filePath, onRecord) {
  const stats = { lines: 0, records: 0, malformed: 0 };
  const fd = fs.openSync(filePath, 'r');
  const decoder = new StringDecoder('utf8');
  const buf = Buffer.allocUnsafe(CHUNK_BYTES);
  let pending = '';

  const handleLine = (line) => {
    stats.lines++;
    const trimmed = line.trim();
    if (!trimmed) return;
    let rec;
    try {
      rec = JSON.parse(trimmed.charCodeAt(0) === 0xfeff ? trimmed.slice(1) : trimmed);
    } catch {
      stats.malformed++;
      return;
    }
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
      stats.malformed++;
      return;
    }
    stats.records++;
    onRecord(rec, stats.lines);
  };

  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, CHUNK_BYTES, null)) > 0) {
      pending += decoder.write(buf.subarray(0, bytesRead));
      let start = 0;
      let nl;
      while ((nl = pending.indexOf('\n', start)) !== -1) {
        handleLine(pending.slice(start, nl));
        start = nl + 1;
      }
      pending = pending.slice(start);
    }
    pending += decoder.end();
    if (pending) handleLine(pending);
  } finally {
    fs.closeSync(fd);
  }
  return stats;
}

/** Reads the first `max` records of a JSONL file (used to sniff its format). */
export function peekJsonl(filePath, max = 40) {
  const out = [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const lines = buf.subarray(0, n).toString('utf8').split('\n');
    // The last piece may be cut mid-line; only use complete lines unless it is the whole file.
    const complete = n < buf.length ? lines : lines.slice(0, -1);
    for (const line of complete) {
      if (out.length >= max) break;
      try {
        const rec = JSON.parse(line.trim());
        if (rec && typeof rec === 'object') out.push(rec);
      } catch {
        // ignore
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return out;
}
