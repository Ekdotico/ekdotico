'use client';

import type { Editor } from '@tiptap/core';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Tooltip } from '@ekdotico/domico/components';
import { countsOf, type Counts } from '../../../../lib/editor/counts.ts';
import { COUNTS_SLOT } from './people-slot.ts';
import styles from './status-line.module.css';
import { keepClearOfBars } from './status-room.ts';

/** The longest the counts lag behind the text. */
const COUNT_AFTER_MS = 500;
/** The reading speed the reading time is worked out at (D646). */
const WORDS_A_MINUTE = 230;

const plural = (value: number, one: string) =>
  `${value.toLocaleString('en-GB')} ${one}${value === 1 ? '' : 's'}`;

/** The five counts as the line writes them: the words, then what a pointer on them is told. */
export function countItems(counts: Counts): [string, string][] {
  const minutes = Math.max(1, Math.round(counts.words / WORDS_A_MINUTE));
  return [
    [plural(counts.words, 'word'), 'Words in the document'],
    [`${minutes.toLocaleString('en-GB')} min read`, `Reading time, at ${WORDS_A_MINUTE} words a minute`],
    [plural(counts.tables, 'table'), 'Tables'],
    [plural(counts.images, 'image'), 'Images'],
    [plural(counts.footnotes, 'footnote'), 'Footnotes'],
  ];
}

/**
 * The counts of the status line. A key typed starts no counting: the first change after a count asks for one
 * half a second on, and that one reads only what changed (`countsOf`). No live region: a count is not news.
 */
export function StatusCounts({ editor }: { editor: Editor }) {
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    let timer = 0;
    const read = () => {
      timer = 0;
      const next = countsOf(editor.state.doc);
      setCounts((was) => (was && JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    timer = window.setTimeout(read, 0);
    const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) timer ||= window.setTimeout(read, COUNT_AFTER_MS);
    };
    editor.on('transaction', changed);
    return () => {
      window.clearTimeout(timer);
      editor.off('transaction', changed);
    };
  }, [editor]);
  useEffect(keepClearOfBars, []);

  const place = document.getElementById(COUNTS_SLOT);
  if (!place || !counts) return null;
  return createPortal(<CountList counts={counts} />, place);
}

export function CountList({ counts }: { counts: Counts }) {
  return (
    <ul className={styles.list} role="list">
      {countItems(counts).map(([text, tip]) => (
        <li key={tip}>
          <Tooltip content={tip}>
            <span>{text}</span>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}
