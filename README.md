# FileSure company search

A search page over 600 made-up Indian companies. It finds the right company by current name, former name or company number (CIN), even when the spelling is off.

Plain HTML, CSS and JavaScript. No framework, no build step, no network calls. All fonts are bundled (`fonts/LICENSES.md`).

The look is an old newspaper: cream paper, ink-black type, a blackletter masthead, ruled columns and rubber-stamp status badges. The top of the page is a landing page with a bento grid of six tiles. Once you search, the tiles step aside and the results move up.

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
| `css/styles.css` | All styling. Phone first, bento grid from 640px, table layout from 1020px |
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

- The logo is a round seal with a slab-serif F, drawn as an SVG. The icons are one hand-drawn line set in a single sprite at the top of `index.html`.
- The landing tiles are real, not mock-ups. The typewriter tile types searches and shows what the search engine returns. The status bar, state ledger, look-alikes and company-number tiles are all computed from the data, and each one is a shortcut into the results.
- The empty page also has four clickable examples (a spelling mistake, a former name, a company number, split words) so a first-time visitor sees what the search can do without reading anything.
- "Same name as N others" opens a dialog (a native `<dialog>`) with one card per look-alike: CIN, state, incorporation date, capital, status and former name. The list, filters and tiles behind it never change, Esc or a click outside closes it, and focus returns to the button. "Show them in the list" is there if you do want the search to change.
- Status is a rubber stamp in four ink colours. The word is always printed, so colour is never the only signal.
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
- During the vintage redesign, a PowerShell find-and-replace on `app.js` re-saved the file in the wrong encoding. Every rupee sign turned into "â‚¹" and curly quotes broke. The screenshot showed it, and the bad byte sequences were repaired exactly and checked afterwards. Edits to files with non-ASCII text now go through the editor tool, not PowerShell.

The 600-company test searches every company by its name, its lower-case name, its name with a dropped letter, its name with swapped letters, its former name, and its CIN.

## Data

`companies.csv` is the supplied file. All companies are made up and are not MCA records.
