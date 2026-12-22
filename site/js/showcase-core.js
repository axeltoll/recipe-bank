// Pure logic and HTML strings for the site's recipe showcase. No DOM access, so node:test can run it.
// The filter rules mirror the dashboard (public/app.js): "Has all" / "Has any" over ingredient keys, plus a
// word search over title, summary, creator, tags, component names and ingredients.

export const PLATFORM = {
  youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', pinterest: 'Pinterest', x: 'X',
};
export const BASIS_LABEL = {
  'on-screen': 'shown on screen',
  spoken: 'said in the video',
  description: 'from the video description',
  unstated: 'amount not given',
};
export const CHIP_LIMIT = 10;

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);
/** Seconds → "m:ss", or "h:mm:ss" from an hour on, like the dashboard (lib/format.mjs). Bad input reads as 0:00. */
export function mmss(t) {
  const s = Number.isFinite(t) && t > 0 ? Math.floor(t) : 0;
  const ss = String(s % 60).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}:${ss}`;
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${ss}`;
}
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/**
 * An absolute http: or https: URL in the form the browser will use, or null for anything else
 * (javascript:, data:, vbscript:, relative or broken text). The same function as safeUrl in
 * lib/format.mjs; the site may not import from outside site/, and test/safe-url.test.mjs checks both.
 */
export function safeUrl(value) {
  if (typeof value !== 'string') return null;
  let u;
  try {
    u = new URL(value.trim());
  } catch {
    return null;
  }
  return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
}

/** Unique ingredient filter keys of a recipe, in first-seen order. */
export function recipeKeys(r) {
  const keys = new Set();
  for (const c of r.components) for (const i of c.ingredients) keys.add(i.key);
  return [...keys];
}

export const stepCount = (r) => r.components.reduce((n, c) => n + c.steps.length, 0);

/** True when the recipe passes the ingredient filter (mode 'all' or 'any') and every search word. */
export function matches(r, { q = '', keys = [], mode = 'all' } = {}) {
  const own = recipeKeys(r);
  const sel = [...keys];
  if (sel.length) {
    const ok = mode === 'all' ? sel.every((k) => own.includes(k)) : sel.some((k) => own.includes(k));
    if (!ok) return false;
  }
  const query = String(q ?? '').trim().toLowerCase();
  if (!query) return true;
  const hay = [
    r.title, r.summary, r.creator.name, ...(r.tags ?? []),
    ...r.components.flatMap((c) => [c.name, ...c.ingredients.flatMap((i) => [i.item, i.key])]),
  ].join(' ').toLowerCase();
  return query.split(/\s+/).every((w) => hay.includes(w));
}

export const filterRecipes = (recipes, filter) => recipes.filter((r) => matches(r, filter));

/**
 * What the list says when nothing matches. It names the search only when there is search text, and offers
 * switching mode only when it could help (Has all with more than one ingredient picked).
 */
export function emptyMessage({ q = '', keys = [], mode = 'all' } = {}) {
  const picked = keys.size ?? keys.length;
  const searched = String(q ?? '').trim() !== '';
  if (!picked) return 'No recipe matches that search. Try other words, or clear the search.';
  // One ingredient: Has all and Has any find the same recipes, so switching cannot help.
  if (picked === 1) {
    return searched
      ? 'No recipe has that ingredient and matches the search. Try other words, or clear the search.'
      : 'No recipe has that ingredient. Try another one.';
  }
  if (mode === 'all') {
    return searched
      ? 'No recipe has all of those and matches the search. Try other words, removing an ingredient or switching to Has any.'
      : 'No recipe has all of those. Try removing an ingredient or switching to Has any.';
  }
  return searched
    ? 'No recipe has any of those and matches the search. Try other words, or clear the search.'
    : 'No recipe has any of those. Try other ingredients.';
}

/**
 * The recipe to keep open after the list is filtered: the open one while it still matches, else the first
 * match, else null (nothing matches, so nothing is open).
 */
export function activeAfterFilter(found, activeId) {
  if (found.some((r) => r.id === activeId)) return activeId;
  return found[0]?.id ?? null;
}

/** [[key, recipeCount], ...] sorted by count (high first), then by key. */
export function keyCounts(recipes) {
  const counts = new Map();
  for (const r of recipes) for (const k of recipeKeys(r)) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The second watchUrl() starts the video at, or 0 when its link cannot carry a start time (only YouTube can). */
export function startSecond(video, t = 0) {
  const start = Math.floor(Number(t) || 0);
  return video?.platform === 'youtube' && video.id && start > 0 ? start : 0;
}

/**
 * Link to the video on its platform. YouTube links start at second `t` when it is above zero.
 * '' when the recipe's URL is not a safe http(s) link.
 */
export function watchUrl(video, t = 0) {
  const start = startSecond(video, t);
  if (start) return `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}&t=${start}s`;
  return safeUrl(video?.url) ?? '';
}

/** The same plain-text shopping list the dashboard copies. */
export function shoppingList(r) {
  const lines = [`${r.title}`];
  for (const c of r.components) {
    if (!c.ingredients.length) continue;
    if (r.components.length > 1) lines.push('', `${c.name}:`);
    for (const i of c.ingredients) lines.push(`- ${i.item}${i.amount ? `: ${i.amount}` : ''}`);
  }
  return lines.join('\n');
}

// ---------- HTML strings ----------

/** Ingredient chips. Collapsed, it shows the first `limit` keys plus any selected ones. */
export function renderChips(counts, selected = [], { showAll = false, limit = CHIP_LIMIT } = {}) {
  const sel = new Set(selected);
  const shown = showAll ? counts : counts.filter(([k], i) => i < limit || sel.has(k));
  const chips = shown.map(([k, n]) =>
    `<button type="button" class="chip" data-key="${esc(k)}" aria-pressed="${sel.has(k)}">${esc(k)}<span class="n" aria-hidden="true">${n}</span></button>`
  ).join('');
  const more = counts.length > limit
    ? `<button type="button" class="chip chip-more" id="demo-more" data-more aria-expanded="${showAll}">${showAll ? 'Show fewer' : `Show all ${counts.length}`}</button>`
    : '';
  return chips + more;
}

/** One recipe in the result list. Selected ingredient keys are listed first and highlighted. */
export function renderCard(r, { selected = [], active = false } = {}) {
  const sel = new Set(selected);
  const keys = recipeKeys(r);
  const preview = [...keys.filter((k) => sel.has(k)), ...keys.filter((k) => !sel.has(k))].slice(0, 5);
  const parts = r.components.length;
  return `<button type="button" class="demo-card" data-recipe="${esc(r.id)}" aria-pressed="${active}">
    <span class="badge ${esc(r.status)}">${r.status === 'partial' ? 'Partial recipe' : 'Full recipe'}</span>
    <span class="demo-card-title">${esc(r.title)}</span>
    <span class="demo-card-by">${esc(r.creator.name)}</span>
    <span class="demo-card-ings">${preview.map((k) => `<span class="ing${sel.has(k) ? ' hit' : ''}">${esc(k)}</span>`).join('')}${keys.length > 5 ? `<span class="ing">+${keys.length - 5}</span>` : ''}</span>
    <span class="demo-card-meta">${plural(keys.length, 'ingredient')} · ${plural(stepCount(r), 'step')}${parts > 1 ? ` · ${plural(parts, 'part')}` : ''}</span>
  </button>`;
}

function renderIngredient(i) {
  const unstated = i.basis === 'unstated';
  return `<li><label>
      <input type="checkbox">
      <span class="rd-ing"><span class="rd-ing-name">${esc(i.item)}</span>${i.note ? `<small>${esc(i.note)}</small>` : ''}</span>
      <span class="rd-amt${unstated ? ' unstated' : ''}">${esc(i.amount ?? BASIS_LABEL.unstated)}${unstated ? '' : `<small>${esc(BASIS_LABEL[i.basis] ?? i.basis)}</small>`}</span>
    </label></li>`;
}

function renderStep(s, video) {
  if (s.t == null) return `<li><p>${esc(s.text)}</p></li>`;
  const label = mmss(s.t);
  const where = PLATFORM[video.platform] ?? 'its platform';
  if (!watchUrl(video, s.t)) return `<li><p>${esc(s.text)} <span class="ts">${label}</span></p></li>`;
  // Only a link that starts the video at the step may say so; any other opens the video from the beginning.
  const name = startSecond(video, s.t)
    ? `Open the video at ${label} on ${esc(where)}`
    : `Open the video on ${esc(where)} (this step is at ${label})`;
  return `<li><p>${esc(s.text)} <a class="ts" href="${esc(watchUrl(video, s.t))}" target="_blank" rel="noopener noreferrer" aria-label="${name}">${label}</a></p></li>`;
}

/** The recipe pane while no recipe matches the filter. */
export const renderEmptyDetail = () =>
  '<p class="demo-empty">No recipe to show. Change the search or the ingredients to open one.</p>';

/** The recipe page: header, ingredient checklist, steps with timestamps, nutrition and gaps. */
export function renderDetail(r) {
  const multi = r.components.length > 1;
  const n = r.nutrition;
  const where = PLATFORM[r.video.platform] ?? 'the original site';
  const creatorUrl = safeUrl(r.creator.url);
  const videoUrl = safeUrl(r.video.url);
  const creator = creatorUrl
    ? `<a href="${esc(creatorUrl)}" target="_blank" rel="noopener noreferrer">${esc(r.creator.name)}</a>`
    : esc(r.creator.name);
  const macros = n
    ? [['calories', 'kcal'], ['protein_g', 'protein g'], ['carbs_g', 'carbs g'], ['fat_g', 'fat g']]
        .filter(([k]) => n[k] != null).map(([k, l]) => `<div><b>${esc(n[k])}</b><span>${l}</span></div>`).join('')
    : '';
  return `
  <header class="rd-head">
    <span class="badge ${esc(r.status)}">${r.status === 'partial' ? 'Partial recipe: the video gives no step for part of this recipe' : 'Full recipe: every part has steps from the video'}</span>
    <h3 class="rd-title">${esc(r.title)}</h3>
    <p class="rd-by">by ${creator}${videoUrl ? ` · <a href="${esc(videoUrl)}" target="_blank" rel="noopener noreferrer">Watch on ${esc(where)}</a>` : ''}</p>
    <p class="rd-summary">${esc(r.summary)}</p>
    <ul class="rd-tags" aria-label="Tags">${(r.tags ?? []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    <dl class="rd-facts">
      <div><dt>Makes</dt><dd>${esc(r.serves ?? 'not stated')}</dd></div>
      <div><dt>Ingredients</dt><dd>${recipeKeys(r).length}</dd></div>
      <div><dt>Steps</dt><dd>${stepCount(r)}</dd></div>
    </dl>
  </header>
  <div class="rd-cols">
    <section class="rd-panel" aria-label="Ingredients">
      <div class="rd-panel-head">
        <h4>Ingredients</h4>
        <button type="button" class="btn btn-small" data-copy-list>Copy shopping list</button>
      </div>
      <p class="rd-legend">Amounts are exactly as the creator gave them. <i>Amount not given</i> means the video did not say.</p>
      ${r.components.filter((c) => c.ingredients.length).map((c) => `
      ${multi ? `<h5>${esc(c.name)}</h5>` : ''}
      <ul class="rd-ings">${c.ingredients.map(renderIngredient).join('')}</ul>`).join('')}
    </section>
    <section class="rd-panel" aria-label="Step by step">
      <div class="rd-panel-head"><h4>Step by step</h4></div>
      ${r.components.filter((c) => c.steps.length).map((c) => `
      ${multi ? `<h5>${esc(c.name)}</h5>` : ''}
      <ol class="rd-steps">${c.steps.map((s) => renderStep(s, r.video)).join('')}</ol>`).join('')}
    </section>
  </div>
  ${n ? `
  <section class="rd-panel" aria-label="Nutrition">
    <div class="rd-panel-head"><h4>Nutrition per ${esc(n.per)}</h4></div>
    <div class="rd-nutrition">${macros}</div>
    <p class="rd-source">Source: ${esc(BASIS_LABEL[n.basis] ?? n.basis)}.${n.note ? ' ' + esc(n.note) : ''}</p>
  </section>` : ''}
  ${r.gaps?.length ? `
  <section class="rd-gaps" aria-label="What the video does not say">
    <h4>What the video does not say</h4>
    <ul>${r.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
  </section>` : ''}`;
}
