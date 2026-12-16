import { useEffect, useState } from 'react';
import { CreditCard, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

export function CheckoutModal({ checkoutInfo, characters, onClose, onSuccess }) {
  const { t, formatCurrency } = useI18n();
  const [selectedCharId, setSelectedCharId] = useState(characters?.[0]?.id || '');
  const [customCharName, setCustomCharName] = useState(characters?.[0]?.name || '');
  const [accepted, setAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [wallet, setWallet] = useState(null);
  const dialogRef = useDialogA11y(Boolean(checkoutInfo), onClose);

  useEffect(() => {
    if (!checkoutInfo) return;
    apiFetch('/api/payments/wallet')
      .then((res) => setWallet(Number(res.balance_inr) || 0))
      .catch(() => setWallet(null));
  }, [checkoutInfo]);

  useEffect(() => {
    if (characters?.length && !selectedCharId) {
      setSelectedCharId(characters[0].id);
      setCustomCharName(characters[0].name || '');
    }
  }, [characters, selectedCharId]);

  if (!checkoutInfo) return null;

  const isCast = checkoutInfo.purchaseType === 'cast_seat';
  const gross = Number(checkoutInfo.priceInr || 0);
  const gst = (gross * 18) / 118;
  const shortOfWallet = wallet !== null && wallet < gross;

  async function handlePay(e) {
    e.preventDefault();
    if (!accepted) {
      setError(t('checkout.acceptDisclosure'));
      return;
    }
    if (isCast && !selectedCharId) {
      setError(t('checkout.selectPassport'));
      return;
    }

    setLoading(true);
    setError('');
    try {
      await apiFetch('/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({
          room_id: checkoutInfo.roomId,
          purchase_type: checkoutInfo.purchaseType,
          seat_number: checkoutInfo.seatNumber || null,
          character_id: isCast ? Number(selectedCharId) : null,
          disclosure_accepted: true
        })
      });

      if (isCast) {
        await apiFetch(`/api/rooms/${checkoutInfo.roomId}/join-cast`, {
          method: 'POST',
          body: JSON.stringify({
            seat_number: checkoutInfo.seatNumber,
            character_id: Number(selectedCharId),
            character_name: customCharName.trim() || undefined
          })
        });
      }

      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-modal-title"
        tabIndex={-1}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-white/12 bg-[#0f0b1a]/80 p-5 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)] backdrop-blur-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-fuchsia-400">
            <CreditCard className="h-5 w-5" />
            <h3 id="checkout-modal-title" className="font-semibold text-white">
              {isCast ? t('checkout.castUnlock', { role: checkoutInfo.roleName }) : t('checkout.spectatorUnlock')}
            </h3>
          </div>
          <button data-dialog-initial-focus onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handlePay} className="space-y-4 text-sm">
          {isCast && (
            <div className="space-y-3">
              <div>
                <label htmlFor="checkout-character-name" className="mb-1 block text-xs font-medium text-slate-300">
                  {t('room.yourNameInStory')}
                </label>
                <input
                  id="checkout-character-name"
                  value={customCharName}
                  onChange={(e) => setCustomCharName(e.target.value)}
                  maxLength={40}
                  placeholder={t('room.roleplayNameExample')}
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  {t('checkout.choosePassport')}
                </label>
                <div className="space-y-1.5">
                  {characters.map((c) => (
                    <label
                      key={c.id}
                      className={`flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition ${
                        Number(selectedCharId) === c.id
                          ? 'border-fuchsia-500 bg-fuchsia-500/15'
                          : 'border-white/10 bg-[#090612]/60 hover:border-white/25'
                      }`}
                    >
                      <input
                        type="radio"
                        name="char_passport"
                        checked={Number(selectedCharId) === c.id}
                        onChange={() => {
                          setSelectedCharId(c.id);
                          setCustomCharName(c.name || '');
                        }}
                        className="accent-fuchsia-500"
                      />
                      <img src={c.avatar_url} alt={c.name} className="h-9 w-9 rounded-full object-cover bg-slate-800" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-white truncate">{c.name}</div>
                        <div className="text-[11px] text-slate-300 truncate">{c.personality || c.bio}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl border border-fuchsia-400/20 bg-fuchsia-500/[0.07] px-3 py-2 text-xs text-slate-200">
            <span>{t('wallet.balanceLabel')}</span>
            <span className="font-semibold text-ivory">
              {wallet === null ? '…' : formatCurrency(wallet, 'INR', 2)}
            </span>
          </div>
          {shortOfWallet ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
              {t('wallet.notEnoughHint')}
            </div>
          ) : null}
          <div className="rounded-xl border border-white/10 bg-[#090612] p-3 text-xs space-y-1.5">
            <div className="flex justify-between text-slate-300">
              <span>{isCast ? t('checkout.castTicket') : t('checkout.spectatorPass')}</span>
              <span className="font-semibold text-white">{formatCurrency(gross, 'INR', 2)}</span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>{t('checkout.includesGst')}</span>
              <span>{formatCurrency(gst, 'INR', 2)}</span>
            </div>
            <div className="border-t border-white/10 pt-1.5 flex justify-between font-semibold text-fuchsia-300">
              <span>{t('checkout.totalPayable')}</span>
              <span>{formatCurrency(gross, 'INR', 2)}</span>
            </div>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100 cursor-pointer">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 accent-fuchsia-500"
            />
            <span>{t('checkout.disclosurePlain')}</span>
          </label>

          {error && <div role="alert" className="rounded-lg bg-rose-500/20 px-3 py-2 text-xs text-rose-300">{error}</div>}

          <button
            type="submit"
            disabled={loading || shortOfWallet}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 py-3 font-semibold text-white shadow-lg shadow-fuchsia-600/20 hover:opacity-95 disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {loading ? t('checkout.processing') : t('checkout.payEnterFormatted', { price: formatCurrency(gross) })}
          </button>
        </form>
      </div>
    </div>
  );
}
