import type { Node } from '@tiptap/pm/model';

export interface Counts {
  words: number;
  tables: number;
  images: number;
  footnotes: number;
}

// D646: words by the platform's segmenter, which counts Greek and a text without spaces; by spaces where
// the browser has none.
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;

export function wordsIn(text: string): number {
  if (!segmenter) return text.split(/\s+/u).filter(Boolean).length;
  let words = 0;
  for (const part of segmenter.segment(text)) if (part.isWordLike) words += 1;
  return words;
}

const NAMED: Record<string, keyof Counts> = {
  tableBlock: 'tables',
  image: 'images',
  footnoteReference: 'footnotes',
};

// A node never changes: an edit makes new nodes along its path and keeps the rest. So what was counted for a
// node stands for as long as the node does, and a count after an edit reads only what the edit made.
const counted = new WeakMap<Node, Counts>();

/** What a node holds. The text of a footnote is words of the document; its mark in the text is one footnote. */
export function countsOf(node: Node): Counts {
  const known = counted.get(node);
  if (known) return known;
  const counts: Counts = { words: 0, tables: 0, images: 0, footnotes: 0 };
  const named = NAMED[node.type.name];
  if (named) counts[named] += 1;
  if (node.isTextblock) counts.words += wordsIn(node.textBetween(0, node.content.size, ' ', ' '));
  node.forEach((child) => {
    // Text is counted with its block, whole: a word may be split over marks.
    if (child.isText) return;
    const inner = countsOf(child);
    if (!node.isTextblock) counts.words += inner.words;
    counts.tables += inner.tables;
    counts.images += inner.images;
    counts.footnotes += inner.footnotes;
  });
  counted.set(node, counts);
  return counts;
}
