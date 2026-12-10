# XLSX

## Questions

- Who types into it, what they type and how often; who only reads it.
- Which cells are inputs, which are calculated, which are the outputs (a summary, a chart, a printed page).
- Where the data comes from and how it is refreshed: typed, pasted, a CSV each month.
- The calculations in the user's own words, with units, currency and rounding.
- Protection: lock the calculated cells? Limit inputs to a list or a range?

## Structure

Sheets run from inputs to calculations to outputs. Input cells carry one input colour, named in the style note. Nothing calculated is pasted as a value: it is a formula. A constant (a rate, a target) lives in its own labelled input cell, never typed inside a formula. A number with no source stays an empty input cell, filled with the style note's blank colour and listed at hand-over; a formula that reads it tests for an empty cell first (an `IF` on blank), so the recalculation still reports zero formula errors. Never a text placeholder in a cell a formula reads, and never made-up example rows, even where document-skills asks for realistic examples.

## To hand document-skills:xlsx

The sheet plan, the data, the formulas, the style note (header style, number formats, the input colour) and the charts.

## Check

Recalculate with document-skills' recalculation script and fix until it reports zero formula errors. On Windows that script does not run: convert the file to xlsx with the command of SKILL.md step 6 (`--convert-to xlsx`, into another folder), which calculates the formulas, look for error values in that copy, and deliver the original, which Excel calculates when it opens. Check three calculated cells by hand against the source data. Render the sheets that are printed or shown, with their print area and page setup, and look at the charts.
