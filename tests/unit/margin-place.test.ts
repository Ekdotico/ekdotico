import { describe, expect, it } from 'vitest';
import { leaderPath, stacked } from '../../src/app/(app)/documents/[id]/margin-place.ts';

const note = (baseline: number, height = 40) => ({ baseline, lift: 12, height });

describe('the places of the sidenotes', () => {
  it('sets each with its first line on its marker’s line', () => {
    expect(stacked([note(100), note(300)], 8)).toEqual([88, 288]);
  });

  it('pushes a sidenote down to keep the gap from the one before, and the ones after it in turn', () => {
    // 88 + 40 + 8 = 136, then 136 + 40 + 8 = 184.
    expect(stacked([note(100), note(100), note(110)], 8)).toEqual([88, 136, 184]);
  });

  it('keeps the order of the markers where a later marker stands higher, as in a row of a table', () => {
    expect(stacked([note(200), note(150)], 8)).toEqual([188, 236]);
  });

  it('leaves a sidenote at its line once the one before ends above it', () => {
    expect(stacked([note(100), note(200)], 8)).toEqual([88, 188]);
  });

  it('places nothing where there is nothing', () => {
    expect(stacked([], 8)).toEqual([]);
  });
});

describe('the leader', () => {
  it('runs straight to a sidenote that stands at its line', () => {
    expect(leaderPath({ end: -200, baseline: 100 }, { top: 88, lift: 12 }, 0, 1)).toBe('M-197 103H-4');
  });

  it('turns once, at the column, to a sidenote that was pushed down', () => {
    expect(leaderPath({ end: -200, baseline: 100 }, { top: 136, lift: 12 }, 0, 1)).toBe(
      'M-197 103H-14V151H-4',
    );
  });

  it('grows with the interface', () => {
    expect(leaderPath({ end: -200, baseline: 100 }, { top: 88, lift: 12 }, 0, 2)).toBe('M-194 106H-8');
  });
});
