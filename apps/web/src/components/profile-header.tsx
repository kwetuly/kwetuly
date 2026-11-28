// Header of public guide and business pages (slice S6, design section 5.1): a 3:1 cover on wider
// screens and a 2:1 centred crop of the same photo on phones, the avatar over the bottom-left edge,
// the name, the kind line, languages and, below, whatever the page passes in (the sample label and
// the trust pills from the existing guide-checks component, unchanged). Without a cover the header
// starts with the avatar and name, as before. Then the anchor tabs (About, Photos, Reviews...): one
// server-rendered page, no extra requests; a tab with no content is left out by the page.
import Image from 'next/image';
import type { ReactNode } from 'react';
import type { ShownPhoto } from '@/lib/profile-media';

export function ProfileHeader({
  cover,
  coverAlt,
  avatar,
  name,
  kindLine,
  languages,
  children,
}: {
  cover: ShownPhoto | null;
  coverAlt: string;
  avatar: ReactNode;
  name: string;
  kindLine?: string | null;
  languages?: string | null;
  children?: ReactNode;
}) {
  return (
    <header>
      {cover && (
        <div
          className="relative aspect-[2/1] w-full overflow-hidden rounded-[5px] sm:aspect-[3/1]"
          style={{ backgroundColor: cover.placeholder ?? 'var(--color-surface, #f3f1ec)' }}
        >
          <Image
            src={cover.url}
            alt={coverAlt}
            fill
            priority
            sizes="(max-width: 1024px) 100vw, 640px"
            className="object-cover object-center"
          />
        </div>
      )}
      <div className={`flex gap-5 ${cover ? 'relative -mt-10 px-3 sm:-mt-14 sm:px-4' : ''}`}>
        <div className={cover ? 'shrink-0 rounded-[5px] bg-white p-1 shadow-sm' : 'shrink-0'}>{avatar}</div>
        <div className={`min-w-0 ${cover ? 'pt-12 sm:pt-16' : ''}`}>
          <h1 className="text-3xl font-bold">{name}</h1>
          {kindLine && <p className="mt-1 text-sm font-semibold text-leaf-dark">{kindLine}</p>}
          {languages && <p className="mt-1 text-sm text-muted">{languages}</p>}
          {children}
        </div>
      </div>
    </header>
  );
}

export function ProfileTabs({ label, tabs }: { label: string; tabs: { id: string; label: string }[] }) {
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={label} className="sticky top-16 z-30 -mx-4 mt-6 border-b border-line bg-white/95 px-4 backdrop-blur">
      <ul className="flex gap-1 overflow-x-auto">
        {tabs.map((tab) => (
          <li key={tab.id}>
            <a href={`#${tab.id}`} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-[5px] px-3 text-sm font-semibold hover:bg-mint hover:text-forest">
              {tab.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
