'use client';

// The seller's item form and "Add option" form (slice S13). useActionState keeps what the seller typed
// after a mistake (QA M2). The rent fields show as soon as "Rent" is picked (QA L1). "Send for review"
// is in the same form and saves first (QA M10).
import { useActionState, useState } from 'react';
import {
  BANNED_GOODS_PLACEHOLDER,
  MARKETPLACE_LIMITS,
  REGIONS,
  bannedGoods,
  fillText,
  marketSellerErrorText,
  marketSellerText,
  marketText,
  marketplaceCategories,
  type MarketItem,
} from '@kwetuly/shared';
import { SubmitButton } from '@/components/submit-button';
import { addVariantState, saveItemState, type EditorState, type VariantState } from '../actions';

const str = (v: unknown) => (v == null ? '' : String(v));

export function ItemEditorForm({ item, locale, on, rentalsOn, canSubmit }: { item: MarketItem; locale: string; on: boolean; rentalsOn: boolean; canSubmit: boolean }) {
  const s = marketSellerText(locale);
  const m = marketText(locale);
  const initial: EditorState = {
    status: 'idle',
    error: null,
    values: {
      title: item.title,
      description: str(item.description),
      category: item.category,
      listing_type: item.listing_type,
      condition: item.condition,
      condition_note: str(item.condition_note),
      brand: str(item.brand),
      region: str(item.region),
      price_tzs: str(item.price_tzs),
      price_usd: str(item.price_usd),
      price_per_day_tzs: str(item.price_per_day_tzs),
      price_per_day_usd: str(item.price_per_day_usd),
      price_note: str(item.price_note),
      deposit_note: str(item.deposit_note),
      stock: str(item.stock),
      pickup: item.pickup ? 'on' : '',
      delivery: item.delivery ? 'on' : '',
      delivery_note: str(item.delivery_note),
      banned_ok: '',
    },
    specs: item.specs ?? [],
  };
  const [state, action] = useActionState(saveItemState, initial);
  const v = state.values;
  const [type, setType] = useState(v.listing_type);
  const rent = type === 'rent';
  // Blank rows to fill in, counted from the filled rows only.
  const filled = state.specs.filter((r) => r.key || r.value);
  const specs = [...filled, ...Array.from({ length: Math.max(0, Math.min(3, MARKETPLACE_LIMITS.specsMax - filled.length)) }, () => ({ key: '', value: '' }))];
  // An older free-text region (not in the list) stays chosen until the seller picks another (QA N2).
  const oldRegion = item.region && !(REGIONS as readonly string[]).includes(item.region) ? item.region : null;
  // Each save gives the fields a new key, so they show what was saved (or what the seller typed).
  const k = `${state.status}-${state.error ?? ''}-${JSON.stringify(v).length}`;

  return (
    <form action={action} className="card space-y-4" key={k}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="listing_id" value={item.id} />
      <h2 className="text-lg font-semibold">{s.details}</h2>
      <label className="block">
        <span className="label">{s.fields.title}</span>
        <input className="field" name="title" required minLength={MARKETPLACE_LIMITS.titleMin} maxLength={MARKETPLACE_LIMITS.titleMax} defaultValue={v.title} />
      </label>
      <label className="block">
        <span className="label">{s.fields.description}</span>
        <textarea className="field min-h-32" name="description" maxLength={MARKETPLACE_LIMITS.descriptionMax} defaultValue={v.description} />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="label">{s.fields.category}</span>
          <select className="field" name="category" defaultValue={v.category}>
            {marketplaceCategories.map((c) => <option key={c} value={c}>{m.categories[c]}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="label">{s.fields.type}</span>
          <select className="field" name="listing_type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="sell">{m.types.sell}</option>
            {(rentalsOn || item.listing_type === 'rent') && <option value="rent">{m.types.rent}</option>}
          </select>
        </label>
        <label className="block">
          <span className="label">{s.fields.condition}</span>
          <select className="field" name="condition" defaultValue={v.condition}>
            <option value="new">{m.conditions.new}</option>
            <option value="used">{m.conditions.used}</option>
          </select>
        </label>
        <label className="block">
          <span className="label">{s.fields.brand}</span>
          <input className="field" name="brand" maxLength={MARKETPLACE_LIMITS.brandMax} defaultValue={v.brand} />
        </label>
        <label className="block">
          <span className="label">{s.fields.region}</span>
          <select className="field" name="region" defaultValue={v.region}>
            {oldRegion && <option value={oldRegion}>{fillText(s.fields.regionCurrent, { region: oldRegion })}</option>}
            <option value="">{s.fields.regionNone}</option>
            {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
      </div>
      {!rentalsOn && <p className="text-sm text-muted">{s.rentalsOff}</p>}
      <label className="block">
        <span className="label">{s.fields.conditionNote}</span>
        <textarea className="field min-h-20" name="condition_note" maxLength={MARKETPLACE_LIMITS.conditionNoteMax} defaultValue={v.condition_note} />
      </label>

      <fieldset className="space-y-3">
        <legend className="label">{m.priceLabel}</legend>
        <p className="text-sm text-muted">{s.priceHint}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{s.fields.priceTzs}</span>
            <input className="field" name="price_tzs" inputMode="decimal" defaultValue={v.price_tzs} />
          </label>
          <label className="block">
            <span className="label">{s.fields.priceUsd}</span>
            <input className="field" name="price_usd" inputMode="decimal" defaultValue={v.price_usd} />
          </label>
          {rent && (
            <>
              <label className="block">
                <span className="label">{s.fields.pricePerDayTzs}</span>
                <input className="field" name="price_per_day_tzs" inputMode="decimal" defaultValue={v.price_per_day_tzs} />
              </label>
              <label className="block">
                <span className="label">{s.fields.pricePerDayUsd}</span>
                <input className="field" name="price_per_day_usd" inputMode="decimal" defaultValue={v.price_per_day_usd} />
              </label>
            </>
          )}
        </div>
        <label className="block">
          <span className="label">{s.fields.priceNote}</span>
          <input className="field" name="price_note" maxLength={300} defaultValue={v.price_note} />
        </label>
        {rent && (
          <label className="block">
            <span className="label">{s.fields.depositNote}</span>
            <textarea className="field min-h-20" name="deposit_note" maxLength={MARKETPLACE_LIMITS.depositNoteMax} defaultValue={v.deposit_note} aria-describedby="deposit-hint" />
            <span id="deposit-hint" className="mt-1 block text-sm text-muted">{s.depositHint}</span>
          </label>
        )}
      </fieldset>

      <label className="block">
        <span className="label">{s.fields.stock}</span>
        <input className="field" name="stock" inputMode="numeric" defaultValue={v.stock} aria-describedby="stock-hint" />
        <span id="stock-hint" className="mt-1 block text-sm text-muted">{s.stockHint}</span>
      </label>
      <div className="space-y-2">
        <label className="flex items-center gap-2"><input type="checkbox" name="pickup" defaultChecked={v.pickup === 'on'} className="size-4 accent-forest" /> {s.fields.pickup}</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="delivery" defaultChecked={v.delivery === 'on'} className="size-4 accent-forest" /> {s.fields.delivery}</label>
        <label className="block">
          <span className="label">{s.fields.deliveryNote}</span>
          <input className="field" name="delivery_note" maxLength={MARKETPLACE_LIMITS.deliveryNoteMax} defaultValue={v.delivery_note} />
        </label>
      </div>

      <fieldset>
        <legend className="label">{s.specsTitle}</legend>
        <p className="text-sm text-muted">{fillText(s.specsHint, { max: MARKETPLACE_LIMITS.specsMax })}</p>
        <div className="mt-2 space-y-2">
          {specs.map((spec, i) => (
            <div key={i} className="grid grid-cols-2 gap-2" role="group" aria-label={fillText(s.specRow, { i: i + 1 })}>
              <input className="field" name="spec_key" maxLength={MARKETPLACE_LIMITS.specKeyMax} defaultValue={spec.key} aria-label={`${s.specKey} ${i + 1}`} placeholder={s.specKey} />
              <input className="field" name="spec_value" maxLength={MARKETPLACE_LIMITS.specValueMax} defaultValue={spec.value} aria-label={`${s.specValue} ${i + 1}`} placeholder={s.specValue} />
            </div>
          ))}
        </div>
      </fieldset>

      {canSubmit && on && (
        <fieldset id="submit" className="scroll-mt-24 space-y-2 border-t border-line pt-4">
          <legend className="text-lg font-semibold">{s.bannedTitle}</legend>
          {BANNED_GOODS_PLACEHOLDER && <p className="text-sm text-muted">{s.bannedDraft}</p>}
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {bannedGoods.map((g) => <li key={g.id}>{locale === 'sw' ? g.sw : g.en}</li>)}
          </ul>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="banned_ok" defaultChecked={v.banned_ok === 'on'} className="mt-1 size-4 accent-forest" /> {s.bannedConfirm}
          </label>
          <p className="text-sm text-muted">{s.submitHint}</p>
        </fieldset>
      )}

      {/* Messages next to the buttons. */}
      {state.status === 'saved' && !state.error && <p role="status" className="rounded-[5px] bg-mint p-3 font-semibold text-forest">{s.saved}</p>}
      {state.status === 'submitted' && <p role="status" className="rounded-[5px] bg-mint p-3 font-semibold text-forest">{s.submitted}</p>}
      {state.error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{state.status === 'saved' ? `${s.saved} ` : ''}{marketSellerErrorText(state.error, locale)}</p>}
      <div className="flex flex-wrap gap-3">
        <SubmitButton className="btn" disabled={!on}>{s.save}</SubmitButton>
        {canSubmit && on && <SubmitButton className="btn-outline" name="intent" value="submit">{s.submit}</SubmitButton>}
      </div>
    </form>
  );
}

export function VariantAddForm({ listingId, locale, sort }: { listingId: string; locale: string; sort: number }) {
  const s = marketSellerText(locale);
  const [state, action] = useActionState(addVariantState, { status: 'idle', error: null, values: {} } as VariantState);
  const v = state.values;
  return (
    <form action={action} className="space-y-3 border-t border-line pt-3" key={`${state.status}-${state.error ?? ''}`}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="listing_id" value={listingId} />
      <input type="hidden" name="sort" value={sort} />
      <label className="block">
        <span className="label">{s.variantLabel}</span>
        <input className="field" name="label" required maxLength={MARKETPLACE_LIMITS.variantLabelMax} defaultValue={v.label ?? ''} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">{s.size}</span><input className="field" name="size" maxLength={MARKETPLACE_LIMITS.variantOptionMax} defaultValue={v.size ?? ''} /></label>
        <label className="block"><span className="label">{s.colour}</span><input className="field" name="colour" maxLength={MARKETPLACE_LIMITS.variantOptionMax} defaultValue={v.colour ?? ''} /></label>
        <label className="block"><span className="label">{s.variantStock}</span><input className="field" name="stock" inputMode="numeric" defaultValue={v.stock ?? ''} /></label>
        <label className="block"><span className="label">{s.variantPriceTzs}</span><input className="field" name="price_tzs" inputMode="decimal" defaultValue={v.price_tzs ?? ''} /></label>
        <label className="block"><span className="label">{s.variantPriceUsd}</span><input className="field" name="price_usd" inputMode="decimal" defaultValue={v.price_usd ?? ''} /></label>
      </div>
      {state.status === 'added' && <p role="status" className="text-sm font-semibold text-forest">{s.saved}</p>}
      {state.error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{marketSellerErrorText(state.error, locale)}</p>}
      <SubmitButton className="btn-outline">{s.addVariant}</SubmitButton>
    </form>
  );
}
