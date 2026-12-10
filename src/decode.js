/**
 * Safe, display-oriented URL decoding.
 *
 * Rules:
 *  - Only percent-encoded UTF-8 sequences that decode to a visible, non-ASCII
 *    character are turned back into that character.
 *  - Every encoded ASCII byte (%2F, %3F, %23, %26, %3D, %25, %20, %41, ...) is
 *    left exactly as written, so the URL's structure and meaning never change.
 *  - Invalid, truncated or overlong UTF-8 sequences are left encoded.
 *  - Invisible / spoofable code points (bidi controls, zero-width chars other than
 *    ZWNJ/ZWJ, whitespace, control chars, unassigned, private use) stay encoded.
 *  - Punycode hostnames (xn--) are shown in Unicode only when the label is
 *    clean and not a likely look-alike of a Latin domain.
 */

const HEX_RUN = /(?:%[0-9A-Fa-f]{2})+/g;

// Categories that never get decoded: controls, format chars, surrogates,
// private use, unassigned, and all space/separator characters.
const UNSAFE_CATEGORY = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Z}]/u;

// Format chars that are real parts of words in Persian, Arabic, Indic scripts, emoji.
const ALLOWED_FORMAT = new Set([0x200c /* ZWNJ */, 0x200d /* ZWJ */]);

// Blank-looking characters that aren't in the categories above.
const BLANK_LOOKALIKES = new Set([
  0x034f, // combining grapheme joiner
  0x115f, 0x1160, 0x3164, 0xffa0, // Hangul fillers
  0x17b4, 0x17b5, // Khmer inherent vowels
  0x180b, 0x180c, 0x180d, 0x180f, // Mongolian free variation selectors
  0x2800, // braille blank
  0xfffc, 0xfffd, // object replacement / replacement character
]);

export function isSafeToDecode(cp) {
  if (cp < 0x80) return false; // ASCII always stays as written.
  if (BLANK_LOOKALIKES.has(cp)) return false;
  if (ALLOWED_FORMAT.has(cp)) return true;
  return !UNSAFE_CATEGORY.test(String.fromCodePoint(cp));
}

/**
 * Reads one UTF-8 sequence from bytes[i]. Returns { cp, len } or null if invalid.
 * Rejects overlongs, surrogates and anything above U+10FFFF (RFC 3629).
 */
function readUtf8(bytes, i) {
  const b0 = bytes[i];
  let len, cp, min;
  if (b0 < 0x80) return { cp: b0, len: 1 };
  if (b0 >= 0xc2 && b0 <= 0xdf) { len = 2; cp = b0 & 0x1f; min = 0x80; }
  else if (b0 >= 0xe0 && b0 <= 0xef) { len = 3; cp = b0 & 0x0f; min = 0x800; }
  else if (b0 >= 0xf0 && b0 <= 0xf4) { len = 4; cp = b0 & 0x07; min = 0x10000; }
  else return null;

  if (i + len > bytes.length) return null;
  for (let k = 1; k < len; k++) {
    const b = bytes[i + k];
    if ((b & 0xc0) !== 0x80) return null;
    cp = (cp << 6) | (b & 0x3f);
  }
  if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
  return { cp, len };
}

/** Decodes one run of consecutive %XX escapes, keeping anything unsafe verbatim. */
function decodeRun(run) {
  const bytes = [];
  for (let p = 0; p < run.length; p += 3) bytes.push(parseInt(run.substr(p + 1, 2), 16));

  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const seq = readUtf8(bytes, i);
    if (seq && seq.len > 1 && isSafeToDecode(seq.cp)) {
      out += String.fromCodePoint(seq.cp);
      i += seq.len;
    } else {
      // Keep the original escape text (preserves hex case, too). For an invalid
      // sequence only skip the lead byte so a valid sequence after it still decodes.
      const keep = seq ? seq.len : 1;
      out += run.slice(i * 3, (i + keep) * 3);
      i += keep;
    }
  }
  return out;
}

/** Percent-decodes non-ASCII UTF-8 sequences in any string; never touches ASCII escapes. */
export function decodePercentUnicode(str) {
  return str.replace(HEX_RUN, decodeRun);
}

// ---------------------------------------------------------------- Punycode (RFC 3492)

const BASE = 36, T_MIN = 1, T_MAX = 26, SKEW = 38, DAMP = 700;
const INITIAL_BIAS = 72, INITIAL_N = 128, MAX_INT = 0x7fffffff;

function adapt(delta, numPoints, firstTime) {
  delta = firstTime ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / numPoints);
  let k = 0;
  while (delta > ((BASE - T_MIN) * T_MAX) >> 1) {
    delta = Math.floor(delta / (BASE - T_MIN));
    k += BASE;
  }
  return Math.floor(k + ((BASE - T_MIN + 1) * delta) / (delta + SKEW));
}

function digitValue(c) {
  if (c >= 0x30 && c <= 0x39) return c - 22; // 0-9 -> 26-35
  if (c >= 0x41 && c <= 0x5a) return c - 0x41; // A-Z -> 0-25
  if (c >= 0x61 && c <= 0x7a) return c - 0x61; // a-z -> 0-25
  return BASE;
}

/** Decodes a Punycode string (without the "xn--" prefix). Throws on bad input. */
export function punycodeDecode(input) {
  const output = [];
  const basicEnd = Math.max(input.lastIndexOf('-'), 0);
  for (let j = 0; j < basicEnd; j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) throw new RangeError('non-basic code point');
    output.push(c);
  }

  let n = INITIAL_N, bias = INITIAL_BIAS, i = 0;
  for (let idx = basicEnd > 0 ? basicEnd + 1 : 0; idx < input.length; ) {
    const oldI = i;
    for (let w = 1, k = BASE; ; k += BASE) {
      if (idx >= input.length) throw new RangeError('truncated input');
      const digit = digitValue(input.charCodeAt(idx++));
      if (digit >= BASE || digit > Math.floor((MAX_INT - i) / w)) throw new RangeError('bad digit/overflow');
      i += digit * w;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      if (w > Math.floor(MAX_INT / (BASE - t))) throw new RangeError('overflow');
      w *= BASE - t;
    }
    const size = output.length + 1;
    bias = adapt(i - oldI, size, oldI === 0);
    if (Math.floor(i / size) > MAX_INT - n) throw new RangeError('overflow');
    n += Math.floor(i / size);
    i %= size;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new RangeError('invalid code point');
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

// ---------------------------------------------------------------- hostnames

// Scripts with letters that commonly impersonate Latin ones (а/a, о/o, ο/o, ...).
const LATIN_LOOKALIKE_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u;
const LATIN_LETTER = /\p{Script=Latin}/u;
const LABEL_CHARS = /^[\p{L}\p{M}\p{N}-]+$/u;

function decodeLabel(label, asciiTld) {
  if (!/^xn--/i.test(label)) return label;
  let uni;
  try {
    uni = punycodeDecode(label.slice(4));
  } catch {
    return label;
  }
  if (!uni || !LABEL_CHARS.test(uni) || !/[^\x00-\x7f]/.test(uni)) return label;
  for (const ch of uni) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x80 && (!isSafeToDecode(cp) || ALLOWED_FORMAT.has(cp))) return label;
  }
  if (LATIN_LOOKALIKE_SCRIPT.test(uni)) {
    // Mixed with Latin (pаypal) or posing under an ASCII TLD (аррӏе.com): keep Punycode.
    if (LATIN_LETTER.test(uni) || asciiTld) return label;
  }
  return uni;
}

function decodeHost(host) {
  if (!/(^|\.)xn--/i.test(host)) return host;
  const labels = host.split('.');
  const tld = labels[labels.length - 1] || labels[labels.length - 2] || '';
  const asciiTld = !/^xn--/i.test(tld);
  return labels.map((l) => decodeLabel(l, asciiTld)).join('.');
}

const AUTHORITY_URL = /^((?:https?|wss?|ftp):\/\/)([^/?#]*)(.*)$/is;

/** Decodes the punycode host of a special-scheme URL, leaving userinfo and port alone. */
export function decodeHostname(url) {
  const m = AUTHORITY_URL.exec(url);
  if (!m) return url;
  const [, scheme, authority, rest] = m;
  const at = authority.lastIndexOf('@');
  const userinfo = authority.slice(0, at + 1);
  const hostPort = authority.slice(at + 1);
  if (hostPort.startsWith('[')) return url; // IPv6 literal
  const portMatch = /:\d*$/.exec(hostPort);
  const host = portMatch ? hostPort.slice(0, portMatch.index) : hostPort;
  const port = portMatch ? portMatch[0] : '';
  return scheme + userinfo + decodeHost(host) + port + rest;
}

/** Full pipeline: readable host + readable path/query/fragment. */
export function decodeUrl(url) {
  if (typeof url !== 'string' || url === '') return url;
  return decodePercentUnicode(decodeHostname(url));
}
