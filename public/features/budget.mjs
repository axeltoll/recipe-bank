import { validateBudget, validateShop, readAmount, withAmountProblem, summary, formatMoney, isDate, toMinor, exportShopsCsv, importShopsCsv,
  undoShopRemoval, undoShopImport, sayBudgetProblem } from '../../lib/budget.mjs';
import { normalizeProfile, defaultProfile } from '../../lib/household.mjs';
import { esc, selected, field, numberField, storageFor, readStored, writeStored, openRecord, emit, renderNotice, renderDamaged,
  startAgain, localToday, refuseField, allowResubmit, keepTyped, sayStatus, DAMAGED_NOTICE, UNKEPT_NOTICE } from './shared.mjs';
import { HOUSEHOLD_KEY } from './household.mjs';

export const BUDGET_KEY = 'recipe-bank:budget';
const NEWER = 'Another tab had saved a newer budget. It is shown now, with the shops you added here. Make any other change again.';
export const defaultBudget = () => ({ period: 'week', amount: '0', currency: 'SEK' });
const cleanBudget = (b) => ({ period: b.period, amount: b.amount, currency: b.currency });
const cleanShop = (s) => ({ date: s.date, total: s.total, currency: s.currency,
  ...(s.meals !== undefined ? { meals: s.meals } : {}), ...(s.note !== undefined ? { note: s.note } : {}) });
const mealCount = (n) => `${esc(n)} ${n === 1 ? 'meal' : 'meals'}`;

/** The table remains the exact-value, non-graphical alternative. */
export function renderSpendChart(history, { locale = 'en' } = {}) {
  if (!history.length) return '';
  const max = Math.max(1, ...history.map((p) => p.spendMinor));
  const height = history.length * 48 + 8;
  return `<svg class="rb-budget-chart" viewBox="0 0 600 ${esc(height)}" role="img" aria-label="Spend by period; exact amounts are in the table below">
    <title>Spend by period</title>
    ${history.map((p, i) => `<g><text x="0" y="${esc(i * 48 + 20)}">${esc(p.key)}</text>
      <text x="600" y="${esc(i * 48 + 20)}" text-anchor="end">${esc(formatMoney(p.spendMinor, p.currency, locale))}</text>
      <rect x="0" y="${esc(i * 48 + 28)}" width="${esc(Math.round(p.spendMinor / max * 600))}" height="12"><title>${esc(p.key)}: ${esc(formatMoney(p.spendMinor, p.currency, locale))}</title></rect></g>`).join('')}
  </svg>`;
}

/** The summary has something to say once a budget is set or a shop is recorded. */
export const hasBudgetData = (report, shops) => Boolean(report) && Boolean(report.amountMinor || (Array.isArray(shops) && shops.length));

function renderBudgetSummary(report, { locale = 'en', shops = [] } = {}) {
  if (!hasBudgetData(report, shops)) return '';
  const money = (minor, currency = report.currency) => esc(formatMoney(minor, currency, locale));
  return `<h3>${esc(report.key)} · ${esc(report.start)} to ${esc(report.end)}</h3>
      <dl class="rb-budget-totals"><div><dt>Spent</dt><dd>${money(report.spendMinor)}</dd></div>
      ${report.amountMinor ? `<div><dt>${report.remainingMinor < 0 ? 'Over budget' : 'Remaining'}</dt><dd>${money(Math.abs(report.remainingMinor))}</dd></div>` : ''}
      ${report.perMealMinor == null ? '' : `<div><dt>Per recorded meal</dt><dd>${money(report.perMealMinor)}</dd></div>`}
      ${report.perPersonMinor == null ? '' : `<div><dt>Per person</dt><dd>${money(report.perPersonMinor)}</dd></div>`}</dl>
      <p>Per-meal cost uses only shops with a meal count (${mealCount(report.meals)} recorded). Per-person cost uses actual people in the current household.</p>
      ${report.otherCurrencies.length ? `<p class="rb-budget-warning" role="status">Other currencies excluded from the budget: ${report.otherCurrencies.map((c) => money(c.spendMinor, c.currency)).join('; ')}.</p>` : ''}
      <h3>Spend over time</h3>
      <div class="rb-budget-scroll" tabindex="0" role="region" aria-label="Spend chart">${renderSpendChart(report.history, { locale })}</div>
      <div class="rb-budget-scroll" tabindex="0" role="region" aria-label="Spend history"><table><caption>Current settings applied to the last ${esc(report.history.length)} periods</caption>
      <thead><tr><th scope="col">Period</th><th scope="col">Spent</th><th scope="col">Per meal</th><th scope="col">Per person</th><th scope="col">Other currencies</th></tr></thead>
      <tbody>${report.history.map((p) => `<tr><th scope="row">${esc(p.key)}</th><td>${money(p.spendMinor)}</td><td>${p.perMealMinor == null ? '—' : money(p.perMealMinor)}</td><td>${p.perPersonMinor == null ? '—' : money(p.perPersonMinor)}</td><td>${p.otherCurrencies.length ? p.otherCurrencies.map((c) => money(c.spendMinor, c.currency)).join('; ') : '—'}</td></tr>`).join('')}</tbody></table></div>`;
}

/** `damaged`: the saved text when it could not be read, shown with its Start again button. */
export function renderBudget(budget, shops, { household, today = localToday(), locale = 'en', message = 'Saved only on this device.', errors = [], damaged = null } = {}) {
  let report;
  try { report = summary(budget, shops, { household, today }); }
  catch (error) { errors = [...errors, error.message]; }
  return `<section class="rb-budget" aria-label="Food budget">
    <h2>Food budget</h2><p>Record actual shops. Currency totals are never converted.</p>
    ${renderNotice(message, errors)}${renderDamaged([{ key: BUDGET_KEY, what: 'food budget', text: damaged }])}
    <form data-rb-form="budget"><fieldset><legend>Budget settings</legend><div class="rb-budget-grid">
      <label>Period<select name="period"><option value="week"${selected(budget.period, 'week')}>Week (Monday–Sunday)</option><option value="month"${selected(budget.period, 'month')}>Calendar month</option></select></label>
      <label>Amount<input name="amount" type="text" inputmode="decimal" required value="${esc(budget.amount)}"></label>
      <label>Currency (ISO code)<input name="currency" pattern="[A-Za-z]{3}" maxlength="3" required value="${esc(budget.currency)}"></label>
      </div><button type="submit">Save budget</button></fieldset></form>
    <div class="rb-budget-summary">${renderBudgetSummary(report, { locale, shops })}</div>
    <form data-rb-form="shop"><fieldset><legend>Record a shop</legend><div class="rb-budget-grid">
      <label>Date<input name="date" type="date" required value="${esc(today)}"></label>
      <label>Total<input name="total" type="text" inputmode="decimal" required></label>
      <label>Currency (ISO code)<input name="currency" pattern="[A-Za-z]{3}" maxlength="3" required value="${esc(budget.currency)}"></label>
      <label>Meals covered (optional)<input name="meals" type="number" min="1" step="1"></label>
      <label>Short note (optional)<input name="note" maxlength="200"></label>
      </div><button type="submit">Add shop</button></fieldset></form>
    <h3 data-rb-shops tabindex="-1">Recorded shops</h3><ul class="rb-budget-shops">${shops.length ? shops.map((s, index) =>
      `<li><span>${esc(s?.date)} · ${moneyFromShop(s, locale)}${s?.meals === undefined ? '' : ` · ${mealCount(s.meals)}`}${s?.note ? ` · ${esc(s.note)}` : ''}</span> <button type="button" data-rb-remove="${esc(index)}" aria-label="Remove shop ${esc(index + 1)} from ${esc(s?.date)}">Remove</button></li>`).join('') : '<li>No shops recorded yet.</li>'}</ul>
    <details><summary>Export or import shops (CSV)</summary>
      <p>Copy the export as a local backup. Imports append all rows, including duplicates. Check before importing the same file twice.</p>
      <label>CSV export<textarea readonly rows="5" aria-label="Recorded shops CSV export">${esc(exportShopsCsv(shops.filter((s) => !validateShop(s).length)))}</textarea></label>
      <form data-rb-form="shops-csv"><label>Paste CSV to import<textarea name="csv" rows="5" required maxlength="1000000" placeholder="date,total,currency,meals,note"></textarea></label><button type="submit">Import shops</button></form>
    </details>
  </section>`;
}
function moneyFromShop(s, locale) {
  // Summary handles validation; the ledger still renders removable corrupt records safely.
  try {
    if (validateShop(s).length) return 'Invalid shop';
    return esc(formatMoney(toMinor(s.total, s.currency), s.currency, locale));
  } catch { return 'Invalid shop'; }
}

const readBudget = (input) => (validateBudget(input?.budget).length ? defaultBudget() : cleanBudget(input.budget));
const readShops = (input) => (Array.isArray(input?.shops) ? input.shops.filter((s) => !validateShop(s).length).map(cleanShop) : []);
const live = new Set(); // the mounted budgets: an undo can come after the one it belongs to has gone

/**
 * Mount the budget into `element`; options in HOUSEHOLD.md. `undoToast(label, { undo })` is optional: with it, Remove
 * and Import shops can be undone, also after the budget has left the page.
 */
export function mount(element, options = {}) {
  const storage = storageFor(options);
  const record = openRecord(storage, BUDGET_KEY);
  const stored = record.read({ budget: defaultBudget(), shops: [] });
  const input = stored.value;
  let budget = readBudget(input);
  let shops = readShops(input);
  let household = normalizeProfile(options.household ?? readStored(storage, HOUSEHOLD_KEY, defaultProfile()).value);
  let available = stored.state === 'ok';
  let pending = false; // a change made here is not in storage
  let replaced = false; // the last change met a newer record of another tab, which was loaded
  const unsaved = new Set(); // the shops added here that are not in storage: they go into a newer record too
  // Saved text that cannot be read is kept as it is: nothing is written over it until the reader starts again.
  const damaged = () => record.store.damaged(BUDGET_KEY);
  const repaired = validateBudget(input?.budget).length || !Array.isArray(input?.shops) || shops.length !== input.shops.length;
  let message = repaired ? 'Some saved data was invalid and was skipped. Review your settings before saving.' : '';
  // Read the date at every render: a tab left open past midnight (or a Sunday night) moves on to the
  // new period. A fixed options.today (tests) stays fixed.
  const today = () => (isDate(options.today) ? options.today : localToday());
  const shown = () => message || (damaged() !== null ? DAMAGED_NOTICE
    : available ? 'Saved only on this device when you press Save or add a shop.' : UNKEPT_NOTICE);
  const render = () => {
    element.innerHTML = renderBudget(budget, shops, { household, today: today(), locale: options.locale, message: shown(), damaged: damaged() });
  };
  /** Show a stored record, and with it the shops added here that it does not have. */
  const load = (value) => {
    budget = readBudget(value);
    shops = [...readShops(value), ...shops.filter((s) => unsaved.has(s))];
  };
  const changed = () => {
    let result = record.write({ budget, shops });
    replaced = result === 'newer';
    if (replaced) {
      load(record.read(null).value);
      result = record.write({ budget, shops });
    }
    available = result === 'saved';
    pending = !available;
    if (available) unsaved.clear();
    message = !available ? '' : replaced ? NEWER : 'Saved on this device.';
    render();
    let report = null;
    try { report = summary(budget, shops, { household, today: today() }); } catch { /* The rendered error explains overflow. */ }
    emit(element, 'recipe-bank:budget-change', { budget: cleanBudget(budget), shops: shops.map(cleanShop), summary: report });
  };
  const shopButtons = () => [...element.querySelectorAll('[data-rb-remove]')];
  /** The Remove button of row `index` (or of the last row), else the heading of the list. */
  const focusShop = (index) => {
    const rows = shopButtons();
    (rows[Math.min(index, rows.length - 1)] ?? element.querySelector('[data-rb-shops]'))?.focus();
  };
  const focusCsv = () => element.querySelector('details summary')?.focus();
  const self = {
    storage: options.storage,
    /** Undo: `back` is undoShopRemoval or undoShopImport, filled in; `row` is the shop that is back, null for an import. */
    undo(back, row) {
      const next = back(shops);
      for (const s of next) if (!shops.includes(s)) unsaved.add(s);
      shops = next; keepTyped(element, changed); // the reader may be filling in a form by now
      if (row == null) focusCsv(); else focusShop(row);
    },
  };
  const offerUndo = (label, back, row = null) => {
    const saved = available;
    options.undoToast?.(label, { undo() {
      // This budget, or the one the reader came back to; with neither on the page only what is stored changes.
      const shown = live.has(self) ? self : saved && [...live].find((b) => b.storage === options.storage);
      if (shown) { shown.undo(back, row); return; }
      const now = readStored(storage, BUDGET_KEY, null).value;
      if (!saved || !now) return; // the change was for that visit only: it went with the page
      const next = { budget: readBudget(now), shops: back(readShops(now)) };
      if (!writeStored(storage, BUDGET_KEY, next)) return;
      let report = null;
      try { report = summary(next.budget, next.shops, { household, today: today() }); } catch { /* as in changed() */ }
      emit(document, 'recipe-bank:budget-change', { ...next, summary: report });
    } });
  };
  // Remove and Import are said by their Undo toast; without one, or when storage did not take the change, here.
  const sayUnlessUndo = () => { if (replaced || !available || !options.undoToast) sayStatus(element, shown()); };
  const submit = (event) => {
    const kind = event.target.dataset.rbForm;
    if (!['budget', 'shop', 'shops-csv'].includes(kind)) return;
    event.preventDefault();
    const form = event.target;
    if (kind === 'shops-csv') {
      try {
        const imported = importShopsCsv(field(form, 'csv')).map(cleanShop);
        const count = imported.length;
        if (!count) throw new Error('No shops in that CSV.');
        shops.push(...imported);
        for (const s of imported) unsaved.add(s);
        keepTyped(element, changed, kind);
        focusCsv(); // the redraw closed the section the pressed button is in
        const start = shops.indexOf(imported[0]);
        sayUnlessUndo();
        offerUndo(`${count} ${count === 1 ? 'shop' : 'shops'} imported`, (now) => undoShopImport(now, start, imported));
      } catch (error) {
        const status = element.querySelector('.rb-feature-status');
        status.textContent = error.message; status.setAttribute('role', 'alert');
      }
      return;
    }
    const currency = field(form, 'currency').trim().toUpperCase();
    const money = kind === 'budget' ? 'amount' : 'total'; // the field the amount is typed in
    const read = readAmount(field(form, money), currency);
    const amount = read.amount ?? field(form, money);
    const next = kind === 'budget' ? { period: field(form, 'period'), amount, currency } : {
      date: field(form, 'date'), total: amount, currency,
      ...(field(form, 'meals') !== '' ? { meals: numberField(form, 'meals') } : {}),
      ...(field(form, 'note') !== '' ? { note: field(form, 'note') } : {}),
    };
    const errors = withAmountProblem(kind === 'budget' ? validateBudget(next) : validateShop(next), money, read.problem);
    if (errors.length) {
      const status = element.querySelector('.rb-feature-status');
      status.textContent = errors.map(sayBudgetProblem).join(' '); status.setAttribute('role', 'alert');
      const atAmount = errors.find((e) => e.startsWith(`${money} `));
      if (atAmount) refuseField(form.elements.namedItem(money), sayBudgetProblem(atAmount));
      return;
    }
    if (kind === 'budget') budget = cleanBudget(next);
    else { const added = cleanShop(next); shops.push(added); unsaved.add(added); }
    keepTyped(element, changed, kind);
    // The redraw replaced the form: keep keyboard focus on its button (Add shop, ready for the next one), and say what
    // became of the save.
    element.querySelector(`[data-rb-form="${kind}"] button[type="submit"]`)?.focus();
    sayStatus(element, shown());
  };
  const restart = () => {
    if (!startAgain(record.store, BUDGET_KEY, 'food budget', options.confirm)) return;
    if (pending) keepTyped(element, changed); // what was entered since the page opened is saved now
    else {
      const now = record.read(null);
      available = now.state === 'ok';
      load(now.value); // empty, or what another tab saved after it started again first
      message = now.value ? '' : 'Started again. Nothing is saved yet.';
      keepTyped(element, render);
    }
    element.querySelector('[data-rb-form="budget"] button[type="submit"]')?.focus();
    sayStatus(element, shown());
  };
  const click = (event) => {
    const button = event.target.closest?.('[data-rb-remove]');
    if (!button) { if (event.target.closest?.('[data-rb-restart]')?.dataset.rbRestart === BUDGET_KEY) restart(); return; }
    if (!element.contains(button)) return;
    const index = Number(button.dataset.rbRemove);
    if (!Number.isInteger(index) || index < 0 || index >= shops.length) return;
    const [shop] = shops.splice(index, 1); keepTyped(element, changed);
    focusShop(index);
    sayUnlessUndo();
    if (!replaced) offerUndo(`Shop removed: ${shop.date}`, (now) => undoShopRemoval(now, shop, index), index);
  };
  const setHousehold = (profile) => {
    household = normalizeProfile(profile);
    // Refresh derived ratios without replacing forms or losing unsaved entries.
    try {
      const report = summary(budget, shops, { household, today: today() });
      const container = element.querySelector('.rb-budget-summary');
      if (container) container.innerHTML = renderBudgetSummary(report, { locale: options.locale, shops });
    } catch { /* Existing summary errors remain visible until budget data changes. */ }
  };
  // Another tab saved the budget: show it here too, or the next change in this tab would write over it.
  // While something entered here is not saved (`pending`), it stays; the next change brings the two together.
  // The people of a household saved there count here at once, unless the page passed a household in.
  const otherTab = (event) => {
    if (event.key === HOUSEHOLD_KEY && !options.household) setHousehold(readStored(storage, HOUSEHOLD_KEY, defaultProfile()).value);
    if (event.key !== BUDGET_KEY || pending) return;
    const now = record.read(null).value;
    if (!now) return;
    available = true;
    load(now); message = '';
    keepTyped(element, render);
  };
  const householdChange = (event) => setHousehold(event.detail.profile);
  element.addEventListener('submit', submit); element.addEventListener('click', click);
  element.addEventListener('input', allowResubmit);
  options.householdElement?.addEventListener('recipe-bank:household-change', householdChange);
  globalThis.addEventListener?.('storage', otherTab);
  live.add(self);
  render();
  return { setHousehold, destroy() {
    live.delete(self);
    globalThis.removeEventListener?.('storage', otherTab);
    element.removeEventListener('submit', submit); element.removeEventListener('click', click);
    element.removeEventListener('input', allowResubmit);
    options.householdElement?.removeEventListener('recipe-bank:household-change', householdChange);
    element.innerHTML = '';
  } };
}
