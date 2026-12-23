// Money audit: price snapshots are untrusted input, so a unit or a date that only looks right must be refused,
// never read as something else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSnapshot, snapshotProvider, validateProvider } from '../lib/prices.mjs';

const header = { id: 'shop-a', name: 'Shop A', currency: 'SEK', lastUpdated: '2026-01-05T08:00:00Z', source: 'offer-feed' };

test('a price unit that holds a number is refused, not read as one whole unit', () => {
  // Each of these used to be read as "kg", "l" or "can" with the number dropped, so 2000 for half a kilo
  // priced a whole kilo at 2000.
  const units = ['1/2 kg', '½ kg', '1⁄2 kg', '-2 kg', '– 2 l', 'to 3 cans', '2 kg', '(half) kg', 'kg (half)', 'pack of six', 'kg of half'];
  const { snapshot, problems } = normalizeSnapshot({ ...header, prices: units.map((unit, i) => ({ key: `item ${i}`, unit, minor: 2000 })) });
  assert.deepEqual(snapshot.prices, []);
  assert.equal(problems.length, units.length);
  problems.forEach((p, i) => assert.match(p, new RegExp(`^prices\\[${i}\\]\\.unit `), units[i]));

  const shop = snapshotProvider({ ...header, prices: [{ key: 'rice', unit: 'kg', minor: 3000 }] });
  for (const unit of ['½ kg', '1/2 kg', '-2 kg', '(half) kg', 'kg of half']) assert.equal(shop.priceFor('rice', unit), null, unit);
  assert.deepEqual(shop.priceFor('rice', 'kg'), { minor: 3000, currency: 'SEK', per: 1000, unit: 'g', offer: null });

  // Units without a number still read as before.
  const plain = normalizeSnapshot({ ...header, prices: ['kg', 'fl oz', 'cans', 'each', 'large onions', 'tomatoes', 'tortillas', 'to-go box']
    .map((unit, i) => ({ key: `item ${i}`, unit, minor: 100 })) });
  assert.deepEqual(plain.problems, []);
  assert.deepEqual(plain.snapshot.prices.map((p) => [p.unit, p.per]),
    [['g', 1000], ['fl oz', 1], ['can', 1], ['', 1], ['large onion', 1], ['tomato', 1], ['tortilla', 1], ['to-go box', 1]]);
});

test('a price date that is not on the calendar is refused, not rolled over into the next month', () => {
  const provider = (lastUpdated) => ({ id: 'x', name: 'X', lastUpdated, priceFor: () => null });
  for (const day of ['2026-02-30', '2026-02-29T08:00:00Z', '2026-04-31T23:00:00+02:00', '2026-06-31', '2026-13-01']) {
    assert.equal(normalizeSnapshot({ ...header, lastUpdated: day, prices: [] }).snapshot, null, `lastUpdated ${day}`);
    assert.equal(normalizeSnapshot({ ...header, expires: day, prices: [] }).snapshot, null, `expires ${day}`);
    assert.ok(validateProvider(provider(day)).some((p) => p.startsWith('lastUpdated')), `provider ${day}`);
  }
  // Real dates, also a leap day and a time with an offset that moves it to the next UTC day.
  assert.equal(normalizeSnapshot({ ...header, lastUpdated: '2024-02-29', prices: [] }).snapshot.lastUpdated, '2024-02-29T00:00:00.000Z');
  assert.equal(normalizeSnapshot({ ...header, lastUpdated: '2026-01-31T23:30:00-05:00', prices: [] }).snapshot.lastUpdated,
    '2026-02-01T04:30:00.000Z');
  assert.deepEqual(validateProvider(provider('2026-12-31T23:59:59Z')), []);
});
