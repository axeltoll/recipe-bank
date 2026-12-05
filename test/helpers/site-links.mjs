// The hosts the public site (site/) may link out to, by exact origin. The site loads nothing from these: they
// are links a visitor follows. Anything else, including a look-alike host, another scheme, a port or
// credentials in the address, is refused.
import { demoUrl } from '../../scripts/sync-site.mjs';

/** The live demo: the read-only copy of the dashboard. site.json demoUrl is this origin, or empty. */
export const DEMO_ORIGIN = 'https://recipe-bank.pages.dev';

/** The repository, the videos in the showcase and the static recipe list, and the live demo (site.json demoUrl). */
export const LINK_ORIGINS = ['https://github.com', 'https://www.youtube.com', DEMO_ORIGIN];

/** The allowed origin a link goes to, or null when the link may not be on the site. */
export function linkOrigin(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  if (url.username || url.password) return null;
  return LINK_ORIGINS.includes(url.origin) ? url.origin : null;
}

/**
 * The origins the pages link to with this site.json, sorted: every allowed origin, without the demo when
 * demoUrl is empty (`npm run site:sync` then removes the demo link). Throws on a bad demoUrl.
 */
export const expectedLinkOrigins = (site) => LINK_ORIGINS.filter((o) => o !== DEMO_ORIGIN || demoUrl(site)).sort();
