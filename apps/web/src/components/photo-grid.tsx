'use client';

// Photos on public guide and business pages (slice S6): 3 columns, the first 6, "Show all n" for the
// rest, a full-screen viewer (swipe, keys, buttons in words, focus kept inside) and "Report". The
// cover opens the same viewer (QA M2). Each box gets its shape and colour from the media row before
// the picture loads, so nothing jumps. Grids load the thumbnails, the viewer the full photo. Media
// photos are loaded as they are (already small, and a removed one must not live on in the image
// optimiser); old business photos go through next/image. Old photos have no "Report", only a link
// to write to Kwetuly.
import Image from 'next/image';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { GALLERY_FIRST, coverGalleryText, fillText, photoAspect, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { reportPhoto } from '@/app/[lang]/reports/actions';
import type { ShownPhoto } from '@/lib/profile-media';

type Shared = {
  name: string;
  locale: string;
  /** Where "Sign in" goes; null when the visitor is signed in. */
  signInHref: string | null;
  signInLabel: string;
  /** Where "Write to Kwetuly" goes, for old photos. */
  contactHref: string;
};

export function PhotoGrid({ photos, ...shared }: Shared & { photos: ShownPhoto[] }) {
  const t = coverGalleryText(shared.locale);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const list = all ? photos : photos.slice(0, GALLERY_FIRST);

  return (
    <div>
      <ul className="grid grid-cols-3 items-start gap-1.5 sm:gap-2">
        {list.map((photo, i) => (
          <li key={photo.id ?? photo.url}>
            <button
              type="button"
              onClick={() => setOpen(i)}
              className="block w-full overflow-hidden rounded-[5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest"
              style={{ aspectRatio: String(photoAspect(photo.width, photo.height)), backgroundColor: photo.placeholder ?? 'var(--color-surface, #f3f1ec)' }}
            >
              <Image
                src={photo.thumbUrl}
                alt={fillText(t.photoAlt, { i: i + 1, name: shared.name })}
                width={photo.width ?? 400}
                height={photo.height ?? 300}
                sizes="(max-width: 640px) 33vw, 240px"
                unoptimized={!!photo.id}
                className="h-full w-full object-cover"
              />
            </button>
          </li>
        ))}
      </ul>
      {!all && photos.length > GALLERY_FIRST && (
        <button type="button" className="btn-outline mt-3" onClick={() => setAll(true)}>
          {fillText(t.showAll, { n: photos.length })}
        </button>
      )}
      {open != null && <Viewer photos={photos} start={open} {...shared} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The cover photo of the header: the thumbnail here, the full photo only in the viewer (QA N6); opens the viewer with "Report" (QA M2). */
export function CoverPhoto({ cover, alt, ...shared }: Shared & { cover: ShownPhoto; alt: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative block aspect-[2/1] w-full overflow-hidden rounded-[5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest sm:aspect-[3/1]"
        style={{ backgroundColor: cover.placeholder ?? 'var(--color-surface, #f3f1ec)' }}
      >
        <Image src={cover.thumbUrl} alt={alt} fill priority sizes="(max-width: 1024px) 100vw, 640px" unoptimized={!!cover.id} className="object-cover object-center" />
      </button>
      {open && <Viewer photos={[cover]} start={0} {...shared} onClose={() => setOpen(false)} />}
    </>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Viewer({ photos, start, onClose, ...shared }: Shared & { photos: ShownPhoto[]; start: number; onClose: () => void }) {
  const t = coverGalleryText(shared.locale);
  const [index, setIndex] = useState(start);
  const [reporting, setReporting] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const touch = useRef<number | null>(null);
  const photo = photos[index];
  const go = (step: number) => {
    setReporting(false);
    setIndex((i) => (i + step + photos.length) % photos.length);
  };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // QA M9: Escape closes the report form first, then the viewer.
        e.preventDefault();
        if (reporting) setReporting(false);
        else onClose();
      } else if (e.key === 'Tab' && dialogRef.current) {
        // QA M9: focus stays inside the viewer.
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      } else if (!reporting && e.key === 'ArrowLeft') go(-1);
      else if (!reporting && e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const outline = 'rounded-[5px] border border-white/60 px-3 py-1.5 text-sm hover:bg-white/10';
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={fillText(t.viewerLabel, { name: shared.name })}
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        const from = touch.current;
        const to = e.changedTouches[0]?.clientX;
        touch.current = null;
        if (from == null || to == null || reporting || photos.length < 2 || Math.abs(to - from) < 50) return;
        go(to < from ? 1 : -1);
      }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="text-sm" aria-live="polite">{fillText(t.position, { i: index + 1, n: photos.length })}</p>
        <div className="flex gap-2">
          {photo.id && !reporting && (
            <button type="button" className={outline} onClick={() => setReporting(true)}>
              {t.report}
            </button>
          )}
          <button ref={closeRef} type="button" className="rounded-[5px] bg-white px-3 py-1.5 text-sm font-semibold text-charcoal" onClick={onClose}>
            {t.close}
          </button>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- full photo, already sized by the upload system */}
        <img
          key={photo.url}
          src={photo.url}
          alt={fillText(t.photoAlt, { i: index + 1, name: shared.name })}
          width={photo.width ?? undefined}
          height={photo.height ?? undefined}
          className="max-h-full max-w-full object-contain"
          style={{ backgroundColor: photo.placeholder ?? undefined }}
        />
      </div>
      {!photo.id && (
        <p className="mx-auto max-w-lg px-4 pt-2 text-center text-sm text-white/80">
          {t.oldPhotoNote}{' '}
          <a href={shared.contactHref} className="font-semibold text-white underline">{t.contactUs}</a>
        </p>
      )}
      {reporting && photo.id ? (
        <ReportForm key={photo.id} photoId={photo.id} {...shared} onDone={() => setReporting(false)} />
      ) : (
        photos.length > 1 && (
          <div className="flex justify-center gap-3 px-4 py-4">
            <button type="button" className={outline} onClick={() => go(-1)}>{t.previous}</button>
            <button type="button" className={outline} onClick={() => go(1)}>{t.next}</button>
          </div>
        )
      )}
    </div>
  );
}

function ReportForm({ photoId, locale, signInHref, signInLabel, onDone }: Shared & { photoId: string; onDone: () => void }) {
  const t = coverGalleryText(locale);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<'sent' | ReportErrorCode | null>(null);
  const [pending, start] = useTransition();
  // Where "Sign in" goes when the page was opened signed in but the session has ended since (QA L5).
  const loginHref = signInHref ?? `/${locale}/login?next=${encodeURIComponent(typeof window === 'undefined' ? `/${locale}` : window.location.pathname)}`;

  const box = (children: ReactNode, extra = '') => <div className={`mx-auto w-full max-w-lg rounded-t-[5px] bg-white p-4 text-charcoal sm:mb-4 sm:rounded-[5px] ${extra}`}>{children}</div>;
  if (signInHref || result === 'sign_in') {
    return box(
      <>
        <p>{t.signIn}</p>
        <div className="mt-3 flex gap-2">
          <a href={loginHref} className="btn">{signInLabel}</a>
          <button type="button" className="btn-outline" onClick={onDone}>{t.cancel}</button>
        </div>
      </>,
    );
  }
  if (result === 'sent') {
    return box(
      <div role="status">
        <p className="font-semibold text-forest">{t.sent}</p>
        <button type="button" className="btn-outline mt-3" onClick={onDone}>{t.close}</button>
      </div>,
    );
  }
  return (
    <form
      className="mx-auto max-h-[60vh] w-full max-w-lg overflow-y-auto rounded-t-[5px] bg-white p-4 text-charcoal sm:mb-4 sm:rounded-[5px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (!reason) return setResult('reason');
        start(async () => {
          const res = await reportPhoto({ photoId, reason, note });
          setResult(res.ok ? 'sent' : res.error);
        });
      }}
    >
      <h2 className="font-semibold">{t.reportTitle}</h2>
      <p className="mt-1 text-sm text-muted">{t.reportIntro} {t.anonymous}</p>
      <fieldset className="mt-3 space-y-2">
        <legend className="label">{t.reasonLabel}</legend>
        {reportReasons.map((r) => (
          <label key={r} className="flex items-start gap-2 text-sm">
            <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="mt-0.5 size-4 accent-forest" />
            {t.reasons[r]}
          </label>
        ))}
      </fieldset>
      <label className="mt-3 block">
        <span className="label">{t.noteLabel}</span>
        <textarea className="field min-h-20" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {result && <p className="mt-2 rounded-[5px] bg-red-50 p-3 text-sm text-red-800" role="alert">{t.errors[result]}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" className="btn" disabled={pending}>{t.send}</button>
        <button type="button" className="btn-outline" onClick={onDone}>{t.cancel}</button>
      </div>
    </form>
  );
}
