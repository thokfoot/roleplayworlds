/**
 * The name a person chose in their profile. A staff tag such as
 * "Arya (Safety Lead)" or a story role can stick to a display name; the header
 * shows the person's own name, not the job it was attached to.
 */
export function profileName(user) {
  const raw = String(user?.display_name || user?.username || '').trim();
  if (!raw) return '';
  const withoutRoleTag = raw.replace(/\s*\([^()]{2,40}\)\s*$/, '').trim();
  return withoutRoleTag || raw;
}
