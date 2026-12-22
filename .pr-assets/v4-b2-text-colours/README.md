# Slice B2, text colour and highlights: pictures

Branch for the pictures of the pull request; delete it when the pull request merges.

- `app/`: this branch, Chromium, 1280 by 720 (`wide`) and 375 by 812 (`narrow`), light and dark. For each: `selected`
  (the words chosen), each menu open (`highlight-open`, `text-colour-open`), and each swatch chosen once
  (`highlight-00-no-highlight` to `-05-orange-highlight`, `text-colour-00-default-colour` to `-06-grey`). Under 760px
  the menus stand inside the category "Colour" (the row is opened on it first). `pairs-*` is a line of every tone on the
  sheet, on every wash and inside a link; `app-collab-selection-*` is another person's selection over a red word.
- `v4/`: the same, from `/4` of `ui-exploration` (a copy run on a port of its own), wide and narrow, light and dark. `/4`
  has no categories under 760px: its one row is shown as it is. Its narrow swatch pictures were taken in one run, light
  only.
- `contrast.json`: for each of the four themes (parchment, library, mono, sepia) in light and dark, the ratio of every
  tone on the sheet (`T-`), every tone on every wash (`H-<tone>-<wash>`, `default` is no tone), and every tone inside a
  link (`L-`), read off the colours the browser drew. `collab-selection.json`: the same for the ink of another person's
  selection over a red word.
