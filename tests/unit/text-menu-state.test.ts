// When the menus of the formatting toolbar open and close (the shared piece of slices B1 and B2 of the /4 adoption).
// The buttons and panels themselves are pressed in tests/e2e/text-menus.spec.ts.
import { describe, expect, it } from 'vitest';
import { afterChange, afterEscape, afterPress } from '../../src/app/(app)/documents/[id]/text-menu-state.ts';

describe('afterChange', () => {
  it('opens a menu from none', () => {
    expect(afterChange(null, 'font', true)).toBe('font');
  });

  it('closes the one that is open when the next opens: one at a time', () => {
    expect(afterChange('font', 'align', true)).toBe('align');
  });

  it('closes its own menu', () => {
    expect(afterChange('font', 'font', false)).toBeNull();
  });

  it('leaves another menu open when a menu that is already shut is asked to close', () => {
    expect(afterChange('align', 'font', false)).toBe('align');
  });
});

describe('afterPress', () => {
  it('closes the menu on a press outside the row', () => {
    expect(afterPress('font', false)).toBeNull();
  });

  it('keeps it open on a press inside the row, which may be the next menu button or the panel', () => {
    expect(afterPress('font', true)).toBe('font');
  });

  it('has nothing to close when none is open', () => {
    expect(afterPress(null, false)).toBeNull();
  });
});

describe('afterEscape', () => {
  it('closes the menu and gives the button the focus when the focus was in the panel', () => {
    expect(afterEscape('font', true)).toEqual({ open: null, focusButton: true });
  });

  it('closes the menu and leaves the focus in the text when it was there', () => {
    expect(afterEscape('font', false)).toEqual({ open: null, focusButton: false });
  });

  it('moves no focus when no menu was open', () => {
    expect(afterEscape(null, true)).toEqual({ open: null, focusButton: false });
  });
});
