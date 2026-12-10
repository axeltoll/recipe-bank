import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportShopsCsv, importShopsCsv, summary, formatMoney } from '../lib/budget.mjs';
import { renderSpendChart } from '../public/features/budget.mjs';
const shop = { date: '2024-02-29', total: '1.005', currency: 'SEK', meals: 2, note: 'Beans, "large" tins' };

test('CSV header and quoted notes round-trip, preserving decimal inputs', () => {
  const csv = exportShopsCsv([shop, { date: shop.date, total: '0', currency: 'JPY' }]);
  assert.ok(csv.startsWith('date,total,currency,meals,note\r\n'));
  assert.ok(csv.includes('"Beans, ""large"" tins"'));
  assert.deepEqual(importShopsCsv(csv)[0], shop);
  assert.equal(importShopsCsv(csv)[1].meals, undefined);
  assert.deepEqual(importShopsCsv('\uFEFF' + csv.replaceAll('\r\n', '\n')), importShopsCsv(csv));
  assert.deepEqual(importShopsCsv(exportShopsCsv([])), []);
  assert.equal(importShopsCsv('date,total,currency,meals,note\n2024-02-29,0,SEK,,plain')[0].note, 'plain');
});

test('CSV rejects malformed headers, rows, quoting, fields and limits atomically', () => {
  for (const input of [null, 'x'.repeat(1_000_001), '', 'date,total,currency',
    'date,total,currency,meals,note\n"unterminated',
    'date,total,currency,meals,note\n2024-02-29,1,SEK,,"note"trailer',
    'date,total,currency,meals,note\n2024-02-29,1,SEK,,no"te',
    'date,total,currency,meals,note\n2024-02-29,1,SEK,,note,extra',
    'date,total,currency,meals,note\n2024-02-30,1,SEK,,bad',
    'date,total,currency,meals,note\n2024-02-29,-1,SEK,,bad',
    'date,total,currency,meals,note\n2024-02-29,1,ZZZ,,bad',
    'date,total,currency,meals,note\n2024-02-29,1,SEK,2e1,bad',
    'date,total,currency,meals,note\n2024-02-29,1,SEK,,"multi\nline"',
    'date,total,currency,meals,note\n' + '2024-02-29,1,SEK,,\n'.repeat(10_001),
  ]) assert.throws(() => importShopsCsv(input));
  assert.throws(() => exportShopsCsv([{}, shop])); assert.throws(() => exportShopsCsv(null));
});

test('a CSV that Excel saved in a comma-decimal locale imports: semicolons, BOM, decimal commas, emptied rows', () => {
  const saved = '\uFEFFdate;total;currency;meals;note\r\n2026-12-28;25,5;SEK;2;"Beans; ""large"" tins, two"\r\n2027-01-03;100;JPY;;\'=1+1\r\n;;;;\r\n';
  const shops = [
    { date: '2026-12-28', total: '25.5', currency: 'SEK', meals: 2, note: 'Beans; "large" tins, two' },
    { date: '2027-01-03', total: '100', currency: 'JPY', note: '=1+1' },
  ];
  assert.deepEqual(importShopsCsv(saved), shops);
  assert.deepEqual(importShopsCsv(saved.replace('date;total;currency;meals;note', '"date";"total";"currency";"meals";"note"')), shops);
  // A spreadsheet may keep the commas and quote the decimal comma instead.
  const header = 'date,total,currency,meals,note\n';
  assert.equal(importShopsCsv(`${header}2026-12-28,"1250,75",SEK,,\n,,,,\n`)[0].total, '1250.75');
  assert.deepEqual(importShopsCsv(`${header}2026-12-28,1,SEK,,a;b`)[0].note, 'a;b');
  // Could be 1250 or 1.25: refused, never guessed.
  for (const total of ['1,250', '1,250.00', '1.250,00']) assert.throws(() => importShopsCsv(`${header}2026-12-28,"${total}",SEK,,\n`), /CSV row 2: total/);
  assert.throws(() => importShopsCsv('date;total;currency;meals;note\n2026-12-28,1,SEK,,\n'), /CSV row 2: expected five columns/);
  // In a semicolon file the decimal sign is a comma, so "1.250" may be a thousand; between commas it is a decimal.
  const semicolons = (total, currency) => importShopsCsv(`date;total;currency;meals;note\n2026-12-28;${total};${currency};;\n`)[0].total;
  assert.throws(() => semicolons('1.250', 'EUR'), /CSV row 2: total "1\.250" could be/);
  assert.equal(semicolons('1\u00a0250,50', 'EUR'), '1250.50');
  assert.equal(semicolons('1.250', 'KWD'), '1.250');
  assert.equal(importShopsCsv(`${header}2026-12-28,1.250,EUR,,\n`)[0].total, '1.250');
});

test('SVG chart escapes text, handles empty spend, and exposes exact values', () => {
  assert.equal(renderSpendChart([]), '');
  const report = summary({ period: 'month', amount: '10', currency: 'SEK' }, [shop], { today: shop.date });
  const svg = renderSpendChart(report.history);
  assert.ok(svg.includes('<svg')); assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes('SEK')); assert.ok(svg.includes('1.01'));
  assert.ok(!svg.includes('NaN')); assert.ok(!svg.includes('Infinity'));
  const hostile = renderSpendChart([{ key: '<script>&"', spendMinor: 0, currency: 'USD' }]);
  assert.ok(hostile.includes('&lt;script&gt;&amp;&quot;')); assert.ok(!hostile.includes('<script>'));
  const large = renderSpendChart([{ key: '2026-W53', spendMinor: Number.MAX_SAFE_INTEGER, currency: 'SEK' }]);
  assert.ok(large.includes(formatMoney(Number.MAX_SAFE_INTEGER, 'SEK')));
  assert.ok(!large.includes('NaN')); assert.ok(!large.includes('Infinity'));
});
