// The "Add video" dialog. On the local server it queues the video; on the static copy it copies a request instead.
// Supported sources come from the PLATFORMS table in /lib/video.mjs. Other HTTPS pages are accepted only while
// the "web page" box is ticked (allowWeb), and are labelled as a page to check rather than a verified video.
import { parseVideoUrl, addingText, RESOLVE_MS, isInstagramShare, INSTAGRAM_SHARE } from '/lib/video.mjs';
import { analysisRequest } from '/lib/catalog.mjs';
import { recipeHash } from '/lib/nav.mjs';
import { COPIED_MS } from '/lib/press.mjs';
import { $, state, STATIC, PLATFORM, PLATFORM_LIST, toast, renderStats, addQueued, finishRemoval } from './core.js';
import { copyButton, endCopied } from './press.js';
import { renderQueue } from './home.js';

// The dialog's own words for a link it cannot take, here and for the server's 400 (whose text is for API callers).
const UNSUPPORTED = `Not a supported video link. Paste a link from ${PLATFORM_LIST}, or tick “It's a web page” for any other site.`;
const NOT_HTTPS = 'A web page link has to start with https://. Check the link and try again.';
const NOT_PUBLIC = `Not a supported link. Paste a video link from ${PLATFORM_LIST}, or the full https:// address of a public web page.`;

/** What to say about a refused link; `web` is true while "It's a web page" is ticked. */
function refusal(raw, web) {
  if (isInstagramShare(raw)) return INSTAGRAM_SHARE;
  if (!web) return UNSUPPORTED;
  return /^http:/i.test(raw.trim()) ? NOT_HTTPS : NOT_PUBLIC;
}

/** What the hint under the link says about a parsed link (or null). */
function describe(video, raw) {
  if (raw.trim() === '') return '';
  if (!video) return 'Not a supported video link yet';
  if (video.platform === 'web') return '✓ A web page: the agent checks whether it holds a recipe video';
  const label = PLATFORM[video.platform] ?? 'Video';
  return video.id ? `✓ ${label} video` : `✓ ${label} short link (the full link is looked up when it is queued)`;
}

/** `rerender` redraws the current route after the queue changed; `reload` re-reads recipes and queue. */
export function setupAdd({ rerender, reload }) {
  const dlg = $('#add-dialog');
  const url = $('#add-url');
  const web = $('#add-web');
  const hint = $('#add-detect');
  const err = $('#add-error');
  const submit = $('#add-submit');
  const idle = STATIC ? 'Copy request' : 'Add to queue';
  const parse = () => parseVideoUrl(url.value, { allowWeb: web.checked });
  const showHint = () => {
    const v = parse();
    hint.className = 'field-hint' + (v ? ' ok' : '');
    const said = describe(v, url.value);
    if (hint.textContent !== said) hint.textContent = said; // a live region: the same words again would be read again
  };

  $('#open-add').addEventListener('click', () => {
    $('#add-form').reset();
    $('#add-dialog .press-copy-box')?.remove(); // an earlier request, shown because the clipboard was blocked
    hint.textContent = '';
    hint.className = 'field-hint';
    err.textContent = '';
    dlg.showModal();
    url.focus();
  });
  // Closing (Cancel, Escape, or a finished add) forgets the attempt and re-enables the button, so a
  // response that arrives later cannot close a dialog the reader has opened since or move them.
  // The request itself keeps running: the server may already have queued the video, and a 201 still
  // joins the queue and the queue section of the home page.
  let attempt = 0;
  let words; // the timer that changes the busy button's words
  const resetSubmit = () => {
    clearTimeout(words);
    submit.disabled = false;
    submit.removeAttribute('aria-busy');
    endCopied(submit);
    submit.textContent = idle;
  };
  const abandon = () => {
    attempt += 1;
    resetSubmit();
  };
  const current = (token) => token === attempt && dlg.open;
  dlg.addEventListener('close', abandon);
  $('#add-cancel').addEventListener('click', () => dlg.close());
  url.addEventListener('input', showHint);
  web.addEventListener('change', showHint);
  $('#add-intro').textContent = STATIC
    ? `Paste a video link from ${PLATFORM_LIST}. This online copy cannot queue it, so it copies a request you can pass to your research agent.`
    : `Paste a video link from ${PLATFORM_LIST}. It joins the queue, and the research agent writes up the ingredients and steps.`;
  submit.textContent = idle;

  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const video = parse();
    if (STATIC) {
      if (!video) {
        attempt += 1; // a copy just before no longer closes the dialog
        endCopied(submit);
        $('#add-dialog .press-copy-box')?.remove(); // it holds the request for the link before
        err.textContent = refusal(url.value, web.checked);
        return;
      }
      // The dialog closes once its button has read "Copied". A blocked clipboard shows the request in it instead, so
      // it stays open then.
      const token = ++attempt;
      const copied = await copyButton(submit, analysisRequest({ video, note: $('#add-note').value.trim() }), 'Request copied');
      if (copied) setTimeout(() => { if (current(token)) dlg.close(); }, COPIED_MS);
      return;
    }
    const token = ++attempt;
    submit.disabled = true;
    submit.setAttribute('aria-busy', 'true');
    submit.textContent = addingText(video);
    const payload = { url: url.value, note: $('#add-note').value, ...(web.checked ? { allowWeb: true } : {}) };
    try {
      // This video, removed a moment ago, is still on the server while Undo is open: finish that first.
      const removal = finishRemoval(video);
      if (removal) await removal;
      if (!current(token)) return; // cancelled meanwhile: nothing has been asked of the server yet
      const later = addingText(video, RESOLVE_MS);
      if (later !== addingText(video)) words = setTimeout(() => { submit.textContent = later; }, RESOLVE_MS);
      const res = await fetch('/api/queue', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (token === attempt) clearTimeout(words); // answered: a reload below may take a while longer
      const body = await res.json();
      if (res.status === 201 && body.entry) {
        addQueued(body.entry);
        const live = current(token);
        if (live) dlg.close();
        renderStats();
        // Cancelled meanwhile: the reader may be typing in the search, so only the queue section is drawn again.
        if (!live) renderQueue();
        else if (location.hash === '' || location.hash === '#/') rerender();
        else location.hash = '#/';
        if (live) toast(`Queued${body.entry.title ? `: ${body.entry.title}` : ''}`);
        return;
      }
      if (!current(token)) return;
      if (res.status === 409 && body.recipeId) {
        // The recipe may have been written after this page loaded: load it before opening it.
        if (!state.recipes.some((r) => r.id === body.recipeId)) await reload?.().catch(() => {});
        if (!current(token)) return;
        dlg.close();
        // Assigning the hash the page already shows fires no hashchange, so draw the reloaded recipe here.
        const target = recipeHash(body.recipeId);
        if (location.hash === target) rerender();
        else location.hash = target;
        toast('That one is already in the bank');
        return;
      }
      if (res.status === 400) { err.textContent = refusal(payload.url, payload.allowWeb); return; }
      if (!res.ok) { err.textContent = body.error ?? 'Could not add it. Try again.'; return; }
    } catch {
      if (!current(token)) return;
      err.textContent = 'The Recipe Bank server is not answering. Start it with npm start, then try again.';
    } finally {
      if (token === attempt) resetSubmit();
    }
  });
}
