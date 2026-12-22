import { AGE_GROUPS, DEFAULT_PORTION_FACTORS, defaultProfile, normalizeProfile, validateProfile, servingsPerMeal, describeProfile } from '../../lib/household.mjs';
import { esc, selected, field, numberField, decimalField, storageFor, readStored, readStoredState, writeStored, emit, renderNotice,
  refuseField, allowResubmit, keepTyped, sayStatus, DAMAGED_NOTICE } from './shared.mjs';

import { sayProfileProblem, formatServings } from '../../lib/household.mjs';

export const HOUSEHOLD_KEY = 'recipe-bank:household';
const factorLabel = (group, key) => (group === 'age' ? AGE_GROUPS[key][1] : key);

export function renderHousehold(profile, { message = 'Anonymous. Saved only on this device.', errors = [] } = {}) {
  const p = normalizeProfile(profile);
  return `<section class="rb-household" aria-label="Household profile">
    <h2>Household profile</h2>
    <p>No names or accounts. Set the people you usually cook for.</p>
    ${renderNotice(message, errors)}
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
  const stored = readStoredState(storage, HOUSEHOLD_KEY, defaultProfile());
  let profile = normalizeProfile(options.profile ?? stored.value);
  let available = stored.state === 'ok';
  // Saved text that cannot be read is kept as it is: Save never writes over it, and the profile lasts for this visit.
  const damaged = stored.state === 'damaged';
  const note = (message) => message ?? (damaged ? DAMAGED_NOTICE
    : available ? 'Anonymous. Saved only on this device when you press Save.' : 'Storage unavailable or unreadable. Changes work for this visit only.');
  const render = (errors = [], message) => {
    element.innerHTML = renderHousehold(profile, { errors, message: note(message) });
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
    if (!damaged) available = writeStored(storage, HOUSEHOLD_KEY, profile);
    const said = note(available ? 'Household saved on this device.' : undefined);
    render([], said);
    // The redraw replaced the form: keep keyboard focus on its Save button, and say what became of the save.
    element.querySelector('[data-rb-form="household"] button[type="submit"]')?.focus();
    sayStatus(element, said);
    emit(element, 'recipe-bank:household-change', { profile: normalizeProfile(profile), servingsPerMeal: servingsPerMeal(profile) });
  };
  // Another tab saved the household: show it here too, or the next Save in this tab would put the old one back.
  // Not while this tab cannot save, nor over a profile the page passed in.
  const otherTab = (event) => {
    if (event.key !== HOUSEHOLD_KEY || !available || options.profile) return;
    const now = readStored(storage, HOUSEHOLD_KEY, null).value;
    if (!now) return;
    profile = normalizeProfile(now);
    keepTyped(element, render);
  };
  globalThis.addEventListener?.('storage', otherTab);
  element.addEventListener('submit', submit);
  element.addEventListener('input', allowResubmit);
  render();
  return { destroy() {
    globalThis.removeEventListener?.('storage', otherTab);
    element.removeEventListener('submit', submit);
    element.removeEventListener('input', allowResubmit);
    element.innerHTML = '';
  } };
}
