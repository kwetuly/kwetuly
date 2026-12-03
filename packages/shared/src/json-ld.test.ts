import { describe, expect, it } from 'vitest';
import { jsonLdText } from './json-ld';

describe('jsonLdText', () => {
  it('cannot close the script tag', () => {
    const name = '</script><script src=//evil.example/x.js></script>';
    const out = jsonLdText({ '@type': 'Person', name });
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(out.toLowerCase()).not.toContain('</script>');
    expect(out).toContain('\\u003c/script\\u003e');
  });

  it('escapes &, U+2028 and U+2029', () => {
    const out = jsonLdText({ a: 'Tom & Jerry', b: 'x\u2028y\u2029z' });
    expect(out).not.toContain('&');
    expect(out).not.toContain('\u2028');
    expect(out).not.toContain('\u2029');
    expect(out).toContain('\\u0026');
    expect(out).toContain('\\u2028');
    expect(out).toContain('\\u2029');
  });

  it('parses back to the same data', () => {
    const x = [
      { '@context': 'https://schema.org', '@type': 'TouristTrip', name: '<b>Kili</b> & "Meru"', n: 3, ok: true, none: null },
      { text: 'line\u2028sep\u2029para', nested: { list: ['<', '>', '&', 'Habari'] } },
    ];
    expect(JSON.parse(jsonLdText(x))).toEqual(x);
  });
});
