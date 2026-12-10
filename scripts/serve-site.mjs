// Previews the public site (site/) on http://127.0.0.1:4790 (`npm run site`; SITE_PORT / HOST to override).
// A plain static server with no dependencies. Unknown paths answer with site/404.html and status 404, the
// way a static host with a 404 page does. It is for local preview only; the site itself is static files.

import './node-version.mjs';
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { isMain } from './is-main.mjs';
import { startServer } from './listen.mjs';

export const SITE_ROOT = resolve(import.meta.dirname, '..', 'site');

export const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

/**
 * Maps a URL path to a file path inside `siteRoot`, or null when the path is malformed or leaves the root.
 * A path that ends in "/" (or is empty) maps to index.html in that folder. The root may be relative or end in "/".
 */
export function resolveSitePath(pathname, siteRoot = SITE_ROOT) {
  // The inside-root check compares against `root + sep`: a relative path or a trailing slash would refuse every file.
  const root = resolve(siteRoot);
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(root, rel));
  return file === root || file.startsWith(root + sep) ? file : null;
}

async function send(res, status, file) {
  const data = await readFile(file);
  res.writeHead(status, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  res.end(data);
}

/** The preview server for the site folder `siteRoot` (tests pass a temporary one). */
export function createSiteServer(siteRoot = SITE_ROOT) {
  // The realpath check below compares against `root + sep` too, so the root is resolved here as well.
  const root = resolve(siteRoot);
  return createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Method not allowed');
    }
    let pathname;
    try {
      ({ pathname } = new URL(req.url, 'http://localhost'));
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Bad request path');
    }
    try {
      let file = resolveSitePath(pathname, root);
      if (file && (await stat(file)).isDirectory()) file = join(file, 'index.html');
      if (!file) throw new Error('outside the site');
      // The check above is lexical and does not see symlinks: resolve both and check again before reading.
      const [realRoot, realFile] = await Promise.all([realpath(root), realpath(file)]);
      if (!realFile.startsWith(realRoot + sep)) throw new Error('outside the site');
      await send(res, 200, realFile);
    } catch {
      try {
        await send(res, 404, join(root, '404.html'));
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
    }
  });
}

export const server = createSiteServer();

if (isMain(import.meta.url)) {
  startServer(server, { label: 'Recipe Bank site', portVar: 'SITE_PORT', port: process.env.SITE_PORT, defaultPort: 4790 });
}
