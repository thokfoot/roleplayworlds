import { X } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { HI_LEGAL_DOCS, HINGLISH_LEGAL_DOCS } from '../i18n/legalCopy.js';

// Legal copy is maintained in English. Have it reviewed by qualified counsel before launch.
const DOCS = {
  privacy: {
    title: 'Privacy Policy',
    updated: 'Last updated: 5 December 2026',
    sections: [
      ['What we collect', 'Account details you provide (mobile number, display name, username, declared date of birth, optional bio and avatar), the characters you create, rooms you join or host, messages you send in rooms, reports and moderation records, and basic technical logs (IP address, timestamps, device/browser type) used for security and abuse prevention.'],
      ['How we use it', 'To create and secure your account, deliver one-time passwords, run live story rooms and chat, moderate content, enforce community rules, provide support, and keep the service reliable. We do not sell personal data and we do not use room messages for advertising.'],
      ['Payments and media', 'Payments are currently disabled, so we do not collect card, bank or UPI details. Media uploads are enabled. Room story media and profile photos are reviewed by an administrator before they are published, and uploaded images are never posted into group chat without approval.'],
      ['Storage and retention', 'Account and room data are stored in our database. One-time passwords expire after 10 minutes. Chat and moderation records are retained while your account is active and for a reasonable period afterwards for safety, dispute and legal purposes. Backups are encrypted.'],
      ['Sharing', 'We share data only with infrastructure providers that host the service and, where required, with authorities under applicable law. We do not share personal data with advertisers.'],
      ['Your choices', 'You can update your profile, leave rooms, and ask us to correct or delete your account data through the in-app support and report channel. Some records may be retained where the law requires it or to investigate abuse.'],
      ['Children', 'The service is for users aged 18 and over. We do not knowingly collect data from children. If you believe a minor is using the service, report it in-app so we can remove the account.'],
      ['Contact', 'For privacy requests, use the in-app support and report channel. We aim to respond within 30 days.']
    ]
  },
  terms: {
    title: 'Terms of Service',
    updated: 'Last updated: 5 December 2026',
    sections: [
      ['Acceptance', 'By creating an account or using Connecting Rooms you agree to these terms and to our community guidelines. If you do not agree, do not use the service.'],
      ['Eligibility', 'You must be at least 18 years old and able to enter a binding contract. You are responsible for the accuracy of your account information and for activity under your account.'],
      ['Accounts and access', 'Accounts are personal. Do not share access codes, one-time passwords or sessions. Administrators may suspend or terminate accounts that break these terms, and may revoke access codes at any time.'],
      ['Acceptable use', 'Connecting Rooms is for non-explicit romantic and dramatic fiction. You must not post sexual content involving minors, real-world threats, harassment, hate speech, or content that violates the law. You must not attempt to break, scrape, overload or reverse engineer the service, or bypass moderation and access controls.'],
      ['Your content', 'You keep ownership of the characters and messages you create. You grant us a limited licence to store, display and moderate that content so the service can operate. You are responsible for having the rights to what you post.'],
      ['Virtual items and payments', 'Payments are currently disabled. If paid features are enabled later, the prices and refund rules shown at checkout will apply in addition to these terms.'],
      ['Moderation', 'We may review, mask, remove or restrict content and rooms, and may mute, suspend or ban accounts to protect users. Moderators act on reports and may use automated tools for safety.'],
      ['Availability and changes', 'The service is provided on an as-is basis. We may change, pause or discontinue features, and we aim to give notice of material changes to these terms.'],
      ['Liability', 'To the extent permitted by law, we are not liable for indirect or consequential losses, or for content posted by other users. Nothing in these terms limits rights that cannot be limited by law.'],
      ['Governing law', 'These terms are governed by the laws of India, and disputes are subject to the courts of India, unless mandatory local law provides otherwise.'],
      ['Contact', 'Questions about these terms can be sent through the in-app support and report channel.']
    ]
  }
};

export function LegalModal({ doc, onClose }) {
  const { t, appLanguage } = useI18n();
  // English is the source of truth. Hindi has its own reviewed draft; every
  // other language shows the English text with a clear notice.
  const localized = appLanguage === 'hi'
    ? HI_LEGAL_DOCS[doc]
    : appLanguage === 'hinglish' ? HINGLISH_LEGAL_DOCS[doc] : null;
  const base = DOCS[doc] || null;
  const content = base
    ? { ...base, sections: localized?.sections || base.sections }
    : null;
  const dialogRef = useDialogA11y(Boolean(content), onClose);

  if (!content) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:items-center">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t(`footer.${doc}`)}
        tabIndex={-1}
        className="my-6 w-full max-w-2xl rounded-3xl border border-white/10 bg-[#0f0b1a] p-5 shadow-2xl sm:p-7"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ivory">{t(`footer.${doc}`)}</h2>
            <p className="mt-1 text-[11px] text-slate-400">{t('legal.updated')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-full border border-white/10 bg-white/5 p-2 text-slate-300 transition hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {appLanguage !== 'en' && appLanguage !== 'hi' && appLanguage !== 'hinglish' ? (
          <p className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-100">
            {t('legal.englishOnly')}
          </p>
        ) : null}

        <div className="mt-4 max-h-[65vh] space-y-4 overflow-y-auto pr-1">
          {content.sections.map(([heading, body]) => (
            <section key={heading}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-cyan-200">{heading}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-slate-300">{body}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
