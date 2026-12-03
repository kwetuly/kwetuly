// Text for a <script type="application/ld+json"> tag (schema.org data for search engines).
// JSON.stringify alone is not safe inside a script tag: a guide, business or seller could put
// "</script><script ...>" in a name or description and close the tag early, so their script would
// run on our page (stored cross-site scripting). We swap <, > and & for their JSON \u escapes, and
// also U+2028 and U+2029, which some older JavaScript parsers treat as line breaks. The result is
// still valid JSON that parses back to exactly the same data.
export function jsonLdText(data: unknown): string {
  return (JSON.stringify(data) ?? 'null')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/[\u2028]/g, '\\u2028')
    .replace(/[\u2029]/g, '\\u2029');
}
