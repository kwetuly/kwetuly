// Guide documents (slice S9). Two parts:
// - guideDocumentsPublicText: the lines travellers see on a guide's page (all 7 languages). Green
//   "Checked by Kwetuly on [date]" for checked items, grey "Stated by the guide" for what the guide
//   typed in. Never "recommended", "verified" or "trusted" (badge honesty rule).
// - guideDocumentsText: sign-up step 3 for guides (English and Kiswahili; other languages show English).
// Drafts for the localization check and Walter. The other upload texts (kinds, states, privacy
// notice, errors) come from verificationText, so step 3 and the Verification page say the same.
import type { Locale } from '../locales';
import type { GuideDocumentKind } from '../guide-documents';

type PublicText = {
  kinds: Record<GuideDocumentKind, string>;
  checkedBy: string;
  validUntil: string;
  stated: string;
  statedTitle: string;
};

const PUBLIC: Record<Locale, PublicText> = {
  en: {
    kinds: {
      identity: 'ID checked',
      guide_licence: 'Guide licence checked',
      driving_licence: 'Driving licence checked',
      first_aid: 'First aid certificate checked',
      wfr: 'Wilderness first responder (WFR) checked',
      other: 'Certificate checked: {title}',
    },
    checkedBy: 'Checked by Kwetuly on {date}',
    validUntil: 'Valid until {date}',
    stated: 'Stated by the guide',
    statedTitle: 'Certificates the guide mentions',
  },
  sw: {
    kinds: {
      identity: 'Kitambulisho kimekaguliwa',
      guide_licence: 'Leseni ya mwongozaji imekaguliwa',
      driving_licence: 'Leseni ya udereva imekaguliwa',
      first_aid: 'Cheti cha huduma ya kwanza kimekaguliwa',
      wfr: 'Huduma ya kwanza porini (WFR) imekaguliwa',
      other: 'Cheti kimekaguliwa: {title}',
    },
    checkedBy: 'Kimekaguliwa na Kwetuly tarehe {date}',
    validUntil: 'Kinatumika hadi {date}',
    stated: 'Kwa maelezo ya mwongozaji',
    statedTitle: 'Vyeti anavyotaja mwongozaji',
  },
  fr: {
    kinds: {
      identity: 'Pièce d’identité vérifiée',
      guide_licence: 'Licence de guide vérifiée',
      driving_licence: 'Permis de conduire vérifié',
      first_aid: 'Certificat de premiers secours vérifié',
      wfr: 'Premiers secours en milieu isolé (WFR) vérifié',
      other: 'Certificat vérifié : {title}',
    },
    checkedBy: 'Vérifié par Kwetuly le {date}',
    validUntil: 'Valable jusqu’au {date}',
    stated: 'Indiqué par le guide',
    statedTitle: 'Certificats mentionnés par le guide',
  },
  it: {
    kinds: {
      identity: 'Documento d’identità controllato',
      guide_licence: 'Licenza di guida controllata',
      driving_licence: 'Patente di guida controllata',
      first_aid: 'Certificato di primo soccorso controllato',
      wfr: 'Primo soccorso in ambiente isolato (WFR) controllato',
      other: 'Certificato controllato: {title}',
    },
    checkedBy: 'Controllato da Kwetuly il {date}',
    validUntil: 'Valido fino al {date}',
    stated: 'Dichiarato dalla guida',
    statedTitle: 'Certificati indicati dalla guida',
  },
  de: {
    kinds: {
      identity: 'Ausweis geprüft',
      guide_licence: 'Guide-Lizenz geprüft',
      driving_licence: 'Führerschein geprüft',
      first_aid: 'Erste-Hilfe-Nachweis geprüft',
      wfr: 'Wilderness First Responder (WFR) geprüft',
      other: 'Zertifikat geprüft: {title}',
    },
    checkedBy: 'Von Kwetuly geprüft am {date}',
    validUntil: 'Gültig bis {date}',
    stated: 'Angabe des Guides',
    statedTitle: 'Vom Guide genannte Zertifikate',
  },
  pl: {
    kinds: {
      identity: 'Dokument tożsamości sprawdzony',
      guide_licence: 'Licencja przewodnika sprawdzona',
      driving_licence: 'Prawo jazdy sprawdzone',
      first_aid: 'Certyfikat pierwszej pomocy sprawdzony',
      wfr: 'Pierwsza pomoc w terenie (WFR) sprawdzona',
      other: 'Certyfikat sprawdzony: {title}',
    },
    checkedBy: 'Sprawdzone przez Kwetuly dnia {date}',
    validUntil: 'Ważne do {date}',
    stated: 'Według przewodnika',
    statedTitle: 'Certyfikaty podane przez przewodnika',
  },
  zh: {
    kinds: {
      identity: '身份证件已核查',
      guide_licence: '导游执照已核查',
      driving_licence: '驾驶执照已核查',
      first_aid: '急救证书已核查',
      wfr: '野外急救员（WFR）证书已核查',
      other: '证书已核查：{title}',
    },
    checkedBy: 'Kwetuly 于 {date} 核查',
    validUntil: '有效期至 {date}',
    stated: '由导游自述',
    statedTitle: '导游提到的证书',
  },
};

export type GuideDocumentsPublicText = PublicText;
export const guideDocumentsPublicText = (locale: Locale | string): PublicText => PUBLIC[(locale in PUBLIC ? locale : 'en') as Locale];

const en = {
  title: 'Your documents',
  intro: 'Please add your NIDA card and your guide licence. A first aid or WFR certificate, a driving licence (only if you drive guests) and courses you have done are welcome too. Add as many as you need, one file each.',
  needed: 'Needed for this step: your NIDA card and your guide licence.',
  savedNote: 'Documents are saved as soon as they finish uploading, so they do not need the save button below.',
  kindLabel: 'Which document is this?',
  choose: 'Choose files',
  chooseApp: 'Choose photos',
  dropHere: 'or drop files here',
  typesHint: 'JPG, PNG, WebP or PDF, up to 15 MB each. Photos are cleaned of hidden details, such as the place they were taken.',
  typesHintApp: 'Photos are cleaned of hidden details, such as the place they were taken. PDF files can be sent on the website.',
  mine: 'Documents you sent',
  empty: 'No documents yet.',
  earlierTitle: 'Sent with the earlier form',
  earlierChecked: 'Checked by Kwetuly',
  earlierWaiting: 'Waiting for Kwetuly',
  saving: 'Saving the document',
  sendingApp: 'Sending {done} of {total}',
  states: { preparing: 'Preparing the document', waiting: 'Waiting to be sent', uploading: 'Sending, {percent}%' },
  privacyLink: 'Read the full privacy notice',
  titlePublic: 'This title is shown on your page, as "Certificate checked: [title]", once Kwetuly has checked it.',
  titleWords: 'Please give only the name of the course or certificate, without words such as "recommended", "verified" or "Kwetuly".',
  fixDetails: 'Change the details',
  leaveWarning: 'A document is still being sent. If you leave now, it will not be sent.',
  failed: 'Not sent',
  retry: 'Try again',
  cancel: 'Remove from the list',
  decode: 'Sorry, this file could not be read. Please choose a JPG, PNG or WebP photo, or a PDF.',
  needSaveFirst: 'Please finish step 1, about you. Then you can add your documents here.',
};

export type GuideDocumentsText = typeof en;

const sw: GuideDocumentsText = {
  title: 'Nyaraka zako',
  intro: 'Tafadhali weka kitambulisho chako cha NIDA na leseni yako ya mwongozaji. Cheti cha huduma ya kwanza au WFR, leseni ya udereva (ikiwa tu unaendesha wageni) na kozi ulizosoma pia vinakaribishwa. Weka nyingi kadiri unavyohitaji, faili moja kwa kila hati.',
  needed: 'Vinavyohitajika kwa hatua hii: kitambulisho cha NIDA na leseni ya mwongozaji.',
  savedNote: 'Nyaraka zinahifadhiwa mara tu zinapomaliza kupakiwa, kwa hiyo hazihitaji kitufe cha kuhifadhi hapa chini.',
  kindLabel: 'Hii ni hati gani?',
  choose: 'Chagua faili',
  chooseApp: 'Chagua picha',
  dropHere: 'au weka faili hapa',
  typesHint: 'JPG, PNG, WebP au PDF, hadi MB 15 kila moja. Picha zinasafishwa taarifa zilizofichwa, kama mahali zilipopigwa.',
  typesHintApp: 'Picha zinasafishwa taarifa zilizofichwa, kama mahali zilipopigwa. Faili za PDF zinaweza kutumwa kwenye tovuti.',
  mine: 'Nyaraka ulizotuma',
  empty: 'Bado hakuna nyaraka.',
  earlierTitle: 'Zilizotumwa kwa fomu ya awali',
  earlierChecked: 'Imekaguliwa na Kwetuly',
  earlierWaiting: 'Inasubiri Kwetuly',
  saving: 'Inahifadhi hati',
  sendingApp: 'Inatuma {done} kati ya {total}',
  states: { preparing: 'Inaandaa hati', waiting: 'Inasubiri kutumwa', uploading: 'Inatuma, {percent}%' },
  privacyLink: 'Soma taarifa kamili ya faragha',
  titlePublic: 'Jina hili linaonyeshwa kwenye ukurasa wako, kama "Cheti kimekaguliwa: [jina]", baada ya Kwetuly kukikagua.',
  titleWords: 'Tafadhali andika jina la kozi au cheti tu, bila maneno kama "recommended", "verified" au "Kwetuly".',
  fixDetails: 'Badilisha maelezo',
  leaveWarning: 'Hati bado inatumwa. Ukiondoka sasa, haitatumwa.',
  failed: 'Haijatumwa',
  retry: 'Jaribu tena',
  cancel: 'Ondoa kwenye orodha',
  decode: 'Samahani, faili hili halikusomeka. Tafadhali chagua picha ya JPG, PNG au WebP, au PDF.',
  needSaveFirst: 'Tafadhali maliza hatua ya 1, kuhusu wewe. Kisha unaweza kuweka nyaraka zako hapa.',
};

/** Kiswahili for 'sw', English for every other language (guide texts). */
export const guideDocumentsText = (locale: Locale | string): GuideDocumentsText => (locale === 'sw' ? sw : en);
