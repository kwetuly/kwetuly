'use client';

// MediaField's document mode (slice S9, design section 9.2 "document"): many private files per guide
// in person_documents. Photos are redrawn in the browser (WebP, at most 2400 px, no location data);
// PDFs are sent as they are, after their first bytes say they really are a PDF (checked here, on the
// device only: the server and the database check the kind, title, date, path and that the file is
// there, not its bytes). Each file goes to the PRIVATE `verification` bucket ({user}/{id}.{ext}) with
// its own progress bar, then the server action adds the row. Nothing here is ever public: travellers
// only see the checks Kwetuly records. It sits outside the step's form (it saves itself).
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, FileText, Loader2 } from 'lucide-react';
import {
  DATED_GUIDE_DOCUMENT_KINDS,
  GUIDE_DOCUMENT_KINDS,
  UPLOAD_SPECS,
  checkDocumentInput,
  detectDocumentFileType,
  keptDocumentCount,
  fillText,
  guideDocumentsText,
  personDocumentPath,
  verificationText,
  type GuideDocumentKind,
  type LegacyUpload,
  type OwnGuideDocument,
} from '@kwetuly/shared';
import { createClient } from '@/lib/supabase/client';
import { DecodeError, encodeDocumentImage } from '@/lib/image-encode';
import { addMyDocument, withdrawMyDocument, type DocumentErrorCode } from '@/lib/documents';

export type DocumentFieldProps = {
  field: 'document';
  userId: string;
  locale: string;
  supabaseUrl: string;
  today: string;
  initial: OwnGuideDocument[];
  legacy?: LegacyUpload[];
};

type Item = {
  key: string;
  name: string;
  file: File;
  kind: GuideDocumentKind;
  title: string | null;
  validUntil: string | null;
  status: 'waiting' | 'preparing' | 'uploading' | 'finishing' | 'failed';
  /** The details (title or date) were refused: offer "Change the details", not "Try again". */
  fixable?: boolean;
  /** "Change the details" was pressed: the file stays here until it is sent with the new details. */
  fixing?: boolean;
  progress: number;
  error: string | null;
  id: string;
  prepared?: { blob: Blob; ext: string };
  stored: boolean;
};

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
let counter = 0;

/** POST to the Storage API with the person's own session, with progress. A file already stored counts as stored. */
function upload(url: string, token: string, apikey: string, blob: Blob, onProgress: (share: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', apikey);
    xhr.setRequestHeader('Content-Type', blob.type);
    xhr.setRequestHeader('x-upsert', 'false');
    // Private papers are never cached anywhere.
    xhr.setRequestHeader('cache-control', 'max-age=0');
    xhr.upload.onprogress = (event) => onProgress(event.total > 0 ? event.loaded / event.total : 0);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      if (/Duplicate|already exists/i.test(xhr.responseText)) return resolve();
      reject(new Error(xhr.status === 413 ? 'size' : 'upload'));
    };
    xhr.onerror = () => reject(new Error('upload'));
    xhr.send(blob);
  });
}

export function DocumentField({ userId, locale, supabaseUrl, today, initial, legacy = [] }: DocumentFieldProps) {
  const router = useRouter();
  const v = verificationText(locale);
  const g = guideDocumentsText(locale);
  const spec = UPLOAD_SPECS.document;
  const [documents, setDocuments] = useState(initial);
  const [items, setItems] = useState<Item[]>([]);
  const [consent, setConsent] = useState(false);
  const [kind, setKind] = useState<GuideDocumentKind>('identity');
  const [title, setTitle] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [dropping, setDropping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dated = (DATED_GUIDE_DOCUMENT_KINDS as readonly string[]).includes(kind);
  const busy = items.some((i) => i.status !== 'failed');
  // One counter for everything on its way: files added while others are still sending join the same
  // count ("3 of 5"), so two batches never show two different totals (QA N6).
  const tally = useRef({ done: 0, total: 0 });
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const addToBatch = (n: number) => {
    if (tally.current.done >= tally.current.total) tally.current = { done: 0, total: 0 };
    tally.current.total += n;
    setBatch({ ...tally.current });
  };
  const oneDone = () => {
    tally.current.done += 1;
    setBatch(tally.current.done >= tally.current.total ? null : { ...tally.current });
  };

  // Leaving the page while a file is on its way would stop it: ask first, for closing or reloading the
  // tab and for links inside the site.
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = g.leaveWarning;
    };
    const click = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.target === '_blank' || event.defaultPrevented) return;
      if (!window.confirm(g.leaveWarning)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', click, true);
    };
  }, [busy, g.leaveWarning]);

  const errorText = (code: DocumentErrorCode | string): string =>
    ({
      consent: v.errors.consent,
      title: v.errors.title,
      titleWords: g.titleWords,
      date: v.errors.date,
      datePast: v.errors.datePast,
      too_many: v.errors.tooMany,
      not_onboarded: v.errors.notOnboarded,
      type: v.errors.fileType,
      size: v.errors.fileSize,
      decode: g.decode,
      upload: v.errors.upload,
      file_missing: v.errors.upload,
    })[code] ?? v.errors.generic;

  const patch = (key: string, change: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));

  async function run(item: Item) {
    let { prepared, stored } = item;
    try {
      if (!prepared) {
        patch(item.key, { status: 'preparing', progress: 0, error: null });
        const head = new Uint8Array(await item.file.slice(0, 16).arrayBuffer());
        const real = detectDocumentFileType(head);
        if (real?.ext === 'pdf') {
          prepared = { blob: new Blob([item.file], { type: 'application/pdf' }), ext: 'pdf' };
        } else if (real && IMAGE_TYPES.has(real.contentType)) {
          const encoded = await encodeDocumentImage(item.file, spec);
          prepared = { blob: encoded.blob, ext: encoded.mime === 'image/webp' ? 'webp' : 'jpg' };
        } else {
          throw new Error('type');
        }
        if (prepared.blob.size > spec.maxBytes) throw new Error('size');
        patch(item.key, { prepared });
      }
      const path = personDocumentPath(userId, item.id, prepared.ext)!;
      if (!stored) {
        patch(item.key, { status: 'uploading', error: null });
        const supabase = createClient();
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error('upload');
        const url = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/verification/${path.split('/').map(encodeURIComponent).join('/')}`;
        await upload(url, token, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, prepared.blob, (share) => patch(item.key, { progress: Math.min(99, Math.round(share * 100)) }));
        stored = true;
        patch(item.key, { stored });
      }
      patch(item.key, { status: 'finishing', progress: 100 });
      const result = await addMyDocument({ id: item.id, kind: item.kind, title: item.title, validUntil: item.validUntil, ext: prepared.ext, consent: true });
      if (!result.ok) {
        // No row uses the file, so its owner may delete it; the next try uploads it again.
        await createClient().storage.from('verification').remove([path]).catch(() => undefined);
        patch(item.key, { stored: false });
        throw new Error(result.error);
      }
      setDocuments((list) => [result.document, ...list]);
      setItems((list) => list.filter((i) => i.key !== item.key));
      setMessage({ tone: 'ok', text: v.sent });
      router.refresh();
    } catch (error) {
      const code = error instanceof DecodeError ? 'decode' : error instanceof Error ? error.message : 'generic';
      const fixable = code === 'title' || code === 'titleWords' || code === 'date' || code === 'datePast' || code === 'kind';
      patch(item.key, { status: 'failed', error: errorText(code), fixable });
    }
  }

  /** "Change the details": the refused file's kind, title and date go back into the form; the file stays. */
  function fix(item: Item) {
    setKind(item.kind);
    setTitle(item.title ?? '');
    setValidUntil(item.validUntil ?? '');
    patch(item.key, { fixing: true });
    setMessage(null);
  }

  /** Sends the kept file again with what is in the form now. */
  function sendFixed(item: Item) {
    setMessage(null);
    if (!consent) return setMessage({ tone: 'error', text: v.errors.consent });
    const problem = checkDocumentInput({ kind, title, validUntil }, today);
    if (problem) return setMessage({ tone: 'error', text: errorText(problem) });
    const updated: Item = { ...item, kind, title: kind === 'other' ? title.trim() : null, validUntil: dated ? validUntil : null, status: 'waiting', error: null, fixable: false, fixing: false };
    patch(item.key, updated);
    addToBatch(1);
    void run(updated).then(oneDone);
  }

  function accept(files: File[]) {
    setMessage(null);
    if (!files.length) return;
    if (!consent) return setMessage({ tone: 'error', text: v.errors.consent });
    const problem = checkDocumentInput({ kind, title, validUntil }, today);
    if (problem) return setMessage({ tone: 'error', text: errorText(problem) });
    // The same count as the database cap: every row whose file is still kept, plus the files on their way.
    const open = keptDocumentCount(documents) + items.length;
    const picked = files.slice(0, Math.max(0, spec.maxCount - open));
    if (!picked.length) return setMessage({ tone: 'error', text: v.errors.tooMany });
    for (const file of picked) {
      if (file.size <= 0) return setMessage({ tone: 'error', text: v.errors.file });
      if (file.type && !spec.accept.includes(file.type)) return setMessage({ tone: 'error', text: v.errors.fileType });
    }
    const added: Item[] = picked.map((file) => ({
      key: `d${++counter}`,
      name: file.name || v.kinds[kind],
      file,
      kind,
      title: kind === 'other' ? title.trim() : null,
      validUntil: dated ? validUntil : null,
      status: 'waiting',
      progress: 0,
      error: null,
      id: crypto.randomUUID(),
      stored: false,
    }));
    setItems((list) => [...list, ...added]);
    // One file after another keeps mobile data light; each has its own progress bar.
    addToBatch(added.length);
    void (async () => {
      for (const item of added) {
        await run(item);
        oneDone();
      }
    })();
  }

  async function withdraw(doc: OwnGuideDocument) {
    if (!window.confirm(v.withdrawConfirm)) return;
    const result = await withdrawMyDocument(doc.id).catch(() => ({ ok: false }));
    if (!result.ok) return setMessage({ tone: 'error', text: v.errors.generic });
    setDocuments((list) => list.map((d) => (d.id === doc.id ? { ...d, review_state: 'withdrawn' } : d)));
    setMessage({ tone: 'ok', text: v.withdrawn });
    router.refresh();
  }

  const day = (value: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' }).format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value));
  const shown = documents.filter((d) => d.review_state !== 'withdrawn');
  const stateText = (item: Item) =>
    item.status === 'finishing' ? g.saving : item.status === 'uploading' ? fillText(g.states.uploading, { percent: item.progress }) : item.status === 'waiting' ? g.states.waiting : g.states.preparing;

  return (
    <section aria-labelledby="documents-title" className="card space-y-4">
      <h2 id="documents-title" className="text-xl font-bold">{g.title}</h2>
      <p className="text-sm text-muted">{g.intro}</p>
      <p className="text-sm font-semibold">{g.needed}</p>

      <div className="space-y-2 rounded-[5px] bg-surface p-3">
        <p className="text-sm text-muted">{v.noticeBody}</p>
        <Link href={`/${locale}/privacy`} className="text-sm font-semibold text-forest underline">{g.privacyLink}</Link>
        <label className="flex items-start gap-3 font-semibold">
          <input type="checkbox" className="mt-1 size-5 shrink-0 accent-forest" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{v.noticeAgree}</span>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="label">{g.kindLabel}</span>
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as GuideDocumentKind)}>
            {GUIDE_DOCUMENT_KINDS.map((k) => <option key={k} value={k}>{v.kinds[k]}</option>)}
          </select>
          <span className="mt-1 block text-xs text-muted">{v.kindHints[kind]}</span>
        </label>
        {kind === 'other' && (
          <label className="block">
            <span className="label">{v.titleLabel}</span>
            <input className="field" value={title} maxLength={80} placeholder={v.titleHint} onChange={(e) => setTitle(e.target.value)} />
            <span className="mt-1 block text-xs text-muted">{g.titlePublic}</span>
          </label>
        )}
        {dated && (
          <label className="block">
            <span className="label">{v.validUntilLabel}</span>
            <input className="field" type="date" min={today} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            <span className="mt-1 block text-xs text-muted">{v.dateHint}</span>
          </label>
        )}
      </div>

      <div
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDropping(false);
          accept([...event.dataTransfer.files]);
        }}
        className={`flex flex-col items-center gap-3 rounded-[5px] border-2 border-dashed p-5 text-center ${dropping ? 'border-forest bg-mint' : 'border-line'}`}
      >
        <button type="button" className="btn-outline" onClick={() => inputRef.current?.click()}>
          <FileText className="size-5" aria-hidden /> {g.choose}
        </button>
        <p className="text-sm text-muted">{g.dropHere}</p>
        <p className="text-xs text-muted">{g.typesHint}</p>
        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          multiple
          accept={spec.accept.join(',')}
          onChange={(event) => {
            accept([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
      </div>

      {/* One calm status line for the whole batch; the per-file lines are not read out one by one. */}
      <p aria-live="polite" className={batch ? 'text-sm font-semibold' : 'sr-only'}>
        {batch ? fillText(g.sendingApp, { done: Math.min(batch.done + 1, batch.total), total: batch.total }) : ''}
      </p>
      {items.length > 0 && (
        <ul className="space-y-3" aria-label={g.title}>
          {items.map((item) => (
            <li key={item.key} className="flex items-center gap-3 rounded-[5px] border border-line p-3">
              <FileText className="size-6 shrink-0 text-leaf-dark" aria-hidden />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-semibold">{item.title ? `${v.kinds[item.kind]}: ${item.title}` : v.kinds[item.kind]} · {item.name}</p>
                <p className="flex items-center gap-1.5 text-sm text-muted">
                  {item.status !== 'failed' && item.status !== 'waiting' && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {item.status === 'failed' ? <span className="text-red-700" role="alert">{g.failed}. {item.error}</span> : stateText(item)}
                </p>
                <div role="progressbar" aria-label={item.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.progress} className="h-2 overflow-hidden rounded-[5px] bg-line">
                  <div className={`h-full rounded-[5px] ${item.status === 'failed' ? 'bg-red-700' : 'bg-leaf'}`} style={{ width: `${item.progress}%` }} />
                </div>
              </div>
              {item.status === 'failed' && (
                <div className="flex shrink-0 flex-col gap-1 text-sm">
                  {item.fixing ? (
                    <>
                      <span className="text-muted">{g.fixHint}</span>
                      <button type="button" className="font-semibold text-forest underline" onClick={() => sendFixed(item)}>{g.sendFixed}</button>
                    </>
                  ) : item.fixable ? (
                    <button type="button" className="font-semibold text-forest underline" onClick={() => fix(item)}>{g.fixDetails}</button>
                  ) : (
                    <button type="button" className="font-semibold text-forest underline" onClick={() => void run(item)}>{g.retry}</button>
                  )}
                  <button type="button" className="font-semibold text-muted underline" onClick={() => setItems((list) => list.filter((i) => i.key !== item.key))}>{g.cancel}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <p aria-live="polite" role={message?.tone === 'error' ? 'alert' : undefined} className={message ? (message.tone === 'error' ? 'text-sm text-red-700' : 'flex items-center gap-1.5 text-sm font-semibold text-forest') : 'sr-only'}>
        {message?.tone === 'ok' && <CheckCircle2 className="size-4" aria-hidden />}
        {message?.text ?? ''}
      </p>

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-bold">{g.mine}</h3>
        {shown.length === 0 && legacy.length === 0 && <p className="text-sm text-muted">{g.empty}</p>}
        <ul className="space-y-2">
          {shown.map((doc) => (
            <li key={doc.id} className={`space-y-1 rounded-[5px] p-3 text-sm ${doc.review_state === 'accepted' ? 'bg-mint text-forest' : doc.review_state === 'rejected' ? 'bg-red-50 text-red-800' : 'bg-surface'}`}>
              <p className="font-bold">{doc.title ? `${v.kinds[doc.kind]}: ${doc.title}` : v.kinds[doc.kind]}</p>
              <p className="font-semibold">{v.states[doc.review_state]}</p>
              <p>
                {fillText(v.sentOn, { date: day(doc.uploaded_at) })}
                {doc.stated_valid_until && ` · ${fillText(v.validUntil, { date: day(doc.stated_valid_until) })}`}
              </p>
              {doc.review_state === 'rejected' && doc.review_reason && <p>{v.reasons[doc.review_reason]}</p>}
              {doc.review_state === 'waiting' && (
                <button type="button" className="font-semibold text-forest underline" onClick={() => void withdraw(doc)}>{v.withdraw}</button>
              )}
            </li>
          ))}
        </ul>
        {legacy.length > 0 && (
          <>
            <h3 className="pt-2 text-sm font-semibold text-muted">{g.earlierTitle}</h3>
            <ul className="space-y-2">
              {legacy.map((l) => (
                <li key={l.kind} className={`rounded-[5px] p-3 text-sm ${l.checked ? 'bg-mint text-forest' : 'bg-surface'}`}>
                  <span className="font-bold">{v.kinds[l.kind]}</span> · {l.checked ? g.earlierChecked : g.earlierWaiting}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p className="text-xs text-muted">{g.savedNote}</p>
    </section>
  );
}
