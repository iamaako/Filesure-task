# FileSure company search

A search page over 600 made-up Indian companies. It finds the right company by current name, former name or company number (CIN), even when the spelling is off.

Plain HTML, CSS and JavaScript. No framework, no build step, no network calls. The Inter font is bundled.

## Run it

Open `index.html`, or serve the folder with any static server. To run the tests:

```
npm test
```

`npm run build:data` regenerates `js/data.js` from `companies.csv`.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page structure |
| `css/styles.css` | All styling. Phone first, table layout from 980px |
| `js/search.js` | Search engine. No DOM, so it runs in Node for tests |
| `js/app.js` | Rendering, filters, sort, CSV download, URL state |
| `js/data.js` | The 600 companies, generated from `companies.csv` |
| `tests/search.test.mjs` | 29 tests for the search engine |
| `scripts/build-data.mjs` | CSV to `js/data.js` |

## How the search works

1. Words are lower-cased and compared without punctuation. "Pvt" means "Private" and "Ltd" means "Limited".
2. "Private", "Limited" and similar words are optional. Nearly every name has them, so they should not decide a result.
3. Every other word you type must match a word in the company's name or former name. It can match exactly, as the start of a word, or with a spelling mistake: 1 edit for words of 4 to 6 letters, 2 edits for longer ones. A swapped pair of letters counts as one edit. A rough "sounds like" spelling is also compared, so Kaveria matches Kaveriya and Vasundra matches Vasundhra.
4. If that fails, the typed words are glued together and compared with the glued name. This finds "blue peak" for Bluepeak and "bluepeakinfra" for Bluepeak Infra.
5. Text that looks like a company number is searched inside the CIN: a whole number, any part of it (such as the last six digits) or a whole number with a typo. Spaces and dashes are ignored.
6. Ranking: a better match first, then a name with no extra words ("Kaveriya Trading" before "Kaveriya Trading India"), then a current name before a former-name match, then Active before other statuses.

What the data forced:

- Only 424 of the 600 names are unique, and one name appears five times. Each row therefore shows state, incorporation date, capital, status and CIN. A "Same name as N others" button lists the twins together.
- Old names are often written "Pvt Ltd" while current names say "Private Limited". Normalisation treats them as equal.
- 53 of the 90 old names are also a current name of some other company. A current name ranks above a former-name match.

## Design decisions

- The empty page shows four clickable examples (a spelling mistake, a former name, a company number, split words) so a first-time visitor sees what the search can do without reading anything.
- Matched words are highlighted. A solid highlight is an exact match and a dotted underline is a close spelling. When nothing matches exactly, the page says so and offers the corrected spelling.
- Status is shown as a coloured dot plus a text label, never colour alone.
- Filter counts update with the search, so a click never leads to an empty list by surprise. When filters hide every match, the page says so and offers to clear them.
- The CSV button says exactly what it will download ("Download 6 results (CSV)") and downloads what is on screen, in the current sort order.
- The address bar holds the search, filters and sort, so a search can be shared as a link.

## Checks that caught real problems

- A test expected the former name "Harbourly Electricals" to return one company first. Four companies use that as their current name today. The test was wrong, and it led to a deliberate rule: a current name outranks a former-name match.
- A test that "infra" must never match "Indrayani" failed. The half-typed-word rule compared "infra" with "indra". Fuzzy prefix matching now needs 6 or more letters and the same first letter.
- The same test failed again through the glued-words fallback, so that fallback now needs 8 or more letters.
- In the first browser screenshot the header read "Sample data  : 600 made-up companies" and one filter chip wrapped alone onto a second line. Both were fixed.

The 600-company test searches every company by its name, its lower-case name, its name with a dropped letter, its name with swapped letters, its former name, and its CIN.

## Data

`companies.csv` is the supplied file. All companies are made up and are not MCA records.
