# Financial analysis

The rolling period contains today in Africa/Lagos and the 29 preceding calendar
days. The database stores a date label as noon UTC. Use UTC midnight on the
first label (inclusive) and UTC midnight after the last label (exclusive) for
the query. These bounds compare stored labels, not instants of purchase.
Only the transaction date determines membership. Creation time is irrelevant.

The existing dollar symbol and two decimal places are display conventions.
There is no stored currency code or exchange rate. The engine assumes a
single unit within each user's records and never converts currencies.

Each stored Float must round-trip through two decimals and be below 2^46
major units, where adjacent cents can start sharing a Float representation.
Invalid values and unsafe totals make analysis unavailable. Money is added as
safe integer minor units. Ratios use exact BigInt intermediates with half-up
rounding to a minor unit or a hundredth of a percentage point. Category
percentages round independently and may not sum to exactly 100%.

A zero entry counts as a transaction. Only days with a positive total count
as spending days. The calendar average includes every day, including today
and days with no entries. Missing entries do not prove the user spent nothing.
Undefined ratios and empty extrema are null. Empty periods and zero totals
skip inference.

React shares one dashboard read within a server render. Each insight request
and follow-up independently checks the session and recomputes the summary.
Only aggregate facts and period dates go into those prompts. The model
chooses evidence by metric key or category ID. The application renders the
corresponding numbers. A follow-up can reflect new entries or a new period.

Run `npm run test:finance` and `npm run test:security` offline.
