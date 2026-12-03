import { jsonLdText } from '@kwetuly/shared';

// Structured data for search engines (schema.org JSON-LD). Only real data from the database goes
// in here: no made-up ratings, prices or availability.
// jsonLdText escapes <, >, & and line separators so user text cannot close the script tag.
export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} />;
}
