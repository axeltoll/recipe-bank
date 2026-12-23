// Recipe packs panel: pick recipes and download a pack or copy a link; open a pack file
// or link and see what importing it would do; import it through the local server.
// Self-contained: mount(element, options) → { destroy() }. Styles: packs.css. Docs: PACKS.md.
// Every string from a pack or a recipe goes through esc(); packs are untrusted input.

import {
  exportPack, serializePack, packFileName, packLink, packFromLink, hasPackLink, readPack, planImport,
  packSource, PackError, MAX_PACK_CHARS,
} from '../../lib/pack.mjs';
import { matchesText } from '../../lib/filter.mjs';
import { FALLBACK, STAMP } from '../../lib/saved-copy.mjs';
import { esc, ensureStylesheet } from './shared.mjs';

export { esc };

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const IMPORTABLE = new Set(['new', 'conflict']);

const STATUS_LABEL = {
  new: 'New',
  conflict: 'New, renamed',
  duplicate: 'Already in your bank',
  invalid: 'Can’t import',
};

// ---------- pure renderers (exported for tests) ----------

/** The recipe picker list. `selected` is a Set of ids; `q` filters by title, creator and tags, read as the main search reads it. */
export function renderPicker(recipes, selected, q = '') {
  const shown = recipes.filter((r) => matchesText([r.title, r.creator?.name, r.creator?.handle, ...(r.tags ?? [])].join(' '), q));
  if (!shown.length) return `<li class="pk-empty">${recipes.length ? 'No recipe matches.' : 'No recipes in the bank yet.'}</li>`;
  return shown.map((r) => `
    <li><label class="pk-row">
      <input type="checkbox" data-pick="${esc(r.id)}" ${selected.has(r.id) ? 'checked' : ''}>
      <span class="pk-name">${esc(r.title)}</span>
      <span class="pk-sub">${esc(r.creator?.name)}</span>
    </label></li>`).join('');
}

/** What a readable pack holds, in one line: "2 new · 1 already in your bank". */
function planSummary(c) {
  return [
    c.new && `${c.new} new`,
    c.conflict && `${c.conflict} renamed`,
    c.duplicate && `${c.duplicate} already in your bank`,
    c.invalid && `${c.invalid} can’t be imported`,
  ].filter(Boolean).join(' · ');
}

/** The import plan. `include` is a Set of pack positions to import; `canImport` shows the button. */
export function renderPlan(plan, { include = new Set(), canImport = false, busy = false } = {}) {
  if (!plan.ok) {
    return `<div class="pk-plan"><p class="pk-error" role="alert">${esc(plan.errors[0] ?? 'This pack cannot be read.')}</p></div>`;
  }
  const summary = planSummary(plan.counts);
  const chosen = plan.items.filter((i) => IMPORTABLE.has(i.status) && include.has(i.index)).length;
  const items = plan.items.map((i) => {
    const importable = IMPORTABLE.has(i.status);
    const detail = {
      new: esc(i.creator),
      conflict: `${esc(i.creator)} · saved as <code>${esc(i.id)}</code> because <code>${esc(i.packId)}</code> is taken`,
      duplicate: i.inBank
        ? `same video as <a href="#/r/${esc(encodeURIComponent(i.duplicateOf ?? ''))}">${esc(i.duplicateOf)}</a>`
        : `same video as <code>${esc(i.duplicateOf)}</code>, earlier in this pack`,
      invalid: '',
    }[i.status];
    return `
      <li class="pk-item" data-status="${esc(i.status)}">
        <label class="pk-row">
          <input type="checkbox" data-include="${i.index}" ${importable ? '' : 'disabled'} ${importable && include.has(i.index) ? 'checked' : ''}>
          <span class="pk-name">${esc(i.title)}</span>
          <span class="pk-badge">${STATUS_LABEL[i.status]}</span>
        </label>
        ${detail ? `<p class="pk-sub">${detail}</p>` : ''}
        ${i.problems.length ? `<ul class="pk-problems">${i.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      </li>`;
  }).join('');
  const action = canImport
    ? `<button type="button" class="pk-btn pk-primary" data-act="import" ${chosen && !busy ? '' : 'disabled'}>${busy ? 'Importing…' : `Import ${plural(chosen, 'recipe')}`}</button>`
    : `<p class="pk-note">This online copy can’t save recipes. To import them, open the pack in a Recipe Bank on a computer of your own.</p>`;
  return `
    <div class="pk-plan">
      <h3 class="pk-plan-title" tabindex="-1">${esc(plan.title)}</h3>
      <p class="pk-sub">${plan.exported ? `Exported ${esc(plan.exported.slice(0, 10))} · ` : ''}${esc(summary)}</p>
      <ul class="pk-items">${items}</ul>
      <div class="pk-actions">${action}</div>
    </div>`;
}

// ---------- mount ----------

/**
 * Mount the packs panel into `element`.
 * options:
 *   recipes      the bank's recipes; fetched from the API when missing
 *   static       true on the static copy (no server: no import); default <html data-static="1">
 *   apiBase      prefix for API calls, default ''
 *   fetch        fetch implementation, default window.fetch
 *   readHash     open a #pack= link from location.hash on mount and on hashchange; default true
 *   onImported   called after a successful import with the created ids, and the recipes the server wrote
 *   explainDisabled  rb.explainDisabled(btn, reason): Import says why it is gray; without it, it is `disabled`
 *   copyButton   optional (button, text, said) => Promise<copied>, in the dashboard rb.copyButton: the Copy link
 *                button reports the copy itself, instead of the status line and the link field
 */
/**
 * The status line after an import: the recipes created, and every recipe the server did not write with its reason
 * (a file that could not be written, an id that is taken), so a failed write never reads as success.
 * Returns [message, kind].
 */
export function importMessage(body) {
  const created = Array.isArray(body?.created) ? body.created.map(String) : [];
  const skipped = (Array.isArray(body?.skipped) ? body.skipped : []).filter((s) => s && s.reason !== 'not selected');
  const parts = [];
  if (created.length) parts.push(`Imported ${plural(created.length, 'recipe')}: ${created.join(', ')}.`);
  if (skipped.length) {
    parts.push(`Not imported: ${skipped.map((s) => `${s.id ?? `recipe ${Number(s.index) + 1}`} (${s.reason ?? 'unknown reason'})`).join('; ')}.`);
  }
  if (!parts.length) return ['Nothing was imported; those recipes are already in your bank.', ''];
  return [parts.join(' '), skipped.length ? 'error' : 'ok'];
}

export function mount(element, options = {}) {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const isStatic = options.static ?? doc.documentElement.dataset.static === '1';
  const canImport = !isStatic;
  const fetchFn = options.fetch ?? win.fetch.bind(win);
  const api = (name) => `${options.apiBase ?? ''}/api/${name}${isStatic ? '.json' : ''}`;
  const uid = `pk${Math.random().toString(36).slice(2, 8)}`;
  const ac = new AbortController();
  const on = (target, type, fn) => target.addEventListener(type, fn, { signal: ac.signal });

  const state = {
    recipes: Array.isArray(options.recipes) ? options.recipes : null,
    picked: new Set(),
    q: '',
    read: null,
    plan: null,
    include: new Set(),
    busy: false,
  };
  let destroyed = false;

  ensureStylesheet(new URL('./packs.css', import.meta.url).href);
  element.classList.add('rb-packs');
  element.innerHTML = `
    <section class="pk-section" aria-labelledby="${uid}-share">
      <h2 id="${uid}-share">Share recipes</h2>
      <p class="pk-sub">Pick recipes, then download them as one pack file or copy a link (links fit a few recipes).</p>
      <label class="pk-field"><span>Pack title</span>
        <input type="text" data-el="title" maxlength="120" placeholder="e.g. Weeknight chicken"></label>
      <div class="pk-toolbar">
        <input type="search" data-el="q" placeholder="Find a recipe…" aria-label="Find a recipe">
        <button type="button" class="pk-btn" data-act="all">Select shown</button>
        <button type="button" class="pk-btn" data-act="none">Clear</button>
      </div>
      <ul class="pk-list" data-el="pick" aria-label="Recipes"><li class="pk-empty pk-loading">Loading recipes…</li></ul>
      <div class="pk-actions">
        <button type="button" class="pk-btn pk-primary" data-act="download">Download pack</button>
        <button type="button" class="pk-btn" data-act="link"${options.copyButton ? ` aria-describedby="${uid}-link"` : ''}>Copy link</button>
        <span class="pk-sub" data-el="count"></span>
      </div>
      ${options.copyButton ? `<p class="pk-sub" id="${uid}-link">${isStatic
        ? 'Anyone who opens a copied link can see the recipes in it here. To import them, paste the link into a Recipe Bank on a computer of your own.'
        : 'Anyone who opens a copied link can import the recipes in it.'}</p>` : ''}
      <p class="pk-status" data-el="share-status" role="status"></p>
      <input class="pk-linkout" data-el="link-out" type="text" readonly hidden aria-label="Pack link">
    </section>
    <section class="pk-section" aria-labelledby="${uid}-import">
      <h2 id="${uid}-import">Import a pack</h2>
      <p class="pk-sub">Open a pack file or paste a pack link to see what it holds. Recipes whose video is already in your bank are skipped; nothing is overwritten.</p>
      <label class="pk-field"><span>Pack file</span>
        <input type="file" data-el="file" accept=".json,application/json"></label>
      <form class="pk-toolbar" data-el="link-form">
        <input type="url" data-el="link" placeholder="…or paste a pack link" aria-label="Pack link to open">
        <button type="submit" class="pk-btn">Open link</button>
      </form>
      <div data-el="plan"></div>
      <p class="pk-said" data-el="plan-said" role="status"></p>
      <p class="pk-status" data-el="import-status" role="status"></p>
    </section>`;

  const $ = (name) => element.querySelector(`[data-el="${name}"]`);
  const setStatus = (name, msg, kind = '') => {
    const el = $(name);
    if (!el) return;
    el.textContent = msg;
    el.dataset.kind = kind;
  };

  // ----- data -----
  async function ensureRecipes() {
    if (state.recipes) return state.recipes;
    const res = await fetchFn(api('recipes'));
    if (!res.ok) throw new Error(`recipes: HTTP ${res.status}`);
    // The offline worker's empty stand-in (no network, no stored copy) is no answer: the bank is not empty.
    if (res.headers?.has(FALLBACK)) throw new Error('recipes: no network and no saved copy');
    const body = await res.json();
    state.stored = Boolean(res.headers?.has(STAMP)); // the worker's copy, from some time before
    state.recipes = Array.isArray(body.recipes) ? body.recipes : [];
    return state.recipes;
  }
  const sorted = () => [...(state.recipes ?? [])].sort((a, b) => String(a.title).localeCompare(String(b.title)));

  // ----- share -----
  function renderCount() {
    $('count').textContent = state.picked.size ? `${plural(state.picked.size, 'recipe')} picked` : '';
  }
  function renderShare() {
    if (!state.recipes) return;
    $('pick').innerHTML = renderPicker(sorted(), state.picked, state.q);
    renderCount();
  }
  function currentPack() {
    const recipes = sorted().filter((r) => state.picked.has(r.id));
    return exportPack(recipes, { title: $('title').value });
  }
  function download() {
    const pack = currentPack();
    const url = URL.createObjectURL(new Blob([serializePack(pack)], { type: 'application/json' }));
    const a = doc.createElement('a');
    a.href = url;
    a.download = packFileName(pack);
    doc.body.append(a);
    a.click();
    a.remove();
    win.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('share-status', `Downloaded ${a.download} with ${plural(pack.recipes.length, 'recipe')}.`, 'ok');
  }
  async function copyLink(btn) {
    if (destroyed) return;
    const link = packLink(currentPack(), win.location.href);
    if (options.copyButton) {
      setStatus('share-status', ''); // an earlier message: the button reports this one
      await options.copyButton(btn, link, 'Link copied');
      return;
    }
    const out = $('link-out');
    if (!out) return;
    out.value = link;
    try {
      await win.navigator.clipboard.writeText(link);
      if (destroyed) return;
      out.hidden = true;
      setStatus('share-status', `Link copied. Anyone who opens it can ${isStatic ? 'see these recipes here' : 'import these recipes'}.`, 'ok');
    } catch {
      if (destroyed) return;
      out.hidden = false;
      out.select();
      setStatus('share-status', 'Copy the link below.', '');
    }
  }
  const shareAction = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      if (destroyed) return;
      if (!(e instanceof PackError)) throw e;
      const out = $('link-out');
      if (out) out.hidden = true;
      element.querySelector('.press-copy-box')?.remove(); // an earlier link, shown by copyButton
      setStatus('share-status', e.code === 'empty' ? 'Pick at least one recipe first.' : e.message, 'error');
    }
  };

  // ----- import -----
  async function showRead(read) {
    if (destroyed) return;
    state.read = read;
    setStatus('import-status', '');
    try {
      await ensureRecipes();
    } catch {
      if (destroyed) return;
      // Without the bank we can still show the pack; duplicates just aren't detected.
      setStatus('import-status', 'Couldn’t load your recipes, so duplicates are not checked.', 'error');
    }
    if (destroyed) return;
    showPlan(read, state.recipes ?? [], true);
  }
  /** Plan `read` against `bank` and draw it. `opened`: the reader has just opened it. */
  function showPlan(read, bank, opened = false) {
    state.read = read;
    state.plan = planImport(read, bank);
    state.include = new Set(state.plan.items.filter((i) => IMPORTABLE.has(i.status)).map((i) => i.index));
    renderImport(opened);
    renderShare();
  }
  let sayTimer;
  function renderImport(opened = false) {
    $('plan').innerHTML = state.plan ? renderPlan(state.plan, { include: state.include, canImport, busy: state.busy }) : '';
    // Only this line is read out, and only when it changes: each tick draws the whole list again. An unreadable pack
    // has an alert of its own.
    const said = state.plan?.ok ? `${state.plan.title}: ${planSummary(state.plan.counts)}` : '';
    const line = $('plan-said');
    clearTimeout(sayTimer);
    if (line.textContent !== said) line.textContent = said;
    else if (opened && said) {
      // Another pack with the same title and counts: a live region speaks when its text changes (ui/press.js announce).
      line.textContent = '';
      sayTimer = setTimeout(() => { line.textContent = said; }, 50);
    }
    if (!options.explainDisabled || state.busy) return; // while an import runs the button stays `disabled`
    const btn = element.querySelector('[data-act="import"]');
    if (!btn?.disabled) return;
    btn.disabled = false;
    options.explainDisabled(btn, state.plan.items.some((i) => IMPORTABLE.has(i.status))
      ? 'Tick at least one recipe'
      : 'No recipe in this pack can be imported');
  }
  async function openFile(file) {
    if (!file || destroyed) return;
    if (file.size > MAX_PACK_CHARS * 4) {
      state.plan = null;
      renderImport();
      return setStatus('import-status', 'That file is far too large to be a recipe pack.', 'error');
    }
    const text = await file.text();
    if (destroyed) return;
    await showRead(readPack(text));
  }
  /**
   * Import redraws the plan (and keeps the button `disabled` while it runs), which takes keyboard focus away with the
   * pressed button. Focus that went with it comes back to the Import button, or to the pack's title when that button
   * cannot take it. Focus the reader has moved on to meanwhile stays where it is.
   */
  function regainFocus() {
    const at = doc.activeElement;
    if (at && at !== doc.body) return;
    const btn = element.querySelector('[data-act="import"]');
    (btn && !btn.disabled ? btn : element.querySelector('.pk-plan-title'))?.focus?.({ preventScroll: true });
  }
  /** `bank` with the recipes the server just wrote, each once. */
  function withImported(bank, imported) {
    const known = new Set(imported.map((r) => r.id));
    return [...bank.filter((r) => !known.has(r.id)), ...imported];
  }
  async function doImport() {
    if (!state.read || state.busy || destroyed) return;
    state.busy = true;
    renderImport();
    const { read, plan } = state;
    const include = new Set(state.include); // as it is sent: the ticks can change while the import runs
    let res;
    let body;
    try {
      res = await fetchFn(`${options.apiBase ?? ''}/api/packs/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // The pack as the user gave it (file text or link JSON), not the cleaned copy: the server measures
        // the size limit on it, and canonical links can make the cleaned copy too large.
        body: JSON.stringify({ pack: packSource(read), include: [...include] }),
      });
      body = (await res.json().catch(() => null)) ?? {};
    } catch {
      state.busy = false;
      if (destroyed) return;
      setStatus('import-status', 'The Recipe Bank server is not answering. Start it with npm start, then try again.', 'error');
      renderImport();
      return regainFocus();
    }
    state.busy = false;
    if (!res.ok) {
      if (destroyed) return;
      setStatus('import-status', body.error ?? `Import failed (HTTP ${res.status}).`, 'error');
      renderImport();
      return regainFocus();
    }
    const created = Array.isArray(body.created) ? body.created.map(String) : [];
    const [message, kind] = importMessage(body);
    // What the server wrote: the chosen recipes it did not list as skipped, in pack order, as `created` is.
    const notWritten = new Set((Array.isArray(body.skipped) ? body.skipped : []).map((s) => s?.index).filter(Number.isInteger));
    const written = plan.items.filter((i) => i.recipe && IMPORTABLE.has(i.status) && include.has(i.index) && !notWritten.has(i.index));
    const imported = written.map((i, n) => ({ ...i.recipe, id: written.length === created.length ? created[n] : i.id }))
      .filter((r) => created.includes(r.id));
    const previous = state.recipes;
    state.recipes = null; // reload so the plan shows the new recipes as already in the bank
    // The bank reload is not a DOM write: leaving #/packs must still pick up the new files.
    try {
      options.onImported?.(created, imported);
    } catch {
      // The page's own reload failing does not undo the import.
    }
    if (destroyed) return;
    let bank;
    try {
      bank = await ensureRecipes();
      // With the network gone since, the offline worker answers with an older bank: the one we had is newer.
      if (state.stored && previous) bank = previous;
      bank = withImported(bank, imported);
      state.recipes = bank;
    } catch {
      // The import itself succeeded: keep the bank we had, plus what was just written, so nothing reads as new
      // and the share list offers it. With no bank loaded before, leave it unset so the next open asks again.
      bank = withImported(previous ?? [], imported);
      state.recipes = previous ? bank : null;
    }
    if (destroyed) return;
    showPlan(state.read, bank); // a pack opened meanwhile stays open
    // What was imported and what was not, and why.
    setStatus('import-status', message, kind);
    regainFocus();
  }
  function fromHash() {
    if (options.readHash === false || !hasPackLink(win.location.hash)) return;
    showRead(packFromLink(win.location.hash));
  }

  // ----- events -----
  on(element, 'input', (e) => {
    if (e.target === $('q')) {
      state.q = e.target.value;
      renderShare();
    }
  });
  on(element, 'change', (e) => {
    const t = e.target;
    if (t.dataset.pick != null) {
      t.checked ? state.picked.add(t.dataset.pick) : state.picked.delete(t.dataset.pick);
      // The box already shows its state: redrawing the list would replace it and drop keyboard focus.
      renderCount();
    } else if (t.dataset.include != null) {
      const i = Number(t.dataset.include);
      t.checked ? state.include.add(i) : state.include.delete(i);
      // The Import button counts the ticked recipes, so the plan is redrawn: focus goes back to the new box.
      renderImport();
      element.querySelector(`[data-include="${i}"]`)?.focus();
    } else if (t === $('file')) {
      const file = t.files?.[0];
      t.value = ''; // so choosing the same file again (fixed on disk, or a retry) fires change again
      openFile(file).catch(() => { if (!destroyed) setStatus('import-status', 'Couldn’t read that file. Choose a pack file made with Download pack.', 'error'); });
    }
  });
  on(element, 'click', (e) => {
    const btn = e.target.closest?.('[data-act]');
    const act = btn && element.contains(btn) ? btn.dataset.act : null;
    if (act === 'all') {
      for (const box of element.querySelectorAll('[data-pick]')) state.picked.add(box.dataset.pick);
      renderShare();
    } else if (act === 'none') {
      state.picked.clear();
      renderShare();
    } else if (act === 'download') shareAction(download)();
    else if (act === 'link') shareAction(() => copyLink(btn))();
    else if (act === 'import') doImport();
  });
  on(element, 'submit', (e) => {
    if (e.target !== $('link-form')) return;
    e.preventDefault();
    const value = $('link').value;
    if (value.trim()) showRead(packFromLink(value));
  });
  on(win, 'hashchange', fromHash);

  ensureRecipes()
    .then(() => { if (!destroyed) renderShare(); })
    .catch(() => {
      if (!destroyed) $('pick').innerHTML = '<li class="pk-empty">Couldn’t load the recipes. Reload the page to try again.</li>';
    });
  fromHash();

  return {
    destroy() {
      destroyed = true;
      ac.abort();
      clearTimeout(sayTimer);
      element.innerHTML = '';
      element.classList.remove('rb-packs');
    },
  };
}
