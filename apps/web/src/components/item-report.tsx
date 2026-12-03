'use client';

// "Report this item" on the item page (slice S13): opens a small form in place (no dialog, so focus
// stays in the page order). Signed-out visitors get a sign-in link. The database checks the rest.
import { useState, useTransition } from 'react';
import { marketText, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { reportItem } from '@/app/[lang]/market/[id]/actions';

export function ItemReport({ listingId, locale, signInHref, signInLabel }: { listingId: string; locale: string; signInHref: string | null; signInLabel: string }) {
  const t = marketText(locale);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<'sent' | ReportErrorCode | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" className="text-sm font-semibold text-muted underline hover:text-charcoal" onClick={() => setOpen(true)} aria-expanded={false}>
        {t.report}
      </button>
    );
  }
  const close = () => {
    setOpen(false);
    setResult(null);
    setReason('');
    setNote('');
  };
  if (signInHref || result === 'sign_in') {
    return (
      <div className="card space-y-3">
        <p>{t.reportErrors.sign_in}</p>
        <div className="flex flex-wrap gap-2">
          <a href={signInHref ?? `/${locale}/login`} className="btn">{signInLabel}</a>
          <button type="button" className="btn-outline" onClick={close}>{t.reportCancel}</button>
        </div>
      </div>
    );
  }
  if (result === 'sent') {
    return (
      <div className="card" role="status">
        <p className="font-semibold text-forest">{t.reportSent}</p>
      </div>
    );
  }
  return (
    <form
      className="card space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!reason) return setResult('reason');
        start(async () => {
          const res = await reportItem({ listingId, reason, note });
          setResult(res.ok ? 'sent' : res.error);
        });
      }}
    >
      <h2 className="font-semibold">{t.reportTitle}</h2>
      <p className="text-sm text-muted">{t.reportIntro} {t.reportAnonymous}</p>
      <fieldset className="space-y-2">
        <legend className="label">{t.reasonLabel}</legend>
        {reportReasons.map((r) => (
          <label key={r} className="flex items-start gap-2 text-sm">
            <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="mt-0.5 size-4 accent-forest" />
            {t.reasons[r]}
          </label>
        ))}
      </fieldset>
      <label className="block">
        <span className="label">{t.noteLabel}</span>
        <textarea className="field min-h-20" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {result && <p className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800" role="alert">{t.reportErrors[result]}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-outline" disabled={pending}>{t.reportSend}</button>
        <button type="button" className="text-sm font-semibold underline" onClick={close}>{t.reportCancel}</button>
      </div>
    </form>
  );
}
