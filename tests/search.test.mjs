import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('../js/data.js');
const { createIndex } = require('../js/search.js');
const companies = globalThis.FS_COMPANIES;
const index = createIndex(companies);

const find = (q) => index.search(q).results;
const names = (q, n = 10) => find(q).slice(0, n).map((r) => r.company.name);
const KAVERIYA = companies.filter((c) => c.name === 'Kaveriya Trading Private Limited');

test('data sanity', () => {
  assert.equal(companies.length, 600);
  assert.equal(KAVERIYA.length, 5);
});

test('exact name returns every company with that name first', () => {
  const r = find('Kaveriya Trading Private Limited');
  assert.deepEqual(
    new Set(r.slice(0, 5).map((x) => x.company.company_number)),
    new Set(KAVERIYA.map((c) => c.company_number))
  );
});

test('legal suffix is optional and Pvt Ltd means Private Limited', () => {
  const a = find('Kaveriya Trading').slice(0, 5).map((r) => r.company.company_number).sort();
  const b = find('kaveriya trading pvt ltd').slice(0, 5).map((r) => r.company.company_number).sort();
  assert.deepEqual(a, b);
});

test('the shorter name ranks above the longer near-twin', () => {
  const r = find('Kaveriya Trading');
  const firstIndia = r.findIndex((x) => x.company.name.includes('India'));
  const lastPlain = r.map((x) => x.company.name).lastIndexOf('Kaveriya Trading Private Limited');
  assert.ok(lastPlain < firstIndia || firstIndia === -1);
});

for (const [label, q] of [
  ['dropped letter', 'Kaveria Trading'],
  ['wrong letter', 'Kavoriya Trading'],
  ['swapped letters', 'Kavreiya Tradnig'],
  ['sounds alike (k/c)', 'Caveriya Trading'],
  ['double letter', 'Kaveriyya Tradding'],
  ['extra letters', 'Kaveriyaa Tradingg'],
  ['partial words', 'kaver trad'],
  ['upper case, extra spaces', '   KAVERIYA    TRADING  '],
  ['punctuation', 'Kaveriya, Trading (Pvt.) Ltd.'],
]) {
  test(`misspelt name: ${label}`, () => {
    const got = new Set(find(q).slice(0, 5).map((r) => r.company.company_number));
    for (const c of KAVERIYA) assert.ok(got.has(c.company_number), `${q} missed ${c.company_number}`);
  });
}

test('Vasundhra spelled the way people say it', () => {
  assert.ok(names('Vasundra Chemicls').every((n) => n.startsWith('Vasundhra Chemicals')));
  assert.ok(names('Vasundhara Chemicals').every((n) => n.startsWith('Vasundhra Chemicals')));
});

test('old name finds the renamed company and says so', () => {
  const r = find('Everline Foods');
  const hit = r.find((x) => x.company.company_number === 'U91543WB1991PTC100411');
  assert.ok(hit, 'Quillon Agro (formerly Everline Foods) not found');
  assert.equal(hit.via, 'old');
  assert.ok(hit.match.old.size > 0);
  assert.equal(r[0].company.company_number, 'U91543WB1991PTC100411');
});

test('a current name outranks a company that only used it as an old name', () => {
  const r = find('Harbourly Electricals');
  assert.ok(r.slice(0, 4).every((x) => x.via === 'name' && x.company.name.startsWith('Harbourly Electricals')));
  assert.ok(r.some((x) => x.company.company_number === 'U16488TG1997PTC100685' && x.via === 'old'));
});

test('old name written with Pvt Ltd, with a typo', () => {
  const r = find('Everlin Foods Pvt Ltd');
  assert.ok(r.some((x) => x.company.company_number === 'U91543WB1991PTC100411'));
});

test('company number: full, lower case, spaced, dashed', () => {
  for (const q of ['U16488TG1997PTC100685', 'u16488tg1997ptc100685', 'U16488 TG 1997 PTC 100685', 'U16488-TG-1997-PTC-100685']) {
    const r = find(q);
    assert.equal(r[0].company.company_number, 'U16488TG1997PTC100685', q);
    assert.equal(r.length, 1, q);
  }
});

test('company number: partial and with a typo', () => {
  assert.equal(find('100685')[0].company.company_number, 'U16488TG1997PTC100685');
  assert.equal(find('U16488TG')[0].company.company_number, 'U16488TG1997PTC100685');
  assert.equal(find('U16488TG1997PTC100658')[0].company.company_number, 'U16488TG1997PTC100685');
  assert.equal(find('U16488TG1997PTC10068')[0].company.company_number, 'U16488TG1997PTC100685');
});

test('name word plus a number from the CIN', () => {
  const r = find('kaveriya 2019');
  assert.equal(r.length, 1);
  assert.equal(r[0].company.company_number, 'U34950MH2019PTC101370');
});

test('words split or glued differently from the register', () => {
  assert.equal(names('blue peak infra', 1)[0], 'Bluepeak Infra India Limited');
  assert.equal(names('bluepeakinfra', 1)[0], 'Bluepeak Infra India Limited');
  assert.ok(names('Blue peek').every((n) => n.startsWith('Bluepeak')));
});

test('similar-looking words are not confused', () => {
  const infra = find('infra');
  assert.ok(infra.length > 0);
  assert.ok(infra.every((r) => /infra/i.test(r.company.name + ' ' + r.company.old_name)));
  const india = find('india');
  assert.ok(india.every((r) => /india/i.test(r.company.name + ' ' + r.company.old_name)));
});

test('nothing matches: empty result, no crash', () => {
  assert.equal(find('xqzvbn').length, 0);
  assert.equal(find('zzzzzzzzzz yyyyyyyy').length, 0);
});

test('empty and symbol-only input are flagged, not searched', () => {
  assert.equal(index.search('').empty, true);
  assert.equal(index.search('   ').empty, true);
  const bad = index.search('!!! ??? ---');
  assert.equal(bad.valid, false);
  assert.equal(bad.empty, false);
});

test('very long input stays fast and safe', () => {
  const long = 'kaveriya trading '.repeat(500);
  const t = performance.now();
  const r = index.search(long);
  assert.ok(performance.now() - t < 500, 'too slow');
  assert.equal(r.clipped, true);
  assert.ok(r.results.length > 0);
  assert.doesNotThrow(() => index.search('a'.repeat(5000)));
  assert.doesNotThrow(() => index.search('<script>alert(1)</script> "\' ; --'));
});

test('suggestions for words that are not in the data', () => {
  const s = index.suggest('Kavriya Tradng');
  assert.ok(s && /kaveriya trading/.test(s.query));
  assert.equal(index.suggest('xqzvbn'), null);
  const p = index.partials('kaveriya banking');
  assert.equal(p[0].query, 'kaveriya');
});

test('twin counts', () => {
  assert.equal(index.twinCount(KAVERIYA[0]), 5);
});

test('twinsOf lists every company with the same name, and only those', () => {
  const list = index.twinsOf(KAVERIYA[2]);
  assert.equal(list.length, 5);
  assert.ok(list.includes(KAVERIYA[2]));
  assert.ok(list.every((c) => c.name === 'Kaveriya Trading Private Limited'));
  const loner = companies.find((c) => index.twinCount(c) === 1);
  assert.deepEqual(index.twinsOf(loner), [loner]);
});

// Property tests: every one of the 600 companies can be found.
function typo(word) {
  if (word.length < 5) return word;
  const i = Math.floor(word.length / 2);
  return word.slice(0, i) + word.slice(i + 1); // drop a middle letter
}
function swap(word) {
  if (word.length < 5) return word;
  const i = Math.floor(word.length / 2);
  return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
}

test('each company is found by its own CIN (first result)', () => {
  for (const c of companies) {
    assert.equal(find(c.company_number)[0].company.company_number, c.company_number, c.company_number);
  }
});

test('each company is found by its own name, old name, and misspelt versions', () => {
  for (const c of companies) {
    const has = (q) => find(q).some((r) => r.company.company_number === c.company_number);
    assert.ok(has(c.name), 'name: ' + c.name);
    assert.ok(has(c.name.toLowerCase()), 'lower: ' + c.name);
    const words = c.name.split(' ');
    assert.ok(has([typo(words[0]), ...words.slice(1)].join(' ')), 'dropped letter: ' + c.name);
    assert.ok(has([swap(words[0]), ...words.slice(1)].join(' ')), 'swapped letters: ' + c.name);
    if (c.old_name) {
      assert.ok(has(c.old_name), 'old: ' + c.old_name);
      const ow = c.old_name.split(' ');
      assert.ok(has([typo(ow[0]), ...ow.slice(1)].join(' ')), 'old typo: ' + c.old_name);
    }
  }
});
