// Site and app text in every supported language. English is the source; every other
// dictionary has the same shape. All non-English text is a draft for native-speaker review.
import type { Locale } from '../locales';
import { de } from './de';
import { en, type Dictionary } from './en';
import { fr } from './fr';
import { it } from './it';
import { pl } from './pl';
import { sw } from './sw';
import { zh } from './zh';

export type { Dictionary };
export const DICTIONARIES: Record<Locale, Dictionary> = { en, sw, fr, it, de, pl, zh };
export { UX_TEXT } from './ux';
export { TRAVEL_LINKS } from './travel';
export { LEGAL_PUBLISHED } from './legal';
export { MENU_TEXT, type MenuText } from './menu-text';
export type { PhoneText } from './phone';
export { LINK_TEXT, linkTexts, linkErrorCode, linkErrorMessage, type LinkTexts, type LinkErrorCode } from './links';
export { LIMIT_TEXT, limitTexts, isRateLimited, RATE_LIMIT_SQLSTATE, RATE_LIMIT_MESSAGE, type LimitTexts } from './limits';
export { linkCheckText, type LinkCheckText } from './link-check';
export { guideStatusText, type GuideStatusText } from './guide-status';
export { SIGN_INS_TEXT } from './sign-ins';
export { CATALOGUE_TEXT, catalogueText, type CatalogueText } from './catalogue';
export { HOSTS_TEXT, hostsText, type HostsText } from './hosts';
export { HOSTS_ENTRY_LINKS, HOSTS_ENTRY_TEXT, hostsEntryText, type HostsEntryText } from './hosts-entry';
export { verificationText, fillText, type VerificationText } from './verification';
export { reservationText, type ReservationText } from './reservations';
export { RESERVE_TEXT, reserveText, type ReserveText } from './reserve';
export { reservationInboxText, type ReservationInboxText } from './reservation-inbox';
export { LIPA_PAY_TEXT, lipaPayText, type LipaPayText } from './lipa-pay';
export { lipaMemberText, type LipaMemberText } from './lipa-member';
export { PAY_CHOOSER_TEXT, payChooserText, type PayChooserText } from './pay-chooser';
export { lipaAdminText, type LipaAdminText } from './lipa-admin';
export { guideProgressText, guideProgressLine, type GuideProgressText } from './guide-progress';
export * from './profile-links';
export { uploadsText, type UploadsText, type UploadQueueState } from './uploads';
export { coverGalleryOwnerText, coverGalleryText, type CoverGalleryOwnerText, type CoverGalleryText } from './cover-gallery';
export { marketText, marketSellerText, marketAdminText, marketErrorText, marketSellerErrorText, uploadErrorText, type MarketText, type MarketSellerText, type MarketAdminText } from './marketplace-screens';
