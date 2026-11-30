// The hosts the public site (site/) may link out to, by exact origin. The site loads nothing from these: they
// are links a visitor follows. Anything else, including a look-alike host, another scheme, a port or
// credentials in the address, is refused.

/** The repository, the videos in the showcase and the static recipe list, and the live demo (site.json demoUrl). */
export const LINK_ORIGINS = ['https://github.com', 'https://www.youtube.com', 'https://recipe-bank.pages.dev'];

/** The allowed origin a link goes to, or null when the link may not be on the site. */
export function linkOrigin(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  if (url.username || url.password) return null;
  return LINK_ORIGINS.includes(url.origin) ? url.origin : null;
}
