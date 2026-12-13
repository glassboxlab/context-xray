/**
 * Token estimation for transcript text.
 *
 * Transcripts store text, not token counts, so every per-item number in a
 * report is an estimate. The rule of thumb is ~4 characters per token for
 * English and code, and ~1.7 characters per token for CJK scripts. Where a
 * transcript records real API usage, the analyzer reports those measured
 * numbers alongside these estimates.
 */

// Images and PDFs are stored base64-encoded. Counting their characters would
// turn one screenshot into ~100k "tokens"; the API bills an image by its pixel
// size instead (about 1.6k tokens for a typical screenshot).
export const IMAGE_TOKENS = 1600;

function isWideChar(code) {
  return (
    (code >= 0x3040 && code <= 0x30ff) || // Hiragana, Katakana
    (code >= 0x3400 && code <= 0x4dbf) || // CJK Extension A
    (code >= 0x4e00 && code <= 0x9fff) || // CJK Unified Ideographs
    (code >= 0xac00 && code <= 0xd7af) || // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK compatibility ideographs
    (code >= 0xff00 && code <= 0xffef) //    full-width forms
  );
}

/** Estimated token count of a string (or of any value, via its JSON form). */
export function estimateTokens(text) {
  if (text === null || text === undefined || text === '') return 0;
  let str = text;
  if (typeof str !== 'string') {
    try {
      str = JSON.stringify(text) ?? '';
    } catch {
      return 0;
    }
  }
  if (!str) return 0;
  let wide = 0;
  for (let i = 0; i < str.length; i++) {
    if (isWideChar(str.charCodeAt(i))) wide++;
  }
  return Math.max(1, Math.round((str.length - wide) / 4 + wide / 1.7));
}
