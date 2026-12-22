import { AGE_GROUPS, DEFAULT_PORTION_FACTORS, defaultProfile, normalizeProfile, validateProfile, servingsPerMeal, describeProfile } from '../../lib/household.mjs';
import { esc, selected, field, numberField, decimalField, storageFor, openRecord, emit, renderNotice, renderDamaged,
  startAgain, refuseField, allowResubmit, keepTyped, sayStatus, DAMAGED_NOTICE, UNKEPT_NOTICE } from './shared.mjs';

import { sayProfileProblem, formatServings } from '../../lib/household.mjs';

export const HOUSEHOLD_KEY = 'recipe-bank:household';
const NEWER = 'Another tab had saved a newer household. It is shown now; make your change again.';
const factorLabel = (group, key) => (group === 'age' ? AGE_GROUPS[key][1] : key);

/** `damaged`: the saved text when it could not be read, shown with its Start again button. */
export function renderHousehold(profile, { message = 'Anonymous. Saved only on this device.', errors = [], damaged = null } = {}) {
  const p = normalizeProfile(profile);
  return `<section class="rb-household" aria-label="Household profile">
    <h2>Household profile</h2>
    <p>No names or accounts. Set the people you usually cook for.</p>
    ${renderNotice(message, errors)}${renderDamaged([{ key: HOUSEHOLD_KEY, what: 'household', text: damaged }])}
    <form data-rb-form="household">
      <fieldset><legend>People</legend><div class="rb-household-grid">
      ${Object.entries(AGE_GROUPS).map(([key, labels]) => `<label>${esc(labels[1])}
        <input name="people.${esc(key)}" type="number" min="0" max="100" step="1" required value="${esc(p.people[key])}"></label>`).join('')}
      </div></fieldset>
      <div class="rb-household-grid">
        <label>Portion size<select name="portionSize">${Object.keys(DEFAULT_PORTION_FACTORS.size).map((size) =>
          `<option value="${esc(size)}"${selected(size, p.portionSize)}>${esc(size)}</option>`).join('')}</select></label>
        <label>Vegetarian days per week<input name="vegetarianDays" type="number" min="0" max="7" step="1" required value="${esc(p.vegetarianDays)}"></label>
        <label>Cooking days per week<input name="cookingDays" type="number" min="0" max="7" step="1" required value="${esc(p.cookingDays)}"></label>
      </div>
      <details><summary>Adjust portion estimates</summary>
        <p>Rough adult-equivalent estimates, not nutritional targets. Change these for your household’s appetites.</p>
        ${['age', 'size'].map((group) => `<fieldset><legend>${group === 'age' ? 'Age factors' : 'Size multipliers'}</legend><div class="rb-household-grid">
          ${Object.entries(p.portionFactors[group]).map(([key, value]) => `<label>${esc(factorLabel(group, key))}
            <input name="factor.${esc(group)}.${esc(key)}" type="text" inputmode="decimal" required value="${esc(value)}"></label>`).join('')}
          </div></fieldset>`).join('')}
      </details>
      <p><strong>${esc(describeProfile(p))}</strong><br>${esc(formatServings(servingsPerMeal(p), 'adult-equivalent serving'))} per meal (estimate).</p>
      <button type="submit">Save household</button>
    </form>
  </section>`;
}
export function profileFromForm(form) {
  const p = defaultProfile();
  for (const key of Object.keys(AGE_GROUPS)) p.people[key] = numberField(form, `people.${key}`);
  p.portionSize = field(form, 'portionSize');
  for (const key of ['vegetarianDays', 'cookingDays']) p[key] = numberField(form, key);
  for (const group of ['age', 'size']) for (const key of Object.keys(p.portionFactors[group])) {
    p.portionFactors[group][key] = decimalField(form, `factor.${group}.${key}`);
  }
  return p;
}
export function mount(element, options = {}) {
  const storage = storageFor(options);
  const record = openRecord(storage, HOUSEHOLD_KEY);
  const stored = record.read(defaultProfile());
  let profile = normalizeProfile(options.profile ?? stored.value);
  let available = stored.state === 'ok';
  let pending = false; // a profile saved here is not in storage
  // Saved text that cannot be read is kept as it is: Save never writes over it until the reader starts again.
  const damaged = () => record.store.damaged(HOUSEHOLD_KEY);
  const note = (message) => message ?? (damaged() !== null ? DAMAGED_NOTICE
    : available ? 'Anonymous. Saved only on this device when you press Save.' : UNKEPT_NOTICE);
  const render = (errors = [], message) => {
    element.innerHTML = renderHousehold(profile, { errors, message: note(message), damaged: damaged() });
  };
  /** Store the profile and give the words about it. A record another tab saved unseen by this one is loaded instead. */
  const save = () => {
    const result = record.write(profile);
    if (result === 'newer') profile = normalizeProfile(record.read(null).value);
    available = result === 'saved' || result === 'newer';
    pending = !available;
    return note(result === 'newer' ? NEWER : available ? 'Household saved on this device.' : undefined);
  };
  // The redraw replaced the form: keep keyboard focus on its Save button, and say what became of the save.
  const redrawn = (said) => {
    render([], said);
    element.querySelector('[data-rb-form="household"] button[type="submit"]')?.focus();
    sayStatus(element, said);
  };
  const submit = (event) => {
    if (event.target.dataset.rbForm !== 'household') return;
    event.preventDefault();
    const next = profileFromForm(event.target);
    const errors = validateProfile(next);
    if (errors.length) {
      // Keep the form values so they can be corrected; render errors without replacing inputs.
      const said = errors.map(sayProfileProblem);
      const status = element.querySelector('.rb-feature-status');
      status.textContent = said.join(' '); status.setAttribute('role', 'alert');
      const at = errors.findIndex((e) => e.startsWith('portionFactors.'));
      if (at !== -1) refuseField(event.target.elements.namedItem(errors[at].split(' ')[0].replace('portionFactors', 'factor')), said[at]);
      return;
    }
    profile = normalizeProfile(next);
    redrawn(save());
    emit(element, 'recipe-bank:household-change', { profile: normalizeProfile(profile), servingsPerMeal: servingsPerMeal(profile) });
  };
  const click = (event) => {
    if (event.target.closest?.('[data-rb-restart]')?.dataset.rbRestart !== HOUSEHOLD_KEY) return;
    if (!startAgain(record.store, HOUSEHOLD_KEY, 'household', options.confirm)) return;
    if (pending) { redrawn(save()); return; } // what was entered since the page opened is saved now
    const now = record.read(null);
    available = now.state === 'ok';
    if (now.value) profile = normalizeProfile(now.value); // another tab started again first
    redrawn(note(now.value ? undefined : 'Started again. Nothing is saved yet.'));
  };
  // Another tab saved the household: show it here too, or the next Save in this tab would put the old one back.
  // Not over a profile this tab could not save, nor over one the page passed in.
  const otherTab = (event) => {
    if (event.key !== HOUSEHOLD_KEY || pending) return;
    const now = record.read(null);
    if (!now.value || options.profile) return;
    available = true;
    profile = normalizeProfile(now.value);
    keepTyped(element, render);
  };
  globalThis.addEventListener?.('storage', otherTab);
  element.addEventListener('submit', submit);
  element.addEventListener('click', click);
  element.addEventListener('input', allowResubmit);
  render();
  return { destroy() {
    globalThis.removeEventListener?.('storage', otherTab);
    element.removeEventListener('submit', submit);
    element.removeEventListener('click', click);
    element.removeEventListener('input', allowResubmit);
    element.innerHTML = '';
  } };
}
