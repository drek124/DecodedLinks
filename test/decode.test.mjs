// Run with: node --test test/
// Not loaded by the extension; it only exercises src/decode.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { domainToUnicode, domainToASCII } from 'node:url';
import { decodeUrl, punycodeDecode } from '../src/decode.js';

const enc = (s) => encodeURIComponent(s);

test('spec example: Arabic path', () => {
  assert.equal(
    decodeUrl('https://example.com/%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9'),
    'https://example.com/العربية',
  );
});

test('Persian, Hebrew, Chinese, Japanese, Korean, emoji', () => {
  for (const word of ['فارسی', 'עברית', '中文测试', '日本語のテスト', '한국어', 'ไทย', 'हिन्दी', '🎉❤️']) {
    assert.equal(decodeUrl(`https://example.com/${enc(word)}`), `https://example.com/${word}`);
  }
});

test('Persian ZWNJ is decoded (part of the word)', () => {
  const word = 'می\u200cخواهم';
  assert.equal(decodeUrl(`https://fa.wikipedia.org/wiki/${enc(word)}`), `https://fa.wikipedia.org/wiki/${word}`);
});

test('reserved / ASCII escapes are preserved byte-for-byte', () => {
  const url = 'https://ex.com/a%2Fb%3Fc%23d?q=%26x%3D1%25%20%2B%41%7e#f%2F';
  assert.equal(decodeUrl(url), url);
});

test('query string and fragment keep their structure', () => {
  const url = `https://ex.com/${enc('بحث')}?q=${enc('سلام دنیا')}&lang=fa&x=${enc('a&b=c')}#${enc('بخش')}`;
  assert.equal(decodeUrl(url), 'https://ex.com/بحث?q=سلام%20دنیا&lang=fa&x=a%26b%3Dc#بخش');
});

test('mixed raw + encoded, lowercase hex', () => {
  assert.equal(decodeUrl('https://ex.com/%d8%a7-x-%D8%A8'), 'https://ex.com/ا-x-ب');
});

test('invalid / partial / overlong sequences stay encoded', () => {
  assert.equal(decodeUrl('https://ex.com/%D8%A7%D8'), 'https://ex.com/ا%D8'); // truncated tail
  assert.equal(decodeUrl('https://ex.com/%D8%D8%A7'), 'https://ex.com/%D8ا'); // stray lead byte
  assert.equal(decodeUrl('https://ex.com/%C0%AF'), 'https://ex.com/%C0%AF'); // overlong "/"
  assert.equal(decodeUrl('https://ex.com/%ED%A0%80'), 'https://ex.com/%ED%A0%80'); // surrogate
  assert.equal(decodeUrl('https://ex.com/%F4%90%80%80'), 'https://ex.com/%F4%90%80%80'); // > U+10FFFF
  assert.equal(decodeUrl('https://ex.com/%ZZ%4'), 'https://ex.com/%ZZ%4');
  assert.equal(decodeUrl('https://ex.com/100%'), 'https://ex.com/100%');
});

test('invisible / spoofy characters stay encoded', () => {
  const cases = {
    '%E2%80%AE': 'RLO bidi override',
    '%E2%80%8F': 'RLM',
    '%E2%81%A6': 'LRI isolate',
    '%E2%80%8B': 'zero-width space',
    '%EF%BB%BF': 'BOM',
    '%C2%A0': 'NBSP',
    '%E3%80%80': 'ideographic space',
    '%E2%80%A8': 'line separator',
    '%C2%85': 'C1 control',
    '%C2%AD': 'soft hyphen',
    '%E3%85%A4': 'Hangul filler',
    '%EE%80%80': 'private use',
  };
  for (const [seq, name] of Object.entries(cases)) {
    assert.equal(decodeUrl(`https://ex.com/a${seq}b`), `https://ex.com/a${seq}b`, name);
  }
});

test('unsafe char in the middle of a run does not block neighbours', () => {
  assert.equal(decodeUrl('https://ex.com/%D8%A7%E2%80%AE%D8%A8'), 'https://ex.com/ا%E2%80%AEب');
});

test('punycode decoder matches Node for known IDNs', () => {
  for (const host of ['مثال.إختبار', '例子.测试', 'пример.рф', 'münchen.de', 'דוגמה.קום', 'ドメイン名例.jp']) {
    const ascii = domainToASCII(host);
    const decoded = ascii.split('.').map((l) => (l.startsWith('xn--') ? punycodeDecode(l.slice(4)) : l)).join('.');
    assert.equal(decoded, domainToUnicode(ascii), host);
  }
});

test('IDN hostnames become readable', () => {
  assert.equal(
    decodeUrl(`https://${domainToASCII('مثال.إختبار')}/${enc('صفحة')}`),
    'https://مثال.إختبار/صفحة',
  );
  assert.equal(decodeUrl(`https://${domainToASCII('例子.测试')}/`), 'https://例子.测试/');
  assert.equal(decodeUrl(`https://${domainToASCII('пример.рф')}/`), 'https://пример.рф/');
  assert.equal(decodeUrl(`https://${domainToASCII('münchen.de')}/`), 'https://münchen.de/');
  assert.equal(
    decodeUrl(`https://user:pw@${domainToASCII('موقع.com')}:8443/x`),
    'https://user:pw@موقع.com:8443/x',
  );
});

test('look-alike hostnames stay Punycode', () => {
  const applCyrillic = domainToASCII('аррӏе.com'); // all-Cyrillic under ASCII TLD
  assert.equal(decodeUrl(`https://${applCyrillic}/`), `https://${applCyrillic}/`);
  const mixed = domainToASCII('pаypal.com'); // Latin + Cyrillic а
  assert.equal(decodeUrl(`https://${mixed}/`), `https://${mixed}/`);
});

test('broken punycode label is left alone', () => {
  assert.equal(decodeUrl('https://xn--!!!.com/'), 'https://xn--!!!.com/');
  assert.equal(decodeUrl('https://xn--abc-.com/'), 'https://xn--abc-.com/');
});

test('non-http schemes: path decoded, nothing else touched', () => {
  assert.equal(decodeUrl(`file:///C:/docs/${enc('ملف')}.pdf`), 'file:///C:/docs/ملف.pdf');
  assert.equal(decodeUrl('chrome://settings/'), 'chrome://settings/');
  assert.equal(decodeUrl('about:blank'), 'about:blank');
});

test('plain ASCII URL is unchanged', () => {
  const url = 'https://www.example.com:8080/path/to?a=1&b=2#top';
  assert.equal(decodeUrl(url), url);
});

test('decoded output re-parses to the same URL', () => {
  const urls = [
    `https://ex.com/${enc('العربية')}/${enc('中文')}?q=${enc('日本語')}&r=%2F#${enc('עברית')}`,
    `https://${domainToASCII('مثال.إختبار')}/a%20b`,
  ];
  for (const url of urls) assert.equal(new URL(decodeUrl(url)).href, new URL(url).href);
});
