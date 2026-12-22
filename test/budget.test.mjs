import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  currencyDigits, toMinor, readAmount, formatMoney, validateBudget, validateShop, periodOf, summary, isDate, exportShopsCsv, importShopsCsv,
  withAmountProblem, sayBudgetProblem,
} from '../lib/budget.mjs';
import { defaultProfile } from '../lib/household.mjs';
const budget = { period: 'week', amount: '100.00', currency: 'SEK' };
const shop = { date: '2026-11-11', total: '10.00', currency: 'SEK' };

test('budget and shop validation rules', () => {
  assert.deepEqual(validateBudget(budget), []); assert.deepEqual(validateShop(shop), []);
  for (const value of [undefined, null, [], 'x', 4]) {
    assert.ok(validateBudget(value).length); assert.ok(validateShop(value).length);
  }
  for (const period of ['year', '', undefined]) assert.ok(validateBudget({ ...budget, period }).length);
  for (const currency of ['sek', 'ZZZ', 'EURO', '', null, undefined]) {
    assert.ok(validateBudget({ ...budget, currency }).length); assert.ok(validateShop({ ...shop, currency }).length);
  }
  for (const amount of [-1, '-1', '', ' 1', '1 ', null, undefined, {}, NaN, Infinity, '1e999', '9007199254740992']) {
    assert.ok(validateBudget({ ...budget, amount }).length, String(amount));
    assert.ok(validateShop({ ...shop, total: amount }).length, String(amount));
  }
  for (const date of ['2025-02-29', '2024-04-31', '2026-13-01', '2026-1-01', '', null]) assert.ok(validateShop({ ...shop, date }).length);
  for (const meals of [0, -1, 1.5, '2', null, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.ok(validateShop({ ...shop, meals }).length);
  for (const note of [null, 2, 'a'.repeat(201), 'a\nb', 'a\rb', 'a\0b']) assert.ok(validateShop({ ...shop, note }).length);
  assert.deepEqual(validateShop({ ...shop, date: '2024-02-29', total: 0, meals: 1, note: '' }), []);
});

test('minor units round decimal halves precisely for different currencies and exponents', () => {
  assert.equal(toMinor('.5', 'SEK'), 50); assert.equal(toMinor('1.', 'SEK'), 100);
  assert.equal(toMinor(1.005, 'SEK'), 101); assert.equal(toMinor(2.675, 'SEK'), 268);
  assert.equal(toMinor('0.0049', 'SEK'), 0); assert.equal(toMinor('0.005', 'SEK'), 1);
  assert.equal(toMinor('123.5', 'JPY'), 124); assert.equal(currencyDigits('JPY'), 0);
  assert.equal(toMinor('1.2345', 'KWD'), 1235); assert.equal(currencyDigits('KWD'), 3);
  assert.equal(toMinor(1e-7, 'SEK'), 0); assert.equal(toMinor('1.23e2', 'SEK'), 12300);
  assert.equal(toMinor('90071992547409.91', 'SEK'), Number.MAX_SAFE_INTEGER);
  assert.throws(() => toMinor('90071992547409.92', 'SEK'));
  assert.equal(formatMoney(101, 'USD', 'en-US'), '$1.01');
  assert.equal(formatMoney(-1, 'USD', 'en-US'), '-$0.01');
  assert.equal(formatMoney(Number.MAX_SAFE_INTEGER, 'USD', 'en-US'), '$90,071,992,547,409.91');
  assert.match(formatMoney(101, 'SEK', 'sv-SE'), /1,01/);
  assert.throws(() => formatMoney(1.5, 'USD')); assert.throws(() => currencyDigits('ZZZ'));
});

test('ISO weeks across year ends and 53-week years', () => {
  assert.deepEqual(periodOf('2021-01-01', 'week'), { key: '2020-W53', start: '2020-12-28', end: '2021-01-03' });
  assert.deepEqual(periodOf('2021-01-04', 'week'), { key: '2021-W01', start: '2021-01-04', end: '2021-01-10' });
  assert.equal(periodOf('2015-12-31', 'week').key, '2015-W53');
  assert.equal(periodOf('2016-01-03', 'week').key, '2015-W53');
  assert.equal(periodOf('2018-12-31', 'week').key, '2019-W01');
  assert.equal(periodOf('2026-12-31', 'week').key, '2026-W53');
  assert.equal(periodOf('0099-01-05', 'week').key, '0099-W02');
});

test('calendar months include leap days and year transitions', () => {
  assert.deepEqual(periodOf('2024-02-29', 'month'), { key: '2024-02', start: '2024-02-01', end: '2024-02-29' });
  assert.equal(periodOf('2025-02-15', 'month').end, '2025-02-28');
  assert.equal(periodOf('2026-12-31', 'month').end, '2026-12-31');
  assert.equal(periodOf('2026-04-30', 'month').end, '2026-04-30');
  assert.throws(() => periodOf('2025-02-29', 'week')); assert.throws(() => periodOf('2026-11-11', 'year'));
});

test('dates and period history stay within the four-digit calendar contract', () => {
  assert.equal(isDate('0000-01-01'), false);
  assert.ok(validateShop({ ...shop, date: '0000-01-01' }).length);
  assert.equal(isDate('0001-01-01'), true);
  assert.equal(isDate('9999-12-31'), true);
  assert.deepEqual(periodOf('0001-01-01', 'week'), { key: '0001-W01', start: '0001-01-01', end: '0001-01-07' });
  assert.deepEqual(periodOf('9999-12-31', 'month'), { key: '9999-12', start: '9999-12-01', end: '9999-12-31' });
  assert.throws(() => periodOf('9999-12-31', 'week'), /0001–9999/);
  assert.equal(summary(budget, [], { today: '0001-01-01', periods: 1 }).key, '0001-W01');
  assert.throws(() => summary(budget, [], { today: '0001-01-01', periods: 2 }), /0001–9999/);
});

test('summary separates currencies, avoids float drift and uses only explicit meal data', () => {
  const result = summary(budget, [
    { ...shop, total: '0.10', meals: 2 }, { ...shop, total: '0.20', meals: 1 },
    { ...shop, total: '3' }, { ...shop, total: '7', currency: 'USD', meals: 10 },
    { ...shop, total: '1', currency: 'USD' }, { ...shop, date: '2026-11-08', total: '9' },
    { ...shop, total: -1 },
  ], { household: defaultProfile(), today: shop.date, periods: 2 });
  assert.equal(result.spendMinor, 330); assert.equal(result.remainingMinor, 9670);
  assert.equal(result.meals, 3); assert.equal(result.mealSpendMinor, 30); assert.equal(result.perMealMinor, 10);
  assert.equal(result.perPersonMinor, 165);
  assert.deepEqual(result.otherCurrencies, [{ currency: 'USD', spendMinor: 800, shopCount: 2 }]);
  assert.equal(result.history[0].spendMinor, 900); assert.equal(result.history[1].key, result.key);
  assert.equal(result.invalidShops.length, 1);
});

test('empty data, unavailable metrics, overspend, history and input errors', () => {
  const empty = summary(budget, [], { today: shop.date });
  assert.equal(empty.spendMinor, 0); assert.equal(empty.remainingMinor, 10000);
  assert.equal(empty.perMealMinor, null); assert.equal(empty.perPersonMinor, null); assert.equal(empty.people, null);
  assert.equal(empty.history.length, 8);
  assert.equal(summary(budget, [{ ...shop, total: '101' }], { today: shop.date }).remainingMinor, -100);
  assert.equal(summary(budget, [shop], { today: shop.date }).perPersonMinor, null);
  const months = summary({ ...budget, period: 'month' }, [{ ...shop, date: '2024-02-29' }], { today: '2024-03-01', periods: 3 });
  assert.deepEqual(months.history.map((p) => p.key), ['2024-01', '2024-02', '2024-03']);
  assert.equal(months.history[1].spendMinor, 1000);
  for (const periods of [0, 53, 1.5]) assert.throws(() => summary(budget, [], { periods }));
  assert.throws(() => summary({}, [])); assert.throws(() => summary(budget, {}));
  assert.throws(() => summary(budget, [], { today: 'bad' }));
  assert.throws(() => summary(budget, [{ ...shop, total: '90071992547409.91' }, shop], { today: shop.date }));
});

test('ratio rounding, zero spend and currencies with different precision', () => {
  const p = defaultProfile();
  const result = summary(budget, [{ ...shop, total: '0.01', meals: 2 },
    { ...shop, currency: 'JPY', total: '10.5' },
    { ...shop, currency: 'KWD', total: '1.2345' }], { today: shop.date, household: p });
  assert.equal(result.perMealMinor, 1); assert.equal(result.perPersonMinor, 1);
  assert.deepEqual(result.otherCurrencies.map((c) => [c.currency, c.spendMinor]), [['JPY', 11], ['KWD', 1235]]);
  const zero = summary({ ...budget, amount: '0' }, [{ ...shop, total: '0', meals: 1 }], { today: shop.date, household: p });
  assert.equal(zero.perMealMinor, 0); assert.equal(zero.perPersonMinor, 0);
  const history = summary({ ...budget, period: 'month' }, [], { today: '2027-01-01', periods: 3 }).history;
  assert.deepEqual(history.map((p) => p.key), ['2026-11', '2026-12', '2027-01']);
  assert.throws(() => periodOf('1900-02-29', 'month'));
  assert.equal(periodOf('2000-02-29', 'month').end, '2000-02-29');
});

test('summary() without `today` uses the local calendar date, like the dates shops are saved with', (t) => {
  const tz = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo'; // UTC+9, no daylight saving
  t.after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-31T16:00:00Z') }); // 1 April, 01:00 in Tokyo
  const monthly = { period: 'month', amount: '100.00', currency: 'SEK' };
  const s = summary(monthly, [{ date: '2026-04-01', total: '10.00', currency: 'SEK' }]);
  assert.equal(s.key, '2026-04');
  assert.equal(s.spendMinor, 1000);
});

test('CSV export keeps notes from being read as spreadsheet formulas, and the import gives them back unchanged', () => {
  const notes = ['=HYPERLINK("http://example.com")', '+1', '-5% off', '@SUM(A1)', "'=already quoted", "'plain", 'plain', "it's"];
  const shops = notes.map((note) => ({ ...shop, note }));
  const csv = exportShopsCsv(shops);
  for (const cell of csv.trim().split('\r\n').slice(1).map((row) => row.slice(row.indexOf(',"",') + 4))) {
    assert.doesNotMatch(cell, /^"[=+\-@]/, cell);
  }
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /"''=already quoted"/);
  assert.match(csv, /"'plain"/);
  assert.deepEqual(importShopsCsv(csv).map((s) => s.note), notes);
});

test('readAmount: an amount as people type it, never guessing between a thousand and a decimal', () => {
  const amount = (text, currency = 'SEK', options) => readAmount(text, currency, options).amount;
  for (const [text, plain, currency] of [
    ['12.50', '12.50'], ['12,50', '12.50'], ['12,5', '12.5'], [' 1250 ', '1250'], [',5', '.5'], ['0', '0'], ['1250.505', '1250.505'],
    ['1 250', '1250'], ['1 250,50', '1250.50'], ['1\u00a0250,50', '1250.50'], ['12\u202f345\u202f678.9', '12345678.9'],
    ['1250', '1250', 'JPY'], ['1 250', '1250', 'JPY'], ['1.250', '1.250', 'KWD'], ['1250.250', '1250.250', 'KWD'], ['0.250', '0.250', 'KWD'],
  ]) assert.equal(amount(text, currency), plain, `${text} ${currency ?? ''}`);
  assert.equal(toMinor(amount('1.250', 'KWD'), 'KWD'), 1250);
  assert.equal(toMinor(amount('1 250', 'JPY'), 'JPY'), 1250);

  // A comma with three digits is refused in every currency, also where three decimals are normal.
  for (const [text, currency] of [['1,250', 'SEK'], ['1,250', 'JPY'], ['1,250', 'KWD'], ['1.250', 'EUR'], ['1.250', 'JPY'], ['1,250.50', 'EUR'], ['1.250,50', 'EUR'], ['1,250,000', 'EUR']]) {
    assert.match(readAmount(text, currency).problem, /could be a thousand or a decimal/, `${text} ${currency}`);
    assert.equal(amount(text, currency), undefined);
  }
  assert.match(readAmount('1,250', 'KWD').problem, /like 1250 or 12\.500$/);
  assert.match(readAmount('1,250', 'JPY').problem, /like 1250$/);
  assert.equal(amount('1.250', 'EUR', { pointIsDecimal: true }), '1.250');
  for (const text of ['-5', 'kr 250', '12 50', '1 25', '12,', '1..2', 'Infinity', '0x10']) assert.match(readAmount(text, 'SEK').problem, /is not an amount/, text);
  assert.equal(readAmount('  ', 'SEK').problem, 'is missing');
  assert.equal(amount('12,50', 'not a currency'), '12.50');
});

test('the budget form says each problem with the field as the form labels it, and what to enter; imports keep the technical line', () => {
  const sayBudget = (change) => validateBudget({ ...budget, ...change }).map(sayBudgetProblem);
  const sayShop = (change) => validateShop({ ...shop, ...change }).map(sayBudgetProblem);
  assert.deepEqual(sayBudget({ period: 'year' }), ['Period: pick week or month.']);
  assert.deepEqual(sayBudget({ currency: 'XXX' }), ['Currency: enter a three-letter currency code, like EUR or SEK.']);
  assert.deepEqual(sayBudget({ amount: '-5' }), ['Amount: enter an amount of 0 or more. Very large amounts cannot be kept.']);
  assert.deepEqual(sayShop({ total: '-5' }), ['Total: enter an amount of 0 or more. Very large amounts cannot be kept.']);
  assert.deepEqual(sayShop({ date: '2026-02-30' }), ['Date: pick a real date.']);
  assert.deepEqual(sayShop({ meals: 0 }), ['Meals covered: enter a whole number, 1 or more, or leave it empty.']);
  assert.deepEqual(sayShop({ note: 'a\nb' }), ['Short note: write one line of at most 200 characters.']);
  // What readAmount says about a typed amount keeps its example, behind the field's label.
  const typed = (text) => withAmountProblem(validateShop({ ...shop, total: text }), 'total', readAmount(text, 'SEK').problem).map(sayBudgetProblem);
  assert.deepEqual(typed('1,250'), ['Total: "1,250" could be a thousand or a decimal: write it like 1250 or 12.50.']);
  assert.deepEqual(typed('kr 250'), ['Total: "kr 250" is not an amount: write it like 1250 or 12.50.']);
  assert.deepEqual(typed('  '), ['Total: enter an amount.']);
  for (const line of [...sayBudget({ currency: 'XXX', amount: '-1' }), ...sayShop({ meals: 0, date: '' })]) {
    assert.doesNotMatch(line, /ISO 4217|minor-unit|safe integer|YYYY-MM-DD|must be/, line);
  }
  // The technical line stays for files: validateShop and the CSV import still say it.
  assert.deepEqual(validateShop({ ...shop, meals: 0 }), ['meals must be a positive safe integer']);
  assert.equal(sayBudgetProblem('shop must be an object'), 'shop must be an object');
});
