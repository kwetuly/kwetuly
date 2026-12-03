'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { fillText, normalizeRateInput, RATES_ADMIN_TEXT as T } from '@kwetuly/shared';
import { setRateOverride, type OverrideState, type OverrideValues } from './actions';

// "Set an override" with the second confirmation (slice S49). When the database answers needs_confirm,
// the reason and the reference rate are shown with the exact values sent, and "Yes, save this rate"
// sends those same values again with confirm_far=yes. The form below stays filled; changing anything
// and saving asks again (the database compares a digest of the whole form).

const EMPTY: OverrideValues = { currency: '', rate: '', source_name: '', source_url: '', rate_date: '', valid_until: '', note: '' };
const INPUT = 'mt-1 w-full rounded-[5px] border border-line bg-white px-3 py-2';

function Submit({ label, primary }: { label: string; primary?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={primary ? 'btn' : 'btn-outline'} disabled={pending} aria-disabled={pending}>
      {pending ? T.saving : label}
    </button>
  );
}

const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

export function OverrideForm({
  locale,
  currencies,
  today,
  minRateDate,
  maxValidUntil,
}: {
  locale: string;
  currencies: readonly string[];
  today: string;
  minRateDate: string;
  maxValidUntil: string;
}) {
  const [state, action] = useActionState<OverrideState, FormData>(setRateOverride, { status: 'idle' });
  const values = state.status === 'idle' ? EMPTY : state.values;
  // A new key after every answer refills the fields from the values the server got back.
  const formKey = state.status === 'idle' ? 'idle' : `${state.status}-${JSON.stringify(values)}-${state.status === 'error' ? state.code : state.reason}`;
  const errorText =
    state.status !== 'error'
      ? ''
      : state.code === 'thousands'
        ? // "2,550" -> "Please type 2550 or 2550.00": the digits as typed, never a guessed value.
          fillText(T.errorText.thousands, { whole: state.values.rate.replace(/\D/g, '') })
        : Object.hasOwn(T.errorText, state.code)
          ? T.errorText[state.code]
          : T.errorText.failed;

  return (
    <div className="space-y-4">
      {state.status === 'confirm' && (
        <div role="alert" className="space-y-3 rounded-[5px] border border-gold bg-sand p-4">
          <h3 className="font-semibold">{T.confirmTitle}</h3>
          <p>
            {state.reason === 'far' && state.reference !== null
              ? fillText(T.confirmFar, { diff: state.diffPct ?? '', reference: num(state.reference) })
              : fillText(T.confirmFirst, { currency: state.values.currency })}
          </p>
          <p className="text-sm">
            {fillText(T.confirmValues, {
              currency: state.values.currency,
              rate: state.values.rate,
              source: state.values.source_name,
              date: state.values.rate_date,
              until: state.values.valid_until,
            })}
          </p>
          <p className="text-sm break-all">{fillText(T.confirmLink, { link: state.values.source_url || T.none })}</p>
          <p className="text-sm">{fillText(T.confirmNote, { note: state.values.note || T.none })}</p>
          <p className="text-sm text-muted">{T.confirmHint}</p>
          <form action={action}>
            <input type="hidden" name="locale" value={locale} />
            {(Object.keys(state.values) as (keyof OverrideValues)[]).map((k) => (
              <input key={k} type="hidden" name={k} value={state.values[k]} />
            ))}
            <input type="hidden" name="confirm_far" value="yes" />
            <Submit label={T.confirmSave} primary />
          </form>
        </div>
      )}

      {errorText && (
        <p role="alert" className="rounded-[5px] bg-red-50 p-3 font-semibold text-red-800">{errorText}</p>
      )}

      <form key={formKey} action={action} className="grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="locale" value={locale} />
        <label className="text-sm">
          <span className="block font-semibold">{T.fieldCurrency}</span>
          <select name="currency" required defaultValue={values.currency} className={INPUT}>
            <option value="" disabled>{T.chooseCurrency}</option>
            {currencies.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block font-semibold">{T.fieldRate}</span>
          <input
            name="rate"
            required
            inputMode="decimal"
            autoComplete="off"
            pattern="\s*\d{1,12}([.,]\d{1,6})?\s*"
            defaultValue={values.rate}
            aria-describedby="rate-hint"
            // Show the converted value at once: one comma becomes a dot; anything with two separators is left for the server to refuse.
            onBlur={(e) => {
              const converted = normalizeRateInput(e.currentTarget.value);
              if (converted) e.currentTarget.value = converted;
            }}
            className={INPUT}
          />
          <span id="rate-hint" className="mt-1 block text-muted">{T.fieldRateHint}</span>
        </label>
        <label className="text-sm">
          <span className="block font-semibold">{T.fieldSourceName}</span>
          <input name="source_name" required minLength={2} maxLength={120} defaultValue={values.source_name} aria-describedby="source-hint" className={INPUT} />
          <span id="source-hint" className="mt-1 block text-muted">{T.fieldSourceNameHint}</span>
        </label>
        <label className="text-sm">
          <span className="block font-semibold">{T.fieldSourceUrl}</span>
          <input name="source_url" type="url" maxLength={500} pattern="https://.+" defaultValue={values.source_url} className={INPUT} />
        </label>
        <label className="text-sm">
          <span className="block font-semibold">{T.fieldRateDate}</span>
          <input name="rate_date" type="date" required min={minRateDate} max={today} defaultValue={values.rate_date} className={INPUT} />
        </label>
        <label className="text-sm">
          <span className="block font-semibold">{T.fieldValidUntil}</span>
          <input name="valid_until" type="date" required min={today} max={maxValidUntil} defaultValue={values.valid_until} className={INPUT} />
        </label>
        <label className="text-sm sm:col-span-2">
          <span className="block font-semibold">{T.fieldNote}</span>
          <input name="note" maxLength={300} defaultValue={values.note} className={INPUT} />
        </label>
        <div className="sm:col-span-2">
          <Submit label={T.saveOverride} primary={state.status !== 'confirm'} />
        </div>
      </form>
    </div>
  );
}
