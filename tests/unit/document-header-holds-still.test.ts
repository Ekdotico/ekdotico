import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The owner's answer "hold-still" to ui-load-jump (24 November 2026): the text of a document stands still while
// the page finishes opening. The place of the people is filled after the connection is made, so the header keeps
// its size from the first paint. The status of the connection stands in the status line, fixed to the foot of the
// window (D646), and takes no room above the text.
const css = readFileSync('src/app/pages.module.css', 'utf8');
const rule = (selector: string) => {
  const found = new RegExp(`(?:^|\\n)${selector.replace(/[.:]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css);
  return found ? found[1]! : '';
};

describe('the header of a document holds still while the page opens', () => {
  it('never hides the empty place of the people', () => {
    expect(css).not.toMatch(/\.peopleSlot:empty/);
  });

  it('keeps the size of one avatar for the people from the first paint', () => {
    const body = rule('.peopleSlot');
    expect(body).toMatch(/min-inline-size:\s*var\(--sp-7\)/);
    expect(body).toMatch(/min-block-size:\s*var\(--sp-7\)/);
  });

  it('takes no room for the status of the connection, whose line is fixed', () => {
    const line = readFileSync('src/app/(app)/documents/[id]/status-line.module.css', 'utf8');
    expect(line).toMatch(/\.line \{\s*position: fixed;/);
    expect(css).not.toContain('statusSlot');
  });
});
