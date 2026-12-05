import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  PRICE_CACHE_KEY, validateProvider, normalizeSnapshot, snapshotProvider, fakeProvider, createPriceCache, priceableLines, comparePrices,
} from '../lib/prices.mjs';
import { purchaseList } from '../lib/purchase.mjs';
import { defaultProfile } from '../lib/household.mjs';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };

const ing = (item, key, amount) => ({ item, key, amount, basis: amount == null ? 'unstated' : 'spoken' });
const week = {
  id: 'week', title: 'Week', serves: '2',
  components: [{ name: 'Main', steps: [], ingredients: [
    ing('Garlic', 'garlic', '2–3 cloves'),
    ing('Chicken', 'chicken', '1 kg'),
    ing('Rice', 'rice', '500 g'),
    ing('Milk', 'milk', '1 l'),
    ing('Eggs', 'egg', '6'),
    ing('Salt', 'salt', 'a pinch'),
    ing('Butter', 'butter', null),
  ] }],
};
// Two adults and a recipe for two: every amount is the creator's.
const purchase = purchaseList({ items: [{ recipe: 'week', day: null }] }, [week], defaultProfile());

const rawA = {
  id: 'shop-a', name: 'Shop A', currency: 'SEK', lastUpdated: '2026-01-05T08:00:00Z', source: 'offer-feed',
  prices: [
    { key: 'garlic', unit: 'clove', minor: 50 },
    { key: 'chicken', unit: 'kg', minor: 9900 },
    { key: 'rice', unit: 'kg', minor: 3000 },
    { key: 'milk', unit: 'l', minor: 1500 },
    { key: 'egg', unit: 'each', per: 12, minor: 4200, offer: '12 for 42' },
  ],
};
const shopA = snapshotProvider(rawA);
const shopB = fakeProvider({
  id: 'shop-b', name: 'Shop B', lastUpdated: '2026-01-05T09:00:00Z',
  prices: [
    { key: 'chicken', unit: 'g', per: 1000, minor: 8900 },
    { key: 'rice', unit: 'g', per: 1000, minor: 3400 },
    { key: 'milk', unit: 'dl', per: 10, minor: 1400 },
  ],
});
const NOW = Date.parse('2026-01-05T20:00:00Z');

test('snapshots are checked, cleaned and moved to base units', () => {
  assert.equal(normalizeSnapshot(null).snapshot, null);
  assert.equal(normalizeSnapshot([]).snapshot, null);
  const bad = normalizeSnapshot({ id: 'Shop A', name: '', currency: 'sek', lastUpdated: 'yesterday', source: 'scraped', prices: {} });
  assert.equal(bad.snapshot, null);
  assert.equal(bad.problems.length, 6);

  const { snapshot, problems } = normalizeSnapshot({
    ...rawA,
    expires: '2026-01-06',
    prices: [
      { key: '__proto__', unit: 'g', minor: 1 },
      { key: 'rice', unit: '400g', minor: 1 },
      { key: 'rice', unit: 'kg', minor: -1 },
      { key: 'rice', unit: 'kg', per: 0, minor: 1 },
      { key: 'rice', unit: 'kg', minor: 100 },
      { key: 'Rice', unit: 'g', per: 1000, minor: 200 },
      'x',
      { key: 'egg', minor: 50 },
      { key: 'milk', unit: 'l', minor: 10, offer: 'y'.repeat(161) },
    ],
  });
  assert.deepEqual(snapshot.prices, [
    { key: 'rice', unit: 'g', per: 1000, minor: 100, offer: null },
    { key: 'egg', unit: '', per: 1, minor: 50, offer: null },
  ]);
  assert.equal(problems.length, 7);
  assert.equal(snapshot.lastUpdated, '2026-01-05T08:00:00.000Z');
  assert.equal(snapshot.expires, '2026-01-06T00:00:00.000Z');
  assert.throws(() => snapshotProvider({ ...rawA, lastUpdated: null }), TypeError);
});

test('a snapshot provider answers in base units, whatever unit is asked', () => {
  assert.deepEqual(validateProvider(shopA), []);
  assert.deepEqual(shopA.priceFor('chicken', 'kg'), { minor: 9900, currency: 'SEK', per: 1000, unit: 'g', offer: null });
  assert.deepEqual(shopA.priceFor(' Chicken ', 'g'), { minor: 9900, currency: 'SEK', per: 1000, unit: 'g', offer: null });
  assert.deepEqual(shopA.priceFor('egg', ''), { minor: 4200, currency: 'SEK', per: 12, unit: '', offer: '12 for 42' });
  assert.equal(shopA.priceFor('chicken', 'cup'), null);
  assert.equal(shopA.priceFor('tofu', 'g'), null);
  assert.equal(shopA.priceFor('chicken', '2 x 400g'), null);
  assert.equal(shopA.priceFor(null, 'g'), null);
  assert.ok(Object.isFrozen(shopA));

  assert.equal(shopB.name, 'Shop B (example prices)', 'fake data says so');
  assert.equal(shopB.source, 'example');
  assert.equal(shopB.currency, 'SEK');

  assert.deepEqual(validateProvider(null), ['provider must be an object']);
  const problems = validateProvider({ id: 'Bad Id', name: '', priceFor: 1 });
  assert.equal(problems.length, 4);
  assert.ok(problems.some((p) => p.includes('lastUpdated is required')));
  assert.ok(validateProvider({ ...shopA, lastUpdated: 'soon' }).some((p) => p.includes('ISO')));
});

test('priceableLines: added-up totals can be priced; words and unstated amounts cannot', () => {
  const { lines, unpriced } = priceableLines(purchase);
  assert.deepEqual(lines.map((l) => [l.key, l.unit, l.lo, l.hi]), [
    ['garlic', 'clove', 2, 3], ['chicken', 'g', 1000, 1000], ['egg', '', 6, 6], ['milk', 'ml', 1000, 1000], ['rice', 'g', 500, 500],
  ]);
  assert.deepEqual(unpriced, [
    { key: 'butter', text: null, reason: 'unstated' },
    { key: 'salt', text: 'a pinch', reason: 'words' },
  ]);
  assert.deepEqual(priceableLines(null), { lines: [], unpriced: [] });
});

test('comparePrices: the cheapest shop over the items every shop prices', () => {
  const r = comparePrices(purchase, [shopA, shopB], { now: NOW });
  assert.equal(r.currency, 'SEK');
  const [a, b] = r.shops;
  assert.equal(a.id, 'shop-a');
  assert.equal(a.lastUpdated, '2026-01-05T08:00:00.000Z');
  assert.equal(a.stale, false);
  assert.deepEqual(a.missing, []);
  assert.deepEqual(a.totalMinor, { lo: 15100, hi: 15150 }); // garlic 100–150 + chicken 9900 + egg 2100 + milk 1500 + rice 1500
  assert.deepEqual(a.commonMinor, { lo: 12900, hi: 12900 });
  assert.deepEqual(a.priced.find((x) => x.key === 'egg'), { key: 'egg', unit: '', minor: { lo: 2100, hi: 2100 }, offer: '12 for 42' });
  assert.deepEqual(b.missing, ['garlic', 'egg']);
  assert.deepEqual(b.totalMinor, { lo: 12000, hi: 12000 });
  assert.deepEqual(b.commonMinor, { lo: 12000, hi: 12000 });

  // Shop B is cheaper on what both sell, although Shop A has more of the list.
  assert.deepEqual(r.common, ['chicken', 'milk', 'rice']);
  assert.deepEqual(r.cheapest, { id: 'shop-b', name: 'Shop B (example prices)', commonMinor: { lo: 12000, hi: 12000 }, savingMinor: 900 });
  assert.deepEqual(r.bestPerItem.map((x) => [x.key, x.id, x.minor.lo]), [
    ['garlic', 'shop-a', 100], ['chicken', 'shop-b', 8900], ['egg', 'shop-a', 2100], ['milk', 'shop-b', 1400], ['rice', 'shop-a', 1500],
  ]);
  assert.equal(r.unpriced.length, 2);
  assert.deepEqual(r.skipped, []);
});

test('comparePrices: shop totals add up the rounded line prices shown, not the raw costs', () => {
  const tiny = { id: 'tiny', title: 'Tiny', serves: '2', components: [{ name: 'Main', steps: [], ingredients: [
    ing('Saffron', 'saffron', '1 g'),
    ing('Vanilla', 'vanilla', '1 g'),
  ] }] };
  const list = purchaseList({ items: [{ recipe: 'tiny', day: null }] }, [tiny], defaultProfile());
  const shop = fakeProvider({ id: 'shop-t', name: 'Shop T', prices: [
    { key: 'saffron', unit: 'g', per: 5, minor: 3 }, // 0.6 minor units a line
    { key: 'vanilla', unit: 'g', per: 5, minor: 3 },
  ] });
  const [s] = comparePrices(list, [shop], { now: NOW }).shops;
  assert.deepEqual(s.priced.map((x) => x.minor), [{ lo: 1, hi: 1 }, { lo: 1, hi: 1 }]);
  assert.deepEqual(s.totalMinor, { lo: 2, hi: 2 });
  assert.deepEqual(s.commonMinor, { lo: 2, hi: 2 });
});

test('comparePrices: a line cost of exactly half a minor unit rounds up for every shop', () => {
  // 700 ml at 45 a litre is exactly 31.5. In binary floats (700 / 1000) * 45 is 31.499999999999996, which
  // Math.round took down to 31, while the same price written per 2 l rounded up: two shops with one
  // price disagreed by a minor unit.
  const milk = { id: 'milk', title: 'Milk', serves: '2', components: [{ name: 'Main', steps: [], ingredients: [
    ing('Milk', 'milk', '700 ml'),
    ing('Flour', 'flour', '0.7 kg'),
    ing('Oil', 'oil', '1.5 tbsp'),
  ] }] };
  const list = purchaseList({ items: [{ recipe: 'milk', day: null }] }, [milk], defaultProfile());
  const shops = [
    fakeProvider({ id: 'per-litre', prices: [
      { key: 'milk', unit: 'l', minor: 45 }, { key: 'flour', unit: 'kg', minor: 45 }, { key: 'oil', unit: 'tbsp', minor: 7 },
    ] }),
    fakeProvider({ id: 'per-2-litres', prices: [
      { key: 'milk', unit: 'ml', per: 2000, minor: 90 }, { key: 'flour', unit: 'g', per: 2000, minor: 90 },
      { key: 'oil', unit: 'tbsp', per: 0.5, minor: 7 },
    ] }),
    fakeProvider({ id: 'per-decilitre', prices: [
      { key: 'milk', unit: 'dl', per: 10, minor: 45 }, { key: 'flour', unit: 'g', per: 1000, minor: 45 }, { key: 'oil', unit: 'tbsp', per: 2, minor: 14 },
    ] }),
  ];
  const r = comparePrices(list, shops, { now: NOW });
  const cost = (s, key) => s.priced.find((x) => x.key === key).minor.lo;
  for (const s of r.shops) {
    assert.equal(cost(s, 'milk'), 32, `${s.id} milk`);
    assert.equal(cost(s, 'flour'), 32, `${s.id} flour`);
  }
  assert.equal(cost(r.shops[0], 'oil'), 11, '1.5 tbsp at 7 is 10.5');
  assert.equal(cost(r.shops[2], 'oil'), 11, '1.5 tbsp at 14 for 2 is 10.5');
  assert.equal(cost(r.shops[1], 'oil'), 21, '1.5 tbsp at 7 per half tbsp is 21');
  for (const s of r.shops) for (const x of s.priced) assert.ok(Number.isSafeInteger(x.minor.lo) && Number.isSafeInteger(x.minor.hi));
});

test('comparePrices: a recipe fraction at exactly half a minor unit rounds up (purchase list)', () => {
  // ⅓ cup at 105 per 2 cups is exactly 17.5. The list holds ⅓ as 0.3333333333333333, just under a third,
  // which the decimal arithmetic took to 17.4999… and rounded down.
  const r = { id: 'cake', title: 'Cake', serves: '2', components: [{ name: 'Main', steps: [], ingredients: [
    ing('Sugar', 'sugar', '⅓ cup'),
    ing('Cream', 'cream', '27.5 ml'),
  ] }] };
  const list = purchaseList({ items: [{ recipe: 'cake', day: null }] }, [r], defaultProfile());
  assert.equal(priceableLines(list).lines.find((l) => l.key === 'sugar').lo, 1 / 3);
  const shops = [
    fakeProvider({ id: 'per-dl', prices: [{ key: 'sugar', unit: 'cup', per: 2, minor: 105 }, { key: 'cream', unit: 'dl', per: 0.55, minor: 99 }] }),
    fakeProvider({ id: 'per-ml', prices: [{ key: 'sugar', unit: 'cups', per: 2, minor: 105 }, { key: 'cream', unit: 'ml', per: 55, minor: 99 }] }),
    fakeProvider({ id: 'per-cl', prices: [{ key: 'sugar', unit: 'cup', per: 6, minor: 315 }, { key: 'cream', unit: 'cl', per: 5.5, minor: 99 }] }),
  ];
  const res = comparePrices(list, shops, { now: NOW });
  const cost = (s, key) => s.priced.find((x) => x.key === key).minor;
  for (const s of res.shops) {
    assert.deepEqual(cost(s, 'sugar'), { lo: 18, hi: 18 }, `${s.id} sugar: ⅓ cup at 105 per 2 cups is 17.5`);
    assert.deepEqual(cost(s, 'cream'), { lo: 50, hi: 50 }, `${s.id} cream: 27.5 ml at 99 per 55 ml is 49.5`);
  }
  assert.equal(res.cheapest.savingMinor, 0, 'one price written three ways costs the same');
});

test('a quote in a larger unit is moved to its base unit as written (provider)', () => {
  // 0.55 * 100 is 55.00000000000001 in binary floats; the snapshot keeps 55 ml.
  const shop = snapshotProvider({ ...rawA, prices: [{ key: 'cream', unit: 'dl', per: 0.55, minor: 99 }, { key: 'flour', unit: 'kg', per: 0.3, minor: 12 }] });
  assert.equal(shop.priceFor('cream', 'ml').per, 55);
  assert.equal(shop.priceFor('flour', 'g').per, 300);
  assert.equal(normalizeSnapshot({ ...rawA, prices: [{ key: 'cream', unit: 'dl', per: 0.55, minor: 99 }] }).snapshot.prices[0].per, 55);
  // A provider of its own that did the float sum itself still prices 27.5 ml like a quote per 55 ml.
  const own = {
    id: 'own-feed', name: 'Own feed', currency: 'SEK', lastUpdated: '2026-01-05T08:00:00Z',
    priceFor: (key) => (key === 'cream' ? { minor: 99, currency: 'SEK', per: 0.55 * 100, unit: 'ml', offer: null } : null),
  };
  const list = purchaseList({ items: [{ recipe: 'c', day: null }] }, [
    { id: 'c', title: 'C', serves: '2', components: [{ name: 'Main', steps: [], ingredients: [ing('Cream', 'cream', '27.5 ml')] }] },
  ], defaultProfile());
  const res = comparePrices(list, [own, shop], { now: NOW });
  assert.deepEqual(res.shops.map((s) => s.priced[0].minor), [{ lo: 50, hi: 50 }, { lo: 50, hi: 50 }]);
});

test('comparePrices: stale prices, other currencies, broken providers and no common item', () => {
  const old = fakeProvider({ id: 'old', lastUpdated: '2026-01-01', prices: [{ key: 'chicken', unit: 'kg', minor: 1 }] });
  assert.equal(comparePrices(purchase, [old], { now: NOW }).shops[0].stale, true);
  assert.equal(comparePrices(purchase, [old], { now: NOW, maxAgeMs: 10 * 24 * 3600 * 1000 }).shops[0].stale, false);

  const euro = fakeProvider({ id: 'euro', currency: 'EUR', prices: [{ key: 'chicken', unit: 'kg', minor: 900 }] });
  const mixed = comparePrices(purchase, [shopA, euro], { now: NOW });
  assert.equal(mixed.currency, 'SEK');
  assert.equal(mixed.shops[1].missing.length, 5, 'no currency conversion');
  assert.deepEqual(mixed.common, []);
  assert.equal(mixed.cheapest, null);
  assert.equal(comparePrices(purchase, [shopA, euro], { now: NOW, currency: 'EUR' }).shops[1].priced.length, 1);

  const throws = { id: 'throws', name: 'Throws', lastUpdated: '2026-01-05', priceFor() { throw new Error('offline'); } };
  const junk = { id: 'junk', name: 'Junk', lastUpdated: '2026-01-05', priceFor: () => ({ minor: -5, per: 1, currency: 'SEK' }) };
  const r = comparePrices(purchase, [throws, junk, { id: 'Bad Id', name: '', priceFor: 1 }], { now: NOW });
  assert.deepEqual(r.shops.map((s) => s.missing.length), [5, 5]);
  assert.equal(r.skipped.length, 1);
  assert.equal(r.skipped[0].id, 'Bad Id');
  assert.equal(r.currency, null);
  assert.equal(r.cheapest, null);

  const none = comparePrices(purchaseList(null, [], defaultProfile()), [shopA, shopB], { now: NOW });
  assert.deepEqual(none.lines, []);
  assert.equal(none.cheapest, null);
  assert.equal(comparePrices(purchase, [], { now: NOW }).cheapest, null);
  assert.equal(comparePrices(purchase, null, { now: NOW }).shops.length, 0);

  // Without a currency on the provider, the first price sets it.
  const bare = { id: 'bare', name: 'Bare', lastUpdated: '2026-01-05', priceFor: (k, u) => shopA.priceFor(k, u) };
  assert.equal(comparePrices(purchase, [bare], { now: NOW }).currency, 'SEK');
});

test('the price cache keeps a last-updated time and expires entries', () => {
  let t = Date.parse('2026-01-05T10:00:00Z');
  const now = () => t;
  const mem = memory();
  const cache = createPriceCache({ storage: mem, maxAgeMs: 3600_000, now });
  assert.deepEqual(cache.put(rawA), { ok: true, problems: [], saved: true });
  assert.deepEqual(cache.status(), [{
    id: 'shop-a', name: 'Shop A', source: 'offer-feed', lastUpdated: '2026-01-05T08:00:00.000Z',
    fetchedAt: '2026-01-05T10:00:00.000Z', expiresAt: '2026-01-05T11:00:00.000Z', expired: false, prices: 5,
  }]);
  assert.equal(cache.get('shop-a').snapshot.prices.length, 5);
  assert.equal(cache.get('nope'), null);
  assert.equal(cache.providers().length, 1);
  assert.equal(cache.providers()[0].priceFor('chicken', 'kg').minor, 9900);
  assert.ok(mem.getItem(PRICE_CACHE_KEY));

  t += 3600_000;
  assert.equal(cache.status()[0].expired, true);
  assert.equal(cache.providers().length, 0);
  assert.equal(cache.providers({ includeExpired: true }).length, 1);

  // A new cache on the same storage sees the same entry, with the same times.
  const again = createPriceCache({ storage: mem, maxAgeMs: 3600_000, now });
  assert.equal(again.status()[0].fetchedAt, '2026-01-05T10:00:00.000Z');
  assert.equal(again.status()[0].expired, true);

  // The snapshot's own expiry wins when it is sooner.
  assert.equal(cache.put({ ...rawA, id: 'shop-c', expires: '2026-01-05T11:30:00Z' }).ok, true);
  assert.equal(cache.get('shop-c').expiresAt, '2026-01-05T11:30:00.000Z');
  t += 30 * 60_000;
  assert.equal(cache.get('shop-c').expired, true);

  assert.equal(cache.put({ ...rawA, source: 'scraped' }).ok, false);
  assert.equal(cache.remove('shop-c'), true);
  assert.equal(cache.remove('shop-c'), false);
  cache.clear();
  assert.deepEqual(cache.status(), []);
  assert.equal(mem.getItem(PRICE_CACHE_KEY), '[]');
});

test('the price cache survives blocked or broken storage and caps its size', () => {
  const offline = createPriceCache({ storage: blocked });
  assert.deepEqual(offline.put(rawA), { ok: true, problems: [], saved: false });
  assert.equal(offline.providers({ includeExpired: true }).length, 1);

  const mem = memory();
  mem.setItem(PRICE_CACHE_KEY, '{ not json');
  assert.deepEqual(createPriceCache({ storage: mem }).status(), []);
  mem.setItem(PRICE_CACHE_KEY, JSON.stringify([{ snapshot: { ...rawA, id: '__proto__' }, fetchedAt: 1 }, { snapshot: rawA, fetchedAt: 'x' }]));
  assert.deepEqual(createPriceCache({ storage: mem }).status(), []);

  const memoryOnly = createPriceCache();
  for (let i = 0; i < 20; i++) assert.equal(memoryOnly.put({ ...rawA, id: `shop-${i}` }).ok, true);
  const full = memoryOnly.put({ ...rawA, id: 'shop-20' });
  assert.equal(full.ok, false);
  assert.match(full.problems.at(-1), /at most 20/);
  assert.equal(memoryOnly.put({ ...rawA, id: 'shop-3' }).ok, true, 'replacing an entry is fine');
  assert.deepEqual(memoryOnly.put({ ...rawA, id: 'shop-4' }), { ok: true, problems: [], saved: false }, 'no storage: kept in memory');
  assert.throws(() => createPriceCache({ maxAgeMs: 0 }), RangeError);
});

test('the price cache drops a stored fetchedAt outside the Date range instead of throwing later', () => {
  const mem = memory();
  mem.setItem(PRICE_CACHE_KEY, JSON.stringify([
    { snapshot: { ...rawA, id: 'too-late' }, fetchedAt: 1e20 },
    { snapshot: { ...rawA, id: 'too-early' }, fetchedAt: -1e20 },
    { snapshot: rawA, fetchedAt: Date.parse('2026-01-05T10:00:00Z') },
  ]));
  const cache = createPriceCache({ storage: mem, now: () => NOW });
  assert.deepEqual(cache.status().map((x) => x.id), ['shop-a']);
  assert.equal(cache.get('too-late'), null);
  assert.equal(cache.providers({ includeExpired: true }).length, 1);
  // A maximum age that reaches past the last representable time still describes the entry.
  const forever = createPriceCache({ storage: mem, now: () => NOW, maxAgeMs: Number.MAX_VALUE });
  assert.equal(forever.status()[0].expiresAt, new Date(8.64e15).toISOString());
  assert.equal(forever.status()[0].expired, false);
});

test('the prices module calls nothing: no fetch, no network imports', async () => {
  const src = await readFile(resolve(import.meta.dirname, '..', 'lib', 'prices.mjs'), 'utf8');
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|node:https?|node:net/);
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]), ['./purchase.mjs']);
});

test('a shop in another currency stays in the comparison with its lines missing, as PRICES.md says', async () => {
  const euro = fakeProvider({
    id: 'shop-eur', name: 'Euro shop', currency: 'EUR', lastUpdated: '2026-01-05T09:00:00Z',
    prices: [{ key: 'chicken', unit: 'kg', minor: 800 }, { key: 'rice', unit: 'kg', minor: 200 }, { key: 'milk', unit: 'l', minor: 100 }],
  });
  const r = comparePrices(purchase, [shopA, shopB, euro], { now: NOW });
  assert.equal(r.currency, 'SEK');
  const e = r.shops.find((s) => s.id === 'shop-eur');
  assert.ok(e, 'the EUR shop is still listed');
  assert.deepEqual(e.priced, []);
  assert.deepEqual(e.missing, ['garlic', 'chicken', 'egg', 'milk', 'rice']);
  // Nothing is common to all three, so there is no suggestion; leaving the shop out brings it back.
  assert.deepEqual(r.common, []);
  assert.equal(r.cheapest, null);
  assert.equal(comparePrices(purchase, [shopA, shopB], { now: NOW }).cheapest?.id, 'shop-b');

  const doc = (await readFile(resolve(import.meta.dirname, '../docs/PRICES.md'), 'utf8')).replace(/\s+/g, ' ');
  assert.doesNotMatch(doc, /only left out of the comparison/);
  assert.match(doc, /A shop in another currency than the one compared stays in the comparison with those lines in its `missing` list/);
  assert.match(doc, /Leave it out of `providers` to compare the others/);
});
