// The arithmetic of the margin view (./margin-view.tsx), apart from what is read of the page. Every number is in
// pixels, from one origin.

/** A sidenote as measured: the baseline of its marker's line, its own first baseline below its top, its height. */
export interface Measured {
  baseline: number;
  lift: number;
  height: number;
}

/**
 * The top of each sidenote, in the order given (that of the markers): its first baseline on its marker's line, or
 * `gap` under the one before where that one reaches past it.
 */
export function stacked(notes: readonly Measured[], gap: number): number[] {
  let floor = -Infinity;
  return notes.map(({ baseline, lift, height }) => {
    const top = Math.max(baseline - lift, floor);
    floor = top + height + gap;
    return top;
  });
}

/** How far under a baseline the leader runs, how far it stands off the marker and the notes, and its turn. */
const UNDER = 3;
const OFF = 4;
const TURN = 10;

/**
 * The leader from a marker to its sidenote: from the marker's end, just under its line, to the sidenote's column
 * (`column`), at the sidenote's first line. A sidenote pushed below its line is reached by one turn down at the
 * column. `scale` is the interface's (`--scale`).
 */
export function leaderPath(
  marker: { end: number; baseline: number },
  note: { top: number; lift: number },
  column: number,
  scale: number,
): string {
  const from = marker.baseline + UNDER * scale;
  const to = note.top + note.lift + UNDER * scale;
  const start = marker.end + UNDER * scale;
  const end = column - OFF * scale;
  if (Math.abs(to - from) < 1.5) return `M${start} ${from}H${end}`;
  return `M${start} ${from}H${end - TURN * scale}V${to}H${end}`;
}
