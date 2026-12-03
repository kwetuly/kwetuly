'use client';

// "Ask the seller" on the item page (slice S13). useActionState keeps what the traveller typed when
// something goes wrong; on success the question box empties and a thank-you line shows.
import { useActionState } from 'react';
import { fillText, limitTexts, marketText } from '@kwetuly/shared';
import { askSeller, type AskState } from '@/app/[lang]/market/[id]/actions';
import { SubmitButton } from './submit-button';

export function AskSellerForm({
  listingId,
  locale,
  sellerName,
  variants,
  defaults,
  setupLabel,
}: {
  listingId: string;
  locale: string;
  sellerName: string;
  variants: { id: string; label: string }[];
  defaults: { name: string; contact: string };
  /** "Finish setting up your account", for a signed-in traveller who has not finished sign-up. */
  setupLabel: string;
}) {
  const t = marketText(locale);
  const initial: AskState = { status: 'idle', values: { name: defaults.name, contact: defaults.contact, message: '', variant_id: '' } };
  const [state, action] = useActionState(askSeller, initial);
  const v = state.values;
  const error = state.status === 'busy' ? limitTexts(locale).tooMany : state.status === 'invalid' || state.status === 'error' ? t.askError : null;
  return (
    <form action={action} className="mt-4 space-y-3">
      {state.status === 'sent' && (
        <p role="status" className="rounded-[5px] bg-mint p-4 font-semibold text-forest">{fillText(t.sent, { name: sellerName })}</p>
      )}
      {error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {state.status === 'setup' && state.setupHref && (
        // A new tab, so the question typed here stays; send it again once sign-up is finished.
        <p role="alert" className="rounded-[5px] bg-sand p-3 text-sm">
          <a href={state.setupHref} target="_blank" rel="noopener" className="font-semibold text-forest underline">{setupLabel}</a>
        </p>
      )}
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="listing_id" value={listingId} />
      {variants.length > 0 && (
        <label className="block">
          <span className="label">{t.variantPick}</span>
          <select key={`v-${v.variant_id}`} className="field" name="variant_id" defaultValue={v.variant_id}>
            <option value="">{t.variantAny}</option>
            {variants.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
      )}
      <label className="block">
        <span className="label">{t.name}</span>
        <input className="field" name="name" required maxLength={120} autoComplete="name" defaultValue={v.name} />
      </label>
      <label className="block">
        <span className="label">{t.contact}</span>
        <input className="field" name="contact" required maxLength={160} defaultValue={v.contact} />
      </label>
      <label className="block">
        <span className="label">{t.message}</span>
        <textarea className="field min-h-28" name="message" required maxLength={1800} defaultValue={v.message} />
      </label>
      <SubmitButton className="btn w-full" data-track="market_ask_seller">{t.send}</SubmitButton>
    </form>
  );
}
