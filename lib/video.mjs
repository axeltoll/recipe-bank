// Shared video-URL helpers. Imported by the server, the validator and the browser
// (served at /lib/video.mjs), so keep this file dependency-free and DOM-free.

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Platform labels and public embed capability (individual posts may be private). */
export const PLATFORMS = Object.freeze([
  { id: 'youtube', label: 'YouTube', embeds: true },
  { id: 'tiktok', label: 'TikTok', embeds: true },
  { id: 'instagram', label: 'Instagram', embeds: true },
  { id: 'facebook', label: 'Facebook', embeds: true },
  { id: 'pinterest', label: 'Pinterest', embeds: true },
  { id: 'x', label: 'X', embeds: false },
  { id: 'web', label: 'Web page', embeds: false },
].map(Object.freeze));
// Exact country domains, rather than a suffix match that could trust look-alikes.
const PINTEREST_DOMAINS = new Set([
  'com', 'at', 'be', 'ca', 'ch', 'cl', 'co.kr', 'co.uk', 'com.au', 'com.mx',
  'de', 'dk', 'es', 'fr', 'ie', 'in', 'it', 'jp', 'nz', 'ph', 'pt', 'ru', 'se',
]);

// The root, www. or a two-letter language subdomain (br.pinterest.com, de.pinterest.com) of those domains.
function isPinterestHost(hostname) {
  const host = hostname.replace(/^(?:www|[a-z]{2})\./, '');
  return host.startsWith('pinterest.') && PINTEREST_DOMAINS.has(host.slice('pinterest.'.length));
}

// A Map, so a host named "constructor" or "__proto__" can never match an inherited property.
const SHORT_HOSTS = new Map([['fb.watch', 'facebook'], ['pin.it', 'pinterest'], ['vm.tiktok.com', 'tiktok'], ['vt.tiktok.com', 'tiktok']]);

// A web page needs a real public host name: dotted, not an IPv4 or IPv6 literal.
function isPublicHostName(hostname) {
  return hostname.includes('.') && !/^\d+(?:\.\d+){3}$/.test(hostname) && !hostname.startsWith('[');
}

// Query pairs that only say where a click came from. The sharing site adds them, never the page itself:
// campaign tags (utm_*) and the click ids of Meta (fbclid), Google Ads (gclid) and Microsoft Ads (msclkid).
const TRACKING_PAIR = /^(?:utm_[^=]*|fbclid|gclid|msclkid)(?:=|$)/;

/**
 * A web page in its normal form, so two pastes of one page are one source: no trailing dot on the host, no
 * tracking pairs, no empty "?" or "#", no text fragment ("#:~:text=", which the browser keeps from the page),
 * and upper-case hex digits in escapes. Everything else that could pick a video on the page stays: www.,
 * path case, a trailing slash, other parameters as written and in order, and the fragment.
 */
function webPage(u, hostname) {
  u.hostname = hostname;
  // The setters drop one leading "?" or "#", so each is given its own: "??id=3" and "##x" stay as written.
  const query = u.search.slice(1).split('&').filter((pair) => !TRACKING_PAIR.test(pair)).join('&');
  u.search = query && `?${query}`;
  const hash = u.hash.slice(1);
  const directive = hash.indexOf(':~:');
  const fragment = directive >= 0 ? hash.slice(0, directive) : hash;
  u.hash = fragment && `#${fragment}`;
  return { platform: 'web', id: null, url: u.href.replace(/%[0-9a-f]{2}/gi, (s) => s.toUpperCase()) };
}

/** A web address without a password or a port of its own: the only kind a video link can be. */
const isPlainHttp = (u) => ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && !u.port;
const isShareWord = (part) => String(part).toLowerCase() === 'share';

/** Is this a link from Instagram's Share button (/share/reel/<token>/)? parseVideoUrl refuses it: see there. */
export function isInstagramShare(input) {
  try {
    const u = new URL(String(input).trim());
    if (!isPlainHttp(u)) return false;
    return /^(?:(?:www|m)\.)?instagram\.com\.?$/.test(u.hostname) && isShareWord(u.pathname.split('/').find(Boolean));
  } catch {
    return false;
  }
}

/** What to say about such a link. */
export const INSTAGRAM_SHARE = 'This is an Instagram share link, which does not say which post it is. Open it and copy the address of the post.';

/**
 * Parse a video URL into { platform, id, url }.
 * Default: supported platform links only. allowWeb explicitly permits other
 * HTTPS pages as link-only sources; it does not verify that they contain video.
 */
export function parseVideoUrl(input, { allowWeb = false } = {}) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  if (!isPlainHttp(u)) return null;
  // "www.facebook.com." is the same host as "www.facebook.com": one trailing dot must not escape the lists.
  const hostname = u.hostname.replace(/\.$/, '');
  if (hostname.endsWith('.')) return null; // "example.com.." is no host name
  const host = hostname.replace(/^(www|m)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);

  // Short links need a redirect to resolve (lib/video-resolver.mjs). They are kept as
  // https://<host>/<code>: an http: link could never be resolved, and neither a share query (?si=…)
  // nor a trailing slash may make the same link a different queue entry.
  const shortPlatform = SHORT_HOSTS.get(hostname);
  if (shortPlatform) {
    const code = u.pathname.match(/^\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    if (code) return { platform: shortPlatform, id: null, url: `https://${hostname}/${code}` };
    // A full video URL on a TikTok short host is still parsed below; other short hosts have no other shape.
    if (shortPlatform !== 'tiktok') return null;
  }

  if (host === 'youtu.be' && YT_ID.test(parts[0] ?? '')) {
    return youtube(parts[0]);
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    const v = u.searchParams.get('v');
    if (v && YT_ID.test(v)) return youtube(v);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && YT_ID.test(parts[1] ?? '')) {
      return youtube(parts[1]);
    }
    return null;
  }
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const i = parts.indexOf('video');
    if (i >= 0 && /^\d+$/.test(parts[i + 1] ?? '')) {
      const handle = parts.find((p) => p.startsWith('@')) ?? '';
      return {
        platform: 'tiktok',
        id: parts[i + 1],
        url: `https://www.tiktok.com/${handle ? handle + '/' : ''}video/${parts[i + 1]}`,
      };
    }
    // The app's share sheet also gives https://www.tiktok.com/t/<code>/: a short link like vm.tiktok.com.
    const code = u.pathname.match(/^\/t\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    return code ? { platform: 'tiktok', id: null, url: `https://www.tiktok.com/t/${code}` } : null;
  }
  if (host === 'instagram.com') {
    // A post opened from a profile has the user name first: /<user>/reel/<code>/, /<user>/p/<code>/.
    // /share/reel/<token>/ and /share/p/<token>/ (Instagram's Share button) look the same, but the token is not
    // the post's shortcode, so they are refused instead of stored as a post that does not exist.
    const kinds = ['reel', 'reels', 'p', 'tv'];
    const at = kinds.includes(parts[0]) ? 0
      : !isShareWord(parts[0]) && /^[A-Za-z0-9._]{1,30}$/.test(parts[0] ?? '') && kinds.includes(parts[1]) ? 1 : -1;
    const code = at < 0 ? '' : parts[at + 1] ?? '';
    // A shortcode is letters, digits, "_" and "-". Anything else (an encoded "/", a quote) would
    // reach the embed iframe path and the capture folder name, so it is refused.
    // /reels/audio/<id>/ is the page of a sound, not a post.
    if (/^[A-Za-z0-9_-]+$/.test(code) && !(parts[at] === 'reels' && code.toLowerCase() === 'audio')) {
      return { platform: 'instagram', id: code, url: `https://www.instagram.com/reel/${code}/` };
    }
    return null;
  }
  if (['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com'].includes(hostname)) {
    // Share links (/share/r/<token>/ for reels, /share/v/<token>/ for videos) are short links like fb.watch.
    const share = u.pathname.match(/^\/share\/([rv])\/([A-Za-z0-9_-]+)\/?$/);
    if (share) return { platform: 'facebook', id: null, url: `https://www.facebook.com/share/${share[1]}/${share[2]}` };
    const id = /^\/watch\/?$/.test(u.pathname) ? u.searchParams.get('v')
      : u.pathname.match(/^\/(?:reel|[^/]+\/videos)\/(\d+)\/?$/)?.[1];
    return /^\d+$/.test(id ?? '')
      ? { platform: 'facebook', id, url: `https://www.facebook.com/watch/?v=${id}` }
      : null;
  }
  if (isPinterestHost(hostname)) {
    // "/pin/<id>/sent/" is where a shared pin.it link lands; "/pin/<title-slug>--<id>/" is the same pin.
    const id = u.pathname.match(/^\/pin\/(?:[^/]*--)?(\d+)(?:\/sent)?\/?$/)?.[1];
    return id ? { platform: 'pinterest', id, url: `https://www.pinterest.com/pin/${id}/` } : null;
  }
  if (['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(hostname)) {
    // The share sheet often adds /video/1 or /photo/1: the post is the same. /i/web/status/<id> has no user name.
    const match = u.pathname.match(/^\/(?:([A-Za-z0-9_]{1,15})|i\/web)\/status\/(\d+)(?:\/(?:video|photo)\/\d+)?\/?$/);
    if (!match) return null;
    return { platform: 'x', id: match[2], url: `https://x.com/${match[1] ?? 'i/web'}/status/${match[2]}` };
  }
  // Invalid links on known services (including redirector subdomains) must not
  // silently become web sources. No network requests are made for web pages.
  const serviceHosts = ['youtube.com', 'youtube-nocookie.com', 'youtu.be', 'tiktok.com',
    'instagram.com', 'facebook.com', 'fb.watch', 'pin.it', 'x.com', 'twitter.com'];
  const serviceHost = serviceHosts.some((h) => hostname === h || hostname.endsWith(`.${h}`))
    || hostname.split('.').includes('pinterest');
  if (allowWeb === true && u.protocol === 'https:' && !serviceHost && isPublicHostName(hostname)) {
    return webPage(u, hostname);
  }
  return null;
}

function youtube(id) {
  return { platform: 'youtube', id, url: `https://www.youtube.com/shorts/${id}` };
}

/** iframe src for an embeddable player, or null (also for an id the parser would not give). `start` is in seconds. */
export function embedUrl(video, { start = 0, autoplay = false } = {}) {
  if (!video?.id) return null;
  switch (video.platform) {
    case 'youtube': {
      if (!YT_ID.test(video.id)) return null;
      const q = new URLSearchParams({ rel: '0', modestbranding: '1', playsinline: '1' });
      if (start > 0) q.set('start', String(Math.floor(start)));
      if (autoplay) q.set('autoplay', '1');
      return `https://www.youtube-nocookie.com/embed/${video.id}?${q}`;
    }
    case 'tiktok':
      return /^\d+$/.test(video.id) ? `https://www.tiktok.com/embed/v2/${video.id}` : null;
    case 'instagram':
      return /^[A-Za-z0-9_-]+$/.test(video.id) ? `https://www.instagram.com/reel/${video.id}/embed` : null;
    case 'facebook': {
      if (!/^\d+$/.test(video.id)) return null;
      const q = new URLSearchParams({ href: `https://www.facebook.com/watch/?v=${video.id}`, show_text: 'false' });
      return `https://www.facebook.com/plugins/video.php?${q}`;
    }
    case 'pinterest':
      return /^\d+$/.test(video.id) ? `https://assets.pinterest.com/ext/embed.html?id=${video.id}` : null;
    default:
      return null;
  }
}

/** Poster image URL, or null when the platform has no stable public thumbnail. */
export function thumbnailUrl(video) {
  if (video?.platform === 'youtube' && YT_ID.test(video.id ?? '')) {
    return `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
  }
  return null;
}

/**
 * Stable key used to dedupe recipes and queue entries: `<platform>:<id>`, or for web pages and unresolved
 * short links their URL in the parser's normal form, so a stored "http://pin.it/AbC?si=1" and a new
 * "https://pin.it/AbC" are the same video. An entry stored without its id gets the id its link gives.
 */
export function videoKey(video) {
  // An object in a hand-edited file (even {"toString": 1}) gives a key that matches nothing, never a throw.
  const part = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v));
  if (video?.id) return `${part(video.platform)}:${part(video.id)}`;
  const url = video?.url ?? '';
  const parsed = parseVideoUrl(url, { allowWeb: video?.platform === 'web' });
  if (parsed?.id) return `${parsed.platform}:${parsed.id}`;
  return parsed?.url ?? url;
}

/** The platforms whose video titles the server looks up when a video is queued (`oembed` in server.mjs). */
export const TITLE_LOOKUP = Object.freeze(['youtube', 'tiktok', 'pinterest', 'x']);

/** How long the server tries to resolve a short link before it goes on without (lib/video-resolver.mjs). */
export const RESOLVE_MS = 3000;

/**
 * What the Add button says `ms` after the request was sent. The server answers once, at the end, so the words come
 * from the link: a short link is resolved first, then the title is looked up where the platform has a lookup.
 */
export function addingText(video, ms = 0) {
  const lookup = TITLE_LOOKUP.includes(video?.platform);
  const short = Boolean(video) && video.platform !== 'web' && !video.id;
  if (short && !(lookup && ms >= RESOLVE_MS)) return 'Checking the link…';
  return lookup ? 'Looking up the title…' : 'Adding…';
}
