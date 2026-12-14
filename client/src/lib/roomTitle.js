import { storyCopy } from '../i18n/storyCopy.js';

// A room made from a story keeps that story's name. The world cards already
// show the localized story title, so the room rows and the room header must
// show the same name; otherwise one story appears under two names in one UI.
// A room the Master renamed keeps its own name.
export function roomDisplayTitle(room, appLanguage) {
  const raw = String(room?.title || '').trim();
  const slug = room?.theme?.slug;
  const storyTitle = slug ? storyCopy(slug, appLanguage)?.title : null;
  const themeTitle = String(room?.theme?.title || '').trim();
  if (storyTitle && (!raw || raw === themeTitle)) return storyTitle;
  return raw || storyTitle || themeTitle;
}
