export function enumLabel(t, group, value) {
  if (!value) return '';
  return t(`${group}.${value}`) || String(value).replaceAll('_', ' ');
}
