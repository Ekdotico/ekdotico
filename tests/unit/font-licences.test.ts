// The font licence notice at the foot of the account settings (the owner's answers `v4a0-font-licence-notice`
// and `v4a2-new-words`): each face the package names, with its licence in words, linked to the licence's text.
import { fontLicences } from '@ekdotico/domico/fonts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FontLicences } from '../../src/app/(app)/settings/font-licences.tsx';

/** One line of the notice: the face, then the licence's name as a link that opens in a new tab and says so. */
const line = (face: string) =>
  `<li>${face}, <a href="https://openfontlicense.org/open-font-license-official-text/" target="_blank" rel="noopener noreferrer">` +
  'SIL Open Font License 1.1<span class="sr-only"> (opens in a new tab)</span></a></li>';

describe('the font licence notice', () => {
  it('reads one line for each face, with the licence in words as an external link', () => {
    const html = renderToStaticMarkup(createElement(FontLicences));
    // The faces follow the package; the licence's words and its address are pinned here.
    expect(html.match(/<li>.*?<\/li>/g)).toEqual(Object.keys(fontLicences).map(line));
    expect(html).not.toContain('OFL-1.1');
  });
});
