// Slice S49: the "about" estimate beside a TZS or USD price (traveller texts, all 7 languages; English is
// the source, the others are drafts for native-speaker review) and the admin rates screen (English only).
// The estimate is display only: visitors always pay the TZS or USD price.
import type { Locale } from '../locales';

export type RatesText = {
  /** The grey line: "about EUR 51". */
  about: string;
  /** Hover or tap, Bank of Tanzania rate. {date} is the rate date. */
  fromBot: string;
  /** Hover or tap, a rate set by Kwetuly. {date} is the rate date, {source} the named source. */
  fromOverride: string;
  /** Accessible name of the small button that opens the source line. */
  details: string;
  /** Label of the currency picker. */
  showPricesIn: string;
  /** The picker option that turns estimates off (prices in TZS and USD only). */
  onlyTzsUsd: string;
};

const en: RatesText = {
  about: 'about {amount}',
  fromBot: 'Estimate from Bank of Tanzania rates of {date}. You pay in TZS or USD.',
  fromOverride: 'Estimate from a rate set by Kwetuly on {date} ({source}). You pay in TZS or USD.',
  details: 'About this estimate',
  showPricesIn: 'Show prices in',
  onlyTzsUsd: 'TZS and USD only',
};

const sw: RatesText = {
  about: 'takriban {amount}',
  fromBot: 'Makadirio kutoka viwango vya Benki Kuu ya Tanzania vya {date}. Unalipa kwa TZS au USD.',
  fromOverride: 'Makadirio kutoka kiwango kilichowekwa na Kwetuly tarehe {date} ({source}). Unalipa kwa TZS au USD.',
  details: 'Kuhusu makadirio haya',
  showPricesIn: 'Onyesha bei kwa',
  onlyTzsUsd: 'TZS na USD pekee',
};

const fr: RatesText = {
  about: 'environ {amount}',
  fromBot: 'Estimation d’après les taux de la Banque de Tanzanie du {date}. Vous payez en TZS ou en USD.',
  fromOverride: 'Estimation d’après un taux fixé par Kwetuly le {date} ({source}). Vous payez en TZS ou en USD.',
  details: 'À propos de cette estimation',
  showPricesIn: 'Afficher les prix en',
  onlyTzsUsd: 'TZS et USD uniquement',
};

const it: RatesText = {
  about: 'circa {amount}',
  fromBot: 'Stima basata sui tassi della Banca di Tanzania del {date}. Paghi in TZS o USD.',
  fromOverride: 'Stima basata su un tasso fissato da Kwetuly il {date} ({source}). Paghi in TZS o USD.',
  details: 'Informazioni su questa stima',
  showPricesIn: 'Mostra i prezzi in',
  onlyTzsUsd: 'Solo TZS e USD',
};

const de: RatesText = {
  about: 'etwa {amount}',
  fromBot: 'Schätzung nach den Kursen der Bank of Tanzania vom {date}. Sie zahlen in TZS oder USD.',
  fromOverride: 'Schätzung nach einem von Kwetuly am {date} festgelegten Kurs ({source}). Sie zahlen in TZS oder USD.',
  details: 'Über diese Schätzung',
  showPricesIn: 'Preise anzeigen in',
  onlyTzsUsd: 'Nur TZS und USD',
};

const pl: RatesText = {
  about: 'około {amount}',
  fromBot: 'Szacunek według kursów Banku Tanzanii z dnia {date}. Płacisz w TZS lub USD.',
  fromOverride: 'Szacunek według kursu ustalonego przez Kwetuly w dniu {date} ({source}). Płacisz w TZS lub USD.',
  details: 'O tym szacunku',
  showPricesIn: 'Pokaż ceny w',
  onlyTzsUsd: 'Tylko TZS i USD',
};

const zh: RatesText = {
  about: '约 {amount}',
  fromBot: '根据坦桑尼亚银行 {date} 的汇率估算。您以坦桑尼亚先令或美元付款。',
  fromOverride: '根据 Kwetuly 于 {date} 设定的汇率估算（{source}）。您以坦桑尼亚先令或美元付款。',
  details: '关于此估算',
  showPricesIn: '价格显示为',
  onlyTzsUsd: '仅显示 TZS 和 USD',
};

export const RATES_TEXT: Record<Locale, RatesText> = { en, sw, fr, it, de, pl, zh };

/** The traveller texts for a language; English for anything unknown. */
export const ratesText = (locale: Locale | string): RatesText => RATES_TEXT[locale as Locale] ?? en;

/** Admin screen /[lang]/admin/rates. English only. */
export const RATES_ADMIN_TEXT = {
  title: 'Exchange rates',
  admin: 'Admin',
  intro:
    'These rates are used only for the grey "about" estimate beside a TZS or USD price. Nobody is charged or paid in them. The Bank of Tanzania rate is used unless an override is in use; a Bank of Tanzania rate older than 7 days is not used.',
  switchOff: 'The local_prices switch is off, so no visitor sees an estimate now. You can still check and set rates here.',
  switchLink: 'Feature switches',
  notApplied: 'Exchange rates open soon: the exchange rates migration is not on this database yet.',
  loadError: 'Sorry, the rates could not be loaded. Please try again.',
  tryAgain: 'Try again',
  // Current rates
  currentTitle: 'Rates now',
  currentCaption: 'Every currency on the list, with the rate visitors see now and the newest Bank of Tanzania row.',
  colCurrency: 'Currency',
  colInUse: 'In use now (TZS per 1)',
  colBotMean: 'Bank of Tanzania mean',
  colBuying: 'Buying',
  colSelling: 'Selling',
  colBotDate: 'Bank of Tanzania date',
  colStatus: 'Status',
  colOverride: 'Override',
  noRate: 'No rate: no estimate shown',
  inUseBot: 'Bank of Tanzania, {date}',
  inUseOverride: 'Override, {date} ({source})',
  noBotRow: 'None',
  overrideOnly: 'Override only (not on the Bank of Tanzania list)',
  overrideUntil: '{rate} from {source}, valid until {until}',
  noOverride: 'None',
  status: { active: 'Active', suspect: 'To check', ended: 'Ended' } as Record<string, string>,
  // Suspect rows
  suspectTitle: 'Rates to check',
  suspectIntro:
    'These Bank of Tanzania rates moved more than 15% from the last stored rate, so they are not used. Please compare each one with the Bank of Tanzania page before you choose. Every choice is logged.',
  suspectNone: 'Nothing to check.',
  suspectRow: '{currency}: mean {mean} on {date} (buying {buying}, selling {selling})',
  previousRate: 'Last stored rate before it: {rate} on {date}',
  noPrevious: 'No earlier rate stored.',
  useAnyway: 'Use anyway',
  ignore: 'Ignore',
  openBot: 'Bank of Tanzania page',
  // Override form
  overrideTitle: 'Set an override',
  overrideIntro:
    'An override replaces the Bank of Tanzania rate for one currency until its "valid until" date. PLN can only have an override (source: National Bank of Poland). Please type the rate from the source you name; a new override ends the earlier one for that currency.',
  fieldCurrency: 'Currency',
  fieldRate: 'TZS per 1 unit',
  fieldRateHint: 'For example the mean rate from the source, with a dot for decimals.',
  fieldSourceName: 'Source name',
  fieldSourceNameHint: 'Shown to visitors with the estimate, for example "National Bank of Poland".',
  fieldSourceUrl: 'Source link (https, optional)',
  fieldRateDate: 'Source date',
  fieldValidUntil: 'Valid until (at most 30 days from today)',
  fieldNote: 'Note for admins (optional, at most 300 characters)',
  chooseCurrency: 'Choose a currency',
  saveOverride: 'Save override',
  saving: 'Saving',
  confirmTitle: 'Please confirm this rate',
  confirmFar: 'This rate is {diff}% away from the reference rate {reference} TZS. Please check it for a typing mistake.',
  confirmFirst: 'There is no earlier rate for {currency} to compare with. Please check the figure against the source.',
  confirmValues: 'You typed: {currency}, {rate} TZS per 1, from {source}, source date {date}, valid until {until}.',
  confirmHint: 'Confirming sends the same form again and must be within 10 minutes. If you change anything in the form below instead, you are asked again.',
  confirmSave: 'Yes, save this rate',
  // End override
  endOverride: 'End override',
  endConfirm: 'Visitors then see the Bank of Tanzania rate, or no estimate',
  // Fetch
  fetchTitle: 'Bank of Tanzania fetch',
  fetchIntro: 'Rates are read from the Bank of Tanzania page at 10:00 and 16:00 East Africa time. "Fetch now" starts one extra read; the result appears in the log below within about 2 minutes.',
  fetchNow: 'Fetch now',
  lastFetch: 'Last fetch: {when}, {result}',
  noFetch: 'No fetch has run yet.',
  fetchOk: 'worked',
  fetchFailed: 'did not work ({code})',
  logTitle: 'Fetch log (latest 20)',
  logCaption: 'Counts and status only; the page content is not stored.',
  colRunAt: 'Time',
  colTrigger: 'Started by',
  colResult: 'Result',
  colSaved: 'Saved',
  colSuspect: 'To check',
  colSkipped: 'Skipped',
  colDropped: 'Dropped',
  colRefused: 'Refused',
  colError: 'Error',
  triggers: { cron: 'Schedule', admin: 'Admin' } as Record<string, string>,
  ok: 'Worked',
  failed: 'Did not work',
  // Action log
  actionsTitle: 'Admin actions (latest 50)',
  actionsNone: 'No actions yet.',
  actionRow: '{when}: {action}, {currency}',
  actions: {
    override_set: 'Override set',
    override_set_far: 'Override set after a second confirmation',
    override_replaced: 'Override replaced by a new one',
    override_ended: 'Override ended',
    suspect_used: 'Rate to check used anyway',
    suspect_ignored: 'Rate to check ignored',
  } as Record<string, string>,
  // Results after an action
  okText: {
    fetch_started: 'Thank you. The fetch has started; the result appears in the log within about 2 minutes. Reload the page to see it.',
    override_saved: 'Thank you. The override is saved and visitors see it within an hour.',
    override_ended: 'The override has ended.',
    suspect_used: 'The rate is now in use.',
    suspect_ignored: 'The rate is ignored.',
  } as Record<string, string>,
  errorText: {
    not_admin: 'Only admins with two-step sign-in can change rates.',
    too_soon: 'A fetch was asked for less than 2 minutes ago. Please wait a little.',
    not_configured: 'The fetch is not set up yet (function secrets missing). See supabase/README-exchange-rates.md.',
    unreachable: 'Sorry, the fetch could not be started. Please try again.',
    not_found: 'This rate was not found or has already changed. Reload the page.',
    confirm: 'Tick the box to confirm first.',
    currency: 'Please choose a currency from the list.',
    rate: 'TZS per 1 unit must be a positive number, with a dot for decimals.',
    source_name: 'The source name is required (2 to 120 characters).',
    source_url: 'The source link must start with https://.',
    rate_date: 'The source date must be within the last 30 days.',
    valid_until: '"Valid until" must be between today and 30 days from today.',
    note: 'The note is at most 300 characters.',
    failed: 'Sorry, that did not work. Please try again.',
  } as Record<string, string>,
} as const;

export type RatesAdminText = typeof RATES_ADMIN_TEXT;
