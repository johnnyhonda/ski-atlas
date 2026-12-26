# Resort snow reports

Each resort's own reported 24-hour snowfall, read from its own site by the server (core/server/index.js,
`reported` in each resort's forecast file) at most once an hour, and only when someone asks for the file.

One file per state (`<state>.js`), exporting an object keyed by the resort's id in resorts.json:

```js
export default {
  'resort-id': {
    page: 'https://…',            // the report people read (linked from the card)
    url: 'https://…',             // what the server fetches (often the same page, or the JSON it loads)
    terms: 'robots.txt allows /x; no automation clause in /terms (checked 2026-12-26)',
    parse: text => ({ in24: 3, label: '24 hr', at: '2026-12-26T06:15:00-07:00' }),
  },
  'link-id': { page: 'https://…' },   // can't be read for us (say why in a comment): the card links to it
  'site-id': { page: 'https://…', label: 'Conditions' },   // no snow report as such: its conditions page
  'other-id': null,              // nothing to link to; say why in a comment
};
```

`parse` gets the response text and returns inches in the last 24 hours as the resort reports it (`in24`,
a number, 0 allowed), the resort's own label (`'24 hr'`, `'overnight'`, …) and when the report was
updated (`at`, ISO with offset, or a date `YYYY-MM-DD`, or null when the page doesn't say). It throws
when the page isn't in the shape it knows, so a changed page shows nothing rather than a wrong number.
A vendor's shared format is a helper inside its state's file.

The card's pill links to `page` either way: tapping a reading opens the report it came from, and a resort
without one shows a "Snow report ↗" link instead.

A resort whose own report can't be read may take its figure from its state ski association's report
(`associations.js`: Colorado Ski Country USA, Ski Utah), which passes on the resort's own numbers: the entry
keeps the resort's `page` and adds `via: { name, page }`, and the card says so.

Never get around bot protection, rate limits, a robots.txt Disallow or terms that forbid automated
access. Aggregators (OnTheSnow, Liftie, …) are ruled out. Check every source with
`yarn tool <state>/<region> snow_reports.mjs [id ...]`, which fetches each one once and prints what it read.
