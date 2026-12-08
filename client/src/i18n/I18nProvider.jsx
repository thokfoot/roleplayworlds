import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { LOCALE_REGISTRY, getLocaleMeta, messages, translate, setActiveLanguage } from './index';

const I18nContext = createContext(null);
const STORAGE_KEY = 'rw_app_language';

export function I18nProvider({ children }) {
  const [appLanguage, setAppLanguageState] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY) || 'en';
    return messages[saved]?._meta?.complete ? saved : 'en';
  });

  const setAppLanguage = useCallback((code) => {
    const safe = messages[code]?._meta?.complete ? code : 'en';
    setAppLanguageState(safe);
    localStorage.setItem(STORAGE_KEY, safe);
  }, []);

  useEffect(() => {
    const meta = getLocaleMeta(appLanguage);
    setActiveLanguage(appLanguage);
    document.documentElement.lang = appLanguage;
    document.documentElement.dir = meta.dir || 'ltr';
    const title = translate(appLanguage, 'app.documentTitle').text
      || translate(appLanguage, 'app.name').text;
    if (title) document.title = title;
  }, [appLanguage]);

  const locale = getLocaleMeta(appLanguage);
  const intlTag = locale.intl || appLanguage;
  const isComplete = Boolean(messages[appLanguage]?._meta?.complete);

  const t = useCallback((key, vars) => {
    const res = translate(appLanguage, key, vars);
    return res.missing ? '' : res.text;
  }, [appLanguage]);

  const formatNumber = useCallback((value) => {
    const num = Number(value);
    if (Number.isNaN(num)) return String(value ?? '');
    return new Intl.NumberFormat(intlTag).format(num);
  }, [intlTag]);

  const formatCurrency = useCallback((amount, currency = 'INR', decimals = null) => {
    const num = Number(amount);
    if (Number.isNaN(num)) return String(amount ?? '');
    const frac = decimals !== null ? decimals : Number.isInteger(num) ? 0 : 2;
    return new Intl.NumberFormat(intlTag, {
      style: 'currency',
      currency,
      minimumFractionDigits: frac,
      maximumFractionDigits: frac
    }).format(num);
  }, [intlTag]);

  const formatDate = useCallback((value) => {
    if (!value) return '';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return new Intl.DateTimeFormat(intlTag, { dateStyle: 'medium' }).format(d);
  }, [intlTag]);

  const formatTime = useCallback((value) => {
    if (!value) return '';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return new Intl.DateTimeFormat(intlTag, { timeStyle: 'short' }).format(d);
  }, [intlTag]);

  const formatDateTime = useCallback((value) => {
    if (!value) return '';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return new Intl.DateTimeFormat(intlTag, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  }, [intlTag]);

  const value = useMemo(() => ({
    appLanguage,
    setAppLanguage,
    t,
    locale,
    isComplete,
    registry: LOCALE_REGISTRY,
    messages,
    formatNumber,
    formatCurrency,
    formatDate,
    formatTime,
    formatDateTime
  }), [appLanguage, setAppLanguage, t, locale, isComplete, formatNumber, formatCurrency, formatDate, formatTime, formatDateTime]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
