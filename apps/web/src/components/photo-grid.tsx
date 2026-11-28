'use client';

// Photos on public guide and business pages (slice S6): 3 columns, the first 6, "Show all n" for the
// rest, a full-screen viewer (swipe, keys, buttons in words) and "Report". Each box gets its shape and
// colour from the media row before the picture loads, so nothing jumps. Grids load the thumbnails;
// the viewer loads the full photo. Old business photos not copied yet have no "Report".
import Image from 'next/image';
import { useEffect, useRef, useState, useTransition } from 'react';
import { GALLERY_FIRST, coverGalleryText, fillText, photoAspect, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { reportPhoto } from '@/app/[lang]/reports/actions';
import type { ShownPhoto } from '@/lib/profile-media';

type Props = {
  photos: ShownPhoto[];
  name: string;
  locale: string;
  /** Where "Sign in" goes; null when the visitor is signed in. */
  signInHref: string | null;
  signInLabel: string;
};

export function PhotoGrid({ photos, name, locale, signInHref, signInLabel }: Props) {
  const t = coverGalleryText(locale);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const list = all ? photos : photos.slice(0, GALLERY_FIRST);
  if (photos.length === 0) return null;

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
                alt={fillText(t.photoAlt, { i: i + 1, name })}
                width={photo.width ?? 400}
                height={photo.height ?? 300}
                sizes="(max-width: 640px) 33vw, 240px"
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
      {open != null && <Viewer photos={photos} start={open} name={name} locale={locale} signInHref={signInHref} signInLabel={signInLabel} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Viewer({ photos, start, name, locale, signInHref, signInLabel, onClose }: Props & { start: number; onClose: () => void }) {
  const t = coverGalleryText(locale);
  const [index, setIndex] = useState(start);
  const [reporting, setReporting] = useState(false);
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
      if (e.key === 'Escape') onClose();
      else if (!reporting && e.key === 'ArrowLeft') go(-1);
      else if (!reporting && e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={fillText(t.viewerLabel, { name })}
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
      onTouchEnd={(e) => {
        const from = touch.current;
        const to = e.changedTouches[0]?.clientX;
        touch.current = null;
        if (from == null || to == null || reporting || Math.abs(to - from) < 50) return;
        go(to < from ? 1 : -1);
      }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="text-sm" aria-live="polite">{fillText(t.position, { i: index + 1, n: photos.length })}</p>
        <div className="flex gap-2">
          {photo.id && !reporting && (
            <button type="button" className="rounded-[5px] border border-white/60 px-3 py-1.5 text-sm hover:bg-white/10" onClick={() => setReporting(true)}>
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
          alt={fillText(t.photoAlt, { i: index + 1, name })}
          width={photo.width ?? undefined}
          height={photo.height ?? undefined}
          className="max-h-full max-w-full object-contain"
          style={{ backgroundColor: photo.placeholder ?? undefined }}
        />
      </div>
      {reporting && photo.id ? (
        <ReportForm key={photo.id} photoId={photo.id} locale={locale} signInHref={signInHref} signInLabel={signInLabel} onDone={() => setReporting(false)} />
      ) : (
        photos.length > 1 && (
          <div className="flex justify-center gap-3 px-4 py-4">
            <button type="button" className="rounded-[5px] border border-white/60 px-4 py-2 text-sm hover:bg-white/10" onClick={() => go(-1)}>
              {t.previous}
            </button>
            <button type="button" className="rounded-[5px] border border-white/60 px-4 py-2 text-sm hover:bg-white/10" onClick={() => go(1)}>
              {t.next}
            </button>
          </div>
        )
      )}
    </div>
  );
}

function ReportForm({ photoId, locale, signInHref, signInLabel, onDone }: { photoId: string; locale: string; signInHref: string | null; signInLabel: string; onDone: () => void }) {
  const t = coverGalleryText(locale);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<'sent' | ReportErrorCode | null>(null);
  const [pending, start] = useTransition();

  const box = 'mx-auto w-full max-w-lg rounded-t-[5px] bg-white p-4 text-charcoal sm:mb-4 sm:rounded-[5px]';
  if (signInHref) {
    return (
      <div className={box}>
        <p>{t.signIn}</p>
        <div className="mt-3 flex gap-2">
          <a href={signInHref} className="btn">{signInLabel}</a>
          <button type="button" className="btn-outline" onClick={onDone}>{t.cancel}</button>
        </div>
      </div>
    );
  }
  if (result === 'sent') {
    return (
      <div className={box} role="status">
        <p className="font-semibold text-forest">{t.sent}</p>
        <button type="button" className="btn-outline mt-3" onClick={onDone}>{t.close}</button>
      </div>
    );
  }
  return (
    <form
      className={`${box} max-h-[60vh] overflow-y-auto`}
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
      <p className="mt-1 text-sm text-muted">{t.reportIntro}</p>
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
