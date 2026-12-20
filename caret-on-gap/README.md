# Pictures for Ekdotico/ekdotico#208

Test data only: pictures written by the browser test "another writer on a gap: their caret and name are drawn at it, and nothing on the page moves" (tests/e2e/footnotes.spec.ts), in Chromium, of the page of the writer who sees the other person's caret.

- `main/` is main at 4ceb46e; `fix/` is the branch at a1dabac.
- Each place is named for the gap the other person stands on (before a table, before an image, above the footnotes' entries, below the last entry), then the window's width, then `-scrolled` for a window 500px tall scrolled to the end, then light or dark.
- `in-text-*` is the caret in a line of text, which the fix leaves as it was.
- `measured-main.txt` and `measured-fix.txt` hold the measurements of both browsers: the page's scroll, the first line's position, how many blocks moved, and the caret's height.

This branch is never merged.
