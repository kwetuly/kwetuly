// Slice S49: the "about" estimate beside a TZS or USD price (traveller texts, all 7 languages; English is
// the source, the others are drafts for native-speaker review) and the admin rates screen (English only).
// The estimate is display only: visitors always pay the TZS or USD price.
import type { Locale } from '../locales';

export type RatesText = {
  /** The grey line: "about EUR 51". */
  about: string;
  /** Hover or tap, Bank of Tanzania rates only. {date} is the (older) rate date. */
  fromBot: string;
  /** Hover or tap, one override with a named source. {source}, {date}. */
  fromOverride: string;
  /** Hover or tap, one override without a source name. {date}. */
  fromKwetuly: string;
  /** Hover or tap, a USD price where an override is one of the two rates. {first}, {currency}, {second}, {date}. */
  fromTwo: string;
  /** Name of the Bank of Tanzania inside fromTwo. */
  bankName: string;
  /** A named override source inside fromTwo. {source}. */
  enteredBy: string;
  /** An override without a source name inside fromTwo. */
  kwetulyRate: string;
  /** Accessible name of the small button that opens the source line. */
  details: string;
  /** Label of the currency picker. */
  showPricesIn: string;
  /** The picker option that turns estimates off (prices in TZS and USD only). */
  onlyTzsUsd: string;
  /** App picker title line: which currency is chosen now. {currency}. */
  nowShowing: string;
};

const en: RatesText = {
  about: 'about {amount}',
  fromBot: 'Estimate from Bank of Tanzania rates of {date}. You pay in TZS or USD.',
  fromOverride: 'Estimate from a {source} rate of {date}, entered by Kwetuly. You pay in TZS or USD.',
  fromKwetuly: 'Estimate from a rate set by Kwetuly on {date}. You pay in TZS or USD.',
  fromTwo: 'Estimate from two rates: {first} for {currency} and {second} for USD; the older one is from {date}. You pay in TZS or USD.',
  bankName: 'Bank of Tanzania',
  enteredBy: '{source} (entered by Kwetuly)',
  kwetulyRate: 'a rate set by Kwetuly',
  details: 'About this estimate',
  showPricesIn: 'Show prices in',
  onlyTzsUsd: 'TZS and USD only',
  nowShowing: 'Now: {currency}',
};

const sw: RatesText = {
  about: 'takriban {amount}',
  fromBot: 'Makadirio kutoka viwango vya Benki Kuu ya Tanzania vya {date}. Unalipa kwa TZS au USD.',
  fromOverride: 'Makadirio kutoka kiwango cha {source} cha {date}, kilichowekwa na Kwetuly. Unalipa kwa TZS au USD.',
  fromKwetuly: 'Makadirio kutoka kiwango kilichowekwa na Kwetuly tarehe {date}. Unalipa kwa TZS au USD.',
  fromTwo: 'Makadirio kutoka viwango viwili: {first} kwa {currency} na {second} kwa USD; cha zamani zaidi ni cha {date}. Unalipa kwa TZS au USD.',
  bankName: 'Benki Kuu ya Tanzania',
  enteredBy: '{source} (kimewekwa na Kwetuly)',
  kwetulyRate: 'kiwango kilichowekwa na Kwetuly',
  details: 'Kuhusu makadirio haya',
  showPricesIn: 'Onyesha bei kwa',
  onlyTzsUsd: 'TZS na USD pekee',
  nowShowing: 'Sasa: {currency}',
};

const fr: RatesText = {
  about: 'environ {amount}',
  fromBot: 'Estimation d’après les taux de la Banque de Tanzanie du {date}. Vous payez en TZS ou en USD.',
  fromOverride: 'Estimation d’après un taux de {source} du {date}, saisi par Kwetuly. Vous payez en TZS ou en USD.',
  fromKwetuly: 'Estimation d’après un taux fixé par Kwetuly le {date}. Vous payez en TZS ou en USD.',
  fromTwo: 'Estimation d’après deux taux : {first} pour {currency} et {second} pour l’USD ; le plus ancien date du {date}. Vous payez en TZS ou en USD.',
  bankName: 'Banque de Tanzanie',
  enteredBy: '{source} (saisi par Kwetuly)',
  kwetulyRate: 'un taux fixé par Kwetuly',
  details: 'À propos de cette estimation',
  showPricesIn: 'Afficher les prix en',
  onlyTzsUsd: 'TZS et USD uniquement',
  nowShowing: 'Actuellement : {currency}',
};

const it: RatesText = {
  about: 'circa {amount}',
  fromBot: 'Stima basata sui tassi della Banca di Tanzania del {date}. Paghi in TZS o USD.',
  fromOverride: 'Stima basata su un tasso di {source} del {date}, inserito da Kwetuly. Paghi in TZS o USD.',
  fromKwetuly: 'Stima basata su un tasso fissato da Kwetuly il {date}. Paghi in TZS o USD.',
  fromTwo: 'Stima basata su due tassi: {first} per {currency} e {second} per USD; il più vecchio è del {date}. Paghi in TZS o USD.',
  bankName: 'Banca di Tanzania',
  enteredBy: '{source} (inserito da Kwetuly)',
  kwetulyRate: 'un tasso fissato da Kwetuly',
  details: 'Informazioni su questa stima',
  showPricesIn: 'Mostra i prezzi in',
  onlyTzsUsd: 'Solo TZS e USD',
  nowShowing: 'Ora: {currency}',
};

const de: RatesText = {
  about: 'etwa {amount}',
  fromBot: 'Schätzung nach den Kursen der Bank of Tanzania vom {date}. Sie zahlen in TZS oder USD.',
  fromOverride: 'Schätzung nach einem Kurs von {source} vom {date}, von Kwetuly eingetragen. Sie zahlen in TZS oder USD.',
  fromKwetuly: 'Schätzung nach einem von Kwetuly am {date} festgelegten Kurs. Sie zahlen in TZS oder USD.',
  fromTwo: 'Schätzung nach zwei Kursen: {first} für {currency} und {second} für USD; der ältere ist vom {date}. Sie zahlen in TZS oder USD.',
  bankName: 'Bank of Tanzania',
  enteredBy: '{source} (von Kwetuly eingetragen)',
  kwetulyRate: 'ein von Kwetuly festgelegter Kurs',
  details: 'Über diese Schätzung',
  showPricesIn: 'Preise anzeigen in',
  onlyTzsUsd: 'Nur TZS und USD',
  nowShowing: 'Jetzt: {currency}',
};

const pl: RatesText = {
  about: 'około {amount}',
  fromBot: 'Szacunek według kursów Banku Tanzanii z dnia {date}. Płacisz w TZS lub USD.',
  fromOverride: 'Szacunek według kursu {source} z dnia {date}, wprowadzonego przez Kwetuly. Płacisz w TZS lub USD.',
  fromKwetuly: 'Szacunek według kursu ustalonego przez Kwetuly w dniu {date}. Płacisz w TZS lub USD.',
  fromTwo: 'Szacunek według dwóch kursów: {first} dla {currency} i {second} dla USD; starszy jest z dnia {date}. Płacisz w TZS lub USD.',
  bankName: 'Bank Tanzanii',
  enteredBy: '{source} (wprowadzony przez Kwetuly)',
  kwetulyRate: 'kurs ustalony przez Kwetuly',
  details: 'O tym szacunku',
  showPricesIn: 'Pokaż ceny w',
  onlyTzsUsd: 'Tylko TZS i USD',
  nowShowing: 'Teraz: {currency}',
};

const zh: RatesText = {
  about: '约 {amount}',
  fromBot: '根据坦桑尼亚银行 {date} 的汇率估算。您以坦桑尼亚先令或美元付款。',
  fromOverride: '根据 {source} {date} 的汇率估算，由 Kwetuly 录入。您以坦桑尼亚先令或美元付款。',
  fromKwetuly: '根据 Kwetuly 于 {date} 设定的汇率估算。您以坦桑尼亚先令或美元付款。',
  fromTwo: '根据两个汇率估算：{currency} 采用{first}，美元采用{second}；较早的日期为 {date}。您以坦桑尼亚先令或美元付款。',
  bankName: '坦桑尼亚银行',
  enteredBy: '{source}（由 Kwetuly 录入）',
  kwetulyRate: 'Kwetuly 设定的汇率',
  details: '关于此估算',
  showPricesIn: '价格显示为',
  onlyTzsUsd: '仅显示 TZS 和 USD',
  nowShowing: '当前：{currency}',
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
  switchOff: 'The local_prices switch is off, so no visitor sees an estimate now. The table shows which rate would be used. You can still check and set rates here.',
  switchLink: 'Feature switches',
  notApplied: 'Exchange rates open soon: the exchange rates migration is not on this database yet.',
  loadError: 'Sorry, the rates could not be loaded. Please try again.',
  currentError: 'Sorry, the rates in use could not be loaded. The table shows which rate would be used.',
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
  wouldUse: 'Would use: {rate}',
  noBotRow: 'None stored recently',
  overrideOnly: 'Override only (not on the Bank of Tanzania list)',
  overrideUntil: '{rate} from {source}, valid until {until}',
  overrideExpired: '{rate} from {source}, valid until {until} (past: not used)',
  noOverride: 'None',
  status: { active: 'Active', suspect: 'To check', ended: 'Ended' } as Record<string, string>,
  // Suspect rows
  suspectTitle: 'Rates to check',
  suspectIntro:
    'These Bank of Tanzania rates moved more than 15% from the last stored rate, so they are not used. Please compare each one with the Bank of Tanzania page before you choose. Every choice is logged.',
  suspectUseHelp: '"Use anyway": visitors see it if no override is active and it is the newest Bank of Tanzania rate from the last 7 days.',
  suspectIgnoreHelp:
    '"Ignore": visitors then see the previous rate if it is at most 7 days old, otherwise no estimate. Later fetches compare with the last rate that is in use.',
  suspectNone: 'Nothing to check.',
  suspectRow: '{currency}: mean {mean} on {date} (buying {buying}, selling {selling})',
  previousRate: 'Last accepted rate before it: {rate} on {date}',
  noPrevious: 'No earlier accepted rate.',
  suspectMore: 'And {count} more. Please handle these first, then reload the page to see the rest.',
  suspectCount: '{count} rates to check.',
  useAnyway: 'Use anyway',
  ignore: 'Ignore',
  openBot: 'Bank of Tanzania page',
  // Override form
  overrideTitle: 'Set an override',
  overrideIntro:
    'An override replaces the Bank of Tanzania rate for one currency until its "valid until" date. PLN can only have an override (source: National Bank of Poland). Please type the rate from the source you name; a new override ends the earlier one for that currency.',
  fieldCurrency: 'Currency',
  fieldRate: 'TZS per 1 unit',
  fieldRateHint: 'For example the mean rate from the source. One decimal separator only; a comma is changed to a dot.',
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
  confirmLink: 'Source link: {link}',
  confirmNote: 'Note: {note}',
  none: 'none',
  confirmHint: 'Confirming sends the same form again and must be within 10 minutes. If you change anything in the form below instead, you are asked again.',
  confirmSave: 'Yes, save this rate',
  // End override
  endOverride: 'End override',
  endConfirm: 'I understand visitors will then see the Bank of Tanzania rate (for PLN: no estimate).',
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
    override_saved: 'Thank you. The override is saved; visitors see the change within about 5 minutes.',
    override_ended: 'The override has ended; visitors see the change within about 5 minutes.',
    suspect_used:
      'Marked as usable. Visitors see it if no override is active and it is the newest Bank of Tanzania rate from the last 7 days.',
    suspect_ignored: 'The rate is ignored. Visitors see the previous rate if it is at most 7 days old, otherwise no estimate, within about 5 minutes.',
  } as Record<string, string>,
  errorText: {
    not_admin: 'Only admins with two-step sign-in can change rates. If you are an admin, please sign in again.',
    too_soon: 'A fetch was asked for less than 2 minutes ago. Please wait a little.',
    not_configured: 'The fetch is not set up yet (function secrets missing). See supabase/README-exchange-rates.md.',
    unreachable: 'Sorry, the fetch could not be started. Please try again.',
    not_found: 'This rate was not found or has already changed. Reload the page.',
    confirm: 'Please tick the box to confirm first.',
    currency: 'Please choose a currency from the list.',
    thousands: 'Please type {whole} or {whole}.00',
    rate: 'TZS per 1 unit must be a positive number with at most one decimal separator (a dot or a comma).',
    source_name: 'The source name is required (2 to 120 characters).',
    source_url: 'The source link must start with https://.',
    rate_date: 'The source date must be within the last 30 days.',
    valid_until: '"Valid until" must be between today and 30 days from today.',
    note: 'The note is at most 300 characters.',
    failed: 'Sorry, that did not work. Please try again.',
  } as Record<string, string>,
} as const;

export type RatesAdminText = typeof RATES_ADMIN_TEXT;
