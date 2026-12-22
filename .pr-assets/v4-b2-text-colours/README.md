# Slice B2, text colour and highlights: pictures

Branch for the pictures of the pull request; delete it when the pull request merges.

- `app/`: this branch, Chromium, 1280 by 720 (`wide`) and 375 by 812 (`narrow`), light and dark. For each: `selected`
  (the words chosen), each menu open (`highlight-open`, `text-colour-open`), and each swatch chosen once
  (`highlight-00-no-highlight` to `-05-orange-highlight`, `text-colour-00-default-colour` to `-06-grey`). Under 760px
  the five menus stand inside the category "Text" (the row is opened on it first). These were retaken on 22 December
  after the review fixes: the swatches are the design package's toggle buttons (32px, 44px under 760px), with all five
  menus in /4's order. One document is used for all of them, so the
  chosen words carry the last colour chosen in the picture before. `app-320-*` is the window at 320 by 640 (light and
  dark): `categories` (Emphasis, Text, More, Link), `text-category` (the way back and the five menus), and each of the two
  panels open; the Highlight panel, in two rows of swatches, stands above the row and clear of the status line, on a
  short document. `pairs-*` is a line of every tone on the sheet, on every wash and inside a link (not retaken: it
  shows no row); `app-collab-selection-*` is another person's selection over a red word (not retaken).
- `v4/`: the same, from `/4` of `ui-exploration` (a copy run on a port of its own), wide and narrow, light and dark. `/4`
  has no categories under 760px: its one row is shown as it is. Its narrow swatch pictures were taken in one run, light
  only.
- `contrast.json`: for each of the four themes (parchment, library, mono, sepia) in light and dark, the ratio of every
  tone on the sheet (`T-`), every tone on every wash (`H-<tone>-<wash>`, `default` is no tone), and every tone inside a
  link (`L-`), read off the colours the browser drew. `collab-selection.json`: the same for the ink of another person's
  selection over a red word.
