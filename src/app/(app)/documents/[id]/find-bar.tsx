// Find and replace (FR-ED-50): the bar, and the button in the row under the title that opens it.
//
// OPENED by Cmd or Ctrl and F, by Cmd, Alt and F on an Apple platform or Ctrl and H elsewhere (with the replace field), or by
// the button. The keys are taken from the browser only while the text has the focus (./shortcuts.ts, `OPEN_FIND`).
// Escape closes it and puts the focus back where it came from: in the text, on the match the person was at.
//
// WHAT IT IS. A region named "Find in document" at the top end of the window, under the bars (`SCROLL_THRESHOLD`).
// Its matches are the editor's decorations (./find-plugin.ts) and are counted in ./find-text.ts; this file holds only
// what a person sees and presses. The count is said politely, once the typing has stopped; a move to another result is
// said at once; a pattern that cannot be run is said in words that say what to do (./find-words.ts).
'use client';

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { Button, Checkbox, Kbd, Listbox, ToggleButton, Tooltip } from '@ekdotico/domico/components';
import { shortcutAria } from '@ekdotico/domico/a11y';
import {
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  RegexIcon,
  ReplaceAllIcon,
  ReplaceIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  WholeWordIcon,
  XIcon,
} from '@ekdotico/domico/icons';
import type { Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { FIND_SLOT } from './people-slot.ts';
import { PATTERN_FAULT, FIND_WORDS } from './find-words.ts';
import { MOST_MATCHES, NO_OPTIONS, type FindOptions, type FindScope } from './find-text.ts';
import {
  closeFind,
  findKey,
  findPlugin,
  replaceAll,
  replaceOne,
  setCurrent,
  setOptions,
  type Replaced,
} from './find-plugin.ts';
import { Heard } from './heard.tsx';
import { findKeyOf, OPEN_FIND, type FindKey } from './shortcuts.ts';
import { SCROLL_THRESHOLD } from './status-room.ts';
import styles from './find.module.css';

/** A quiet in the typing before the count is said: a number said at every key is noise. */
const SAID_AFTER_MS = 700;
/** The longest query that a selection fills in: a sentence, not a page. */
const PICKED_MOST = 200;

/** A window this short, in CSS pixels, has no room for the bar's rows side by side: a page at 400% zoom is 256 or less. */
const SHORT_WINDOW = '(max-height: 480px)';

/** Focuses a control of the bar and brings it into the bar's own window, which scrolls in a short window and which WebKit does not follow for `focus()`. */
function focusIn(element: HTMLElement | null | undefined) {
  if (!element) return;
  element.focus();
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Sent from the button in the row, which stands in the page and not in the text. */
const ASK = 'ekdotico-find-asked';

export function FindBar({ editor, editable, reads }: { editor: Editor; editable: boolean; reads: boolean }) {
  const [open, setOpen] = useState<false | FindKey>(false);
  // Whether replace was asked for, so that a document that cannot be edited says why it is not offered.
  const [asked, setAsked] = useState(false);
  const [options, setOptionsState] = useState<FindOptions>(NO_OPTIONS);
  const [replacement, setReplacement] = useState('');
  const [more, setMore] = useState(false);
  const [top, setTop] = useState(0);
  const [foot, setFoot] = useState(0);
  // A window too short for the bar's rows (a page at 400% zoom): one row, and the rest behind "More search options".
  const short = useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(SHORT_WINDOW);
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    },
    () => window.matchMedia(SHORT_WINDOW).matches,
    () => false,
  );
  const [note, setNote] = useState('');
  const [said, setSaid] = useState({ words: '', times: 0 });
  const bar = useRef<HTMLDivElement>(null);
  const findField = useRef<HTMLInputElement>(null);
  const replaceField = useRef<HTMLInputElement>(null);
  // Until when the count is left unsaid: a replacement has said what it did, and the count only follows from it.
  const quiet = useRef({ until: 0, query: '' });
  const id = useId();
  const [slot] = useState(() =>
    typeof document === 'undefined' ? null : document.getElementById(FIND_SLOT),
  );

  // The plugin stands in the editor for as long as the bar does.
  useEffect(() => {
    if (editor.isDestroyed) return;
    editor.registerPlugin(findPlugin());
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(findKey);
    };
  }, [editor]);

  const state = useSyncExternalStore(
    useCallback(
      (change: () => void) => {
        editor.on('transaction', change);
        return () => void editor.off('transaction', change);
      },
      [editor],
    ),
    () => (editor.isDestroyed ? undefined : findKey.getState(editor.state)),
    () => undefined,
  );

  const say = useCallback((words: string) => setSaid((was) => ({ words, times: was.times + 1 })), []);

  // The current match into sight, clear of the top bar, the row under the title, the foot line and the bar itself.
  const reveal = useCallback(() => {
    requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      const element = editor.view.dom.querySelector('[data-find="current"]');
      if (!element) return;
      const r = element.getBoundingClientRect();
      let cover = SCROLL_THRESHOLD.top;
      const b = bar.current?.getBoundingClientRect();
      // Under the bar where the two stand side by side, which they do where the bar is as wide as the window.
      if (b && r.right > b.left && r.left < b.right) cover = Math.max(cover, b.bottom);
      const foot = window.innerHeight - SCROLL_THRESHOLD.bottom;
      // Less than 24px where the room is short, so that the result is centred in what there is.
      const margin = Math.max(0, Math.min(24, (foot - cover - r.height) / 2));
      if (r.top < cover + margin || r.bottom > foot - margin) {
        const middle = cover + (foot - cover) / 2;
        window.scrollBy({ top: r.top + r.height / 2 - middle, behavior: 'instant' });
      }
    });
  }, [editor]);

  const push = useCallback(
    (next: FindOptions) => {
      setOptionsState(next);
      if (!editor.isDestroyed) setOptions(editor.view, next);
    },
    [editor],
  );

  const change = (next: Partial<FindOptions>) => {
    push({ ...options, ...next });
    setNote('');
    reveal();
  };

  const show = useCallback(
    (mode: FindKey, inside = false) => {
      if (editor.isDestroyed) return;
      const replacing = mode === 'replace' && editor.isEditable;
      // The selected words, where they lie in one line, are what is looked for.
      const { from, to, empty } = editor.state.selection;
      const picked = empty || inside ? '' : editor.state.doc.textBetween(from, to, ' ', ' ');
      const query = picked && picked.length <= PICKED_MOST && !picked.includes('\n') ? picked : options.query;
      const next = { ...options, query };
      // Drawn at once, so that the field holds the focus before another key is typed and nothing reaches the text.
      flushSync(() => {
        setOpen((was) => (replacing ? 'replace' : was === 'replace' ? was : 'find'));
        setAsked(mode === 'replace');
        setTop(SCROLL_THRESHOLD.top);
        setFoot(SCROLL_THRESHOLD.bottom);
        setNote('');
      });
      push(next);
      // From inside the bar the replace key goes to the words that replace; from the text, to them only where there is a query.
      const field = replacing && (inside || query) ? replaceField.current : findField.current;
      focusIn(field);
      field?.select();
      reveal();
    },
    [editor, options, push, reveal],
  );

  const close = useCallback(() => {
    if (editor.isDestroyed) return setOpen(false);
    const found = findKey.getState(editor.state);
    const match = found?.found.matches[found.current];
    flushSync(() => setOpen(false));
    closeFind(editor.view);
    const { view } = editor;
    // The caret goes to the match the person was at, as in the other editors; with none, it stays where it was.
    if (match && match.to <= view.state.doc.content.size) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, match.from, match.to)));
    }
    // Escape always goes to the text, however the bar was opened (the owner's decision of 20 December): not back to the
    // button. `view.focus()` does nothing for a view that cannot be edited, and a reader's text can hold the focus all the same.
    if (view.editable) view.focus();
    else view.dom.focus();
  }, [editor]);

  useEffect(() => {
    if (editor.isDestroyed) return;
    const dom = editor.view.dom;
    const onKey = (event: Event) => show((event as CustomEvent<FindKey>).detail);
    const onButton = (event: Event) => show((event as CustomEvent<FindKey>).detail);
    dom.addEventListener(OPEN_FIND, onKey);
    window.addEventListener(ASK, onButton);
    return () => {
      dom.removeEventListener(OPEN_FIND, onKey);
      window.removeEventListener(ASK, onButton);
    };
  }, [editor, show]);

  // The room of the bars changes with the window.
  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      setTop(SCROLL_THRESHOLD.top);
      setFoot(SCROLL_THRESHOLD.bottom);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  const total = state?.found.matches.length ?? 0;
  const current = state?.current ?? -1;
  const fault = options.query && state?.found.fault ? PATTERN_FAULT[state.found.fault] : '';
  const stopped = options.query ? (state?.found.stopped ?? null) : null;
  const searched = Boolean(options.query) && open !== false;

  // Another writer changed the result the person was at: said once the matches are counted again, and shown below.
  const lostWords =
    searched && state?.lost && !state.stale && total > 0 && current < 0 ? FIND_WORDS.lost : '';

  // What is said when the typing stops: how many, or what is wrong, or that the result the person was at is gone.
  const words = !searched
    ? ''
    : fault
      ? fault
      : stopped === 'steps'
        ? FIND_WORDS.tooSlow
        : stopped === 'count'
          ? FIND_WORDS.mostSaid(MOST_MATCHES)
          : lostWords
            ? lostWords
            : total
              ? FIND_WORDS.results(total)
              : FIND_WORDS.none;
  useEffect(() => {
    if (!words) return;
    const timer = setTimeout(() => {
      // The count that follows a replacement is not said after the replacement has been; a count for a query the
      // person has typed since is theirs, and is said.
      if (Date.now() < quiet.current.until && options.query === quiet.current.query) return;
      say(words);
    }, SAID_AFTER_MS);
    return () => clearTimeout(timer);
  }, [words, say, options.query]);

  // The bar grows when its options or its replace row are shown, and may then stand over the result the person is at.
  const shown = open === false ? '' : `${open}-${more}`;
  useEffect(() => {
    if (shown) reveal();
  }, [shown, reveal]);

  // A change of another writer that takes the result the person is at out of sight (their paragraph moved far down):
  // it is brought back as stepping does, so that the next Replace is not written where nobody is looking. The focus
  // does not move and nothing is said. Only a result that was in sight before the change: a person who has scrolled
  // away from it is not pulled back by each key another writer types.
  useEffect(() => {
    if (open === false) return;
    const inSight = () => {
      const element = editor.view.dom.querySelector('[data-find="current"]');
      if (!element) return false;
      const r = element.getBoundingClientRect();
      const b = bar.current?.getBoundingClientRect();
      let cover = SCROLL_THRESHOLD.top;
      if (b && r.right > b.left && r.left < b.right) cover = Math.max(cover, b.bottom);
      return r.bottom > cover && r.top < window.innerHeight - SCROLL_THRESHOLD.bottom;
    };
    let was = false;
    const before = ({ transaction }: { transaction: Transaction }) => {
      const sync = transaction.getMeta(ySyncPluginKey) as
        { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
      was = Boolean(sync?.isChangeOrigin && !sync.isUndoRedoOperation && transaction.docChanged) && inSight();
    };
    const after = () => {
      if (!was) return;
      was = false;
      requestAnimationFrame(() => {
        if (!editor.isDestroyed && !inSight()) reveal();
      });
    };
    editor.on('beforeTransaction', before);
    editor.on('transaction', after);
    return () => {
      editor.off('beforeTransaction', before);
      editor.off('transaction', after);
    };
  }, [editor, open, reveal]);

  if (open === false) {
    return slot ? createPortal(<FindButton />, slot) : null;
  }

  const canReplace = editable && !reads;
  const showReplace = open === 'replace' && canReplace;
  const blocked = asked && !canReplace ? (reads ? FIND_WORDS.cannotEditRole : FIND_WORDS.cannotEditNow) : '';

  const count = !searched
    ? ''
    : fault
      ? ''
      : stopped === 'count'
        ? current >= 0
          ? FIND_WORDS.ofMost(current + 1, MOST_MATCHES)
          : FIND_WORDS.most(MOST_MATCHES)
        : total
          ? current >= 0
            ? FIND_WORDS.of(current + 1, total)
            : FIND_WORDS.results(total)
          : stopped === 'steps'
            ? ''
            : FIND_WORDS.none;

  const step = (by: 1 | -1) => {
    if (!total) return;
    // With no result current (another writer changed it), the next is the first at or after where it stood.
    const ahead = Math.max(0, state?.found.matches.findIndex((m) => m.from >= (state?.lostAt ?? 0)) ?? 0);
    const next =
      current < 0 ? (by === 1 ? ahead : (ahead - 1 + total) % total) : (current + by + total) % total;
    setCurrent(editor.view, next);
    setNote('');
    say(FIND_WORDS.of(next + 1, total));
    reveal();
  };

  const finish = (result: Replaced, all: boolean) => {
    if ('moved' in result) {
      // Nothing was current, and nothing is written: the press showed the result it is at, which the next press replaces.
      // Said once, in this one sentence, and shown under the field until the person does something else.
      const total = findKey.getState(editor.state)?.found.matches.length ?? 0;
      const text = FIND_WORDS.shown(result.moved + 1, total);
      setNote(text);
      say(text);
      reveal();
      // A press with the pointer leaves the focus on the page in Safari, which does not focus a button it clicks: it
      // goes back to the field of the words that replace. A press with the keyboard, or in Chromium, leaves it where it is.
      if (document.activeElement === document.body) focusIn(replaceField.current);
      return;
    }
    if ('done' in result) {
      const more = all && stopped !== null;
      const text =
        result.done === 1 && !all
          ? FIND_WORDS.replacedOne
          : more
            ? FIND_WORDS.replacedSomeMore(result.done)
            : FIND_WORDS.replacedMany(result.done);
      setNote(text);
      say(text);
      quiet.current = { until: Date.now() + SAID_AFTER_MS + 500, query: options.query };
      reveal();
      // The buttons go off when nothing is left to replace: the focus stays in the bar, in the field of the words.
      if (document.activeElement === document.body || bar.current?.contains(document.activeElement)) {
        focusIn(replaceField.current);
      }
      return;
    }
    const text =
      result.not === 'changed'
        ? FIND_WORDS.changed
        : result.not === 'lost'
          ? FIND_WORDS.lost
          : result.not === 'unreadable'
            ? FIND_WORDS.unreadable
            : result.not === 'slow'
              ? FIND_WORDS.slow
              : result.not === 'refused'
                ? FIND_WORDS.refused
                : result.not === 'unavailable'
                  ? FIND_WORDS.cannotEditNow
                  : '';
    setNote(text);
    if (text) say(text);
  };
  const replaceThis = () => finish(replaceOne(editor.view, replacement), false);
  const replaceEvery = () => finish(replaceAll(editor.view, replacement), true);

  const describedBy = [`${id}-count`, fault && `${id}-fault`, `${id}-keys`].filter(Boolean).join(' ');

  // The same controls in a window of every height: in a short one the first row keeps the field, the count, the two
  // buttons that move and the close button, and everything else stands under "More search options".
  const matchCase = (
    <Option
      label={FIND_WORDS.matchCase}
      on={options.caseSensitive}
      onToggle={() => change({ caseSensitive: !options.caseSensitive })}
    >
      <CaseSensitiveIcon />
    </Option>
  );
  const wholeWords = (
    <Option
      label={FIND_WORDS.wholeWords}
      on={options.wholeWord}
      onToggle={() => change({ wholeWord: !options.wholeWord })}
    >
      <WholeWordIcon />
    </Option>
  );
  // A disclosure and not a toggle: it shows the controls that the options need, and sets none of them.
  const moreOptions = (
    <Tooltip content={FIND_WORDS.moreOptions}>
      <Button
        id={`${id}-toggle`}
        variant="quiet"
        size="small"
        icon={SlidersHorizontalIcon}
        label={FIND_WORDS.moreOptions}
        aria-expanded={more}
        aria-controls={more ? `${id}-more` : undefined}
        onClick={() => setMore(!more)}
      />
    </Tooltip>
  );
  const replaceToggle = canReplace ? (
    <Option
      label={FIND_WORDS.showReplace}
      on={showReplace}
      onToggle={() => {
        if (showReplace) {
          setOpen('find');
          focusIn(findField.current);
        } else {
          flushSync(() => setOpen('replace'));
          focusIn(replaceField.current);
        }
      }}
    >
      <ReplaceIcon />
    </Option>
  ) : null;

  return (
    <>
      {slot ? createPortal(<FindButton />, slot) : null}
      <div
        ref={bar}
        role="search"
        aria-label={FIND_WORDS.region}
        className={styles.bar}
        style={{ ['--find-top' as string]: `${top}px`, ['--find-foot' as string]: `${foot}px` }}
        onKeyDown={(event) => {
          // The keys of the text hold inside the bar (the owner's decision of 20 December): the browser's own find
          // never opens over it. Find selects the field of the words looked for; replace opens the row and goes to it.
          const asked = event.nativeEvent.isComposing ? null : findKeyOf(event.nativeEvent);
          if (asked) {
            event.preventDefault();
            if (asked === 'replace') show('replace', true);
            else {
              focusIn(findField.current);
              findField.current?.select();
            }
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
        }}
      >
        <div className={styles.row}>
          <label htmlFor={`${id}-find`} className="sr-only">
            {FIND_WORDS.find}
          </label>
          <input
            ref={findField}
            id={`${id}-find`}
            className={styles.field}
            placeholder={FIND_WORDS.placeholder}
            value={options.query}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={fault ? true : undefined}
            aria-describedby={describedBy}
            aria-keyshortcuts="Enter Shift+Enter"
            onChange={(event) => change({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              step(event.shiftKey ? -1 : 1);
            }}
          />
          <span id={`${id}-count`} className={styles.count}>
            {count}
          </span>
          {short ? null : (
            <>
              {matchCase}
              {wholeWords}
              {moreOptions}
              <span className={styles.rule} aria-hidden="true" />
            </>
          )}
          <Button
            variant="quiet"
            size="small"
            icon={ChevronUpIcon}
            label={FIND_WORDS.previous}
            disabled={!total}
            onClick={() => step(-1)}
          />
          <Button
            variant="quiet"
            size="small"
            icon={ChevronDownIcon}
            label={FIND_WORDS.next}
            disabled={!total}
            onClick={() => step(1)}
          />
          {short ? moreOptions : replaceToggle}
          <Button
            variant="quiet"
            size="small"
            icon={XIcon}
            label={FIND_WORDS.close}
            aria-keyshortcuts="Escape"
            onClick={close}
          />
        </div>
        {more ? (
          // A group named by the button that opens it: the menu's own name, "In", says little without it.
          <div className={styles.row} id={`${id}-more`} role="group" aria-labelledby={`${id}-toggle`}>
            {short ? (
              <>
                {matchCase}
                {wholeWords}
              </>
            ) : null}
            <Option
              label={FIND_WORDS.regex}
              on={options.regex}
              onToggle={() => change({ regex: !options.regex })}
            >
              <RegexIcon />
            </Option>
            <Checkbox
              label={FIND_WORDS.ignoreAccents}
              checked={options.ignoreAccents}
              onChange={() => change({ ignoreAccents: !options.ignoreAccents })}
            />
            {short ? replaceToggle : null}
            <span className={styles.scope}>
              {/* The menu has this name of its own; the word beside it is what a person sees, and a press on it goes there. */}
              <label htmlFor={`${id}-scope`}>{FIND_WORDS.scope}</label>
              <Listbox
                id={`${id}-scope`}
                label={FIND_WORDS.scope}
                labelHidden
                variant="compact"
                value={options.scope}
                options={FIND_WORDS.scopes}
                onChange={(scope) => change({ scope: scope as FindScope })}
              />
            </span>
          </div>
        ) : null}
        {showReplace ? (
          <div className={styles.row}>
            <label htmlFor={`${id}-replace`} className="sr-only">
              {FIND_WORDS.replaceWith}
            </label>
            <input
              ref={replaceField}
              id={`${id}-replace`}
              className={styles.field}
              value={replacement}
              spellCheck={false}
              autoComplete="off"
              aria-keyshortcuts="Enter Control+Enter Meta+Enter"
              placeholder={FIND_WORDS.replaceWith}
              onChange={(event) => setReplacement(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (event.metaKey || event.ctrlKey) replaceEvery();
                else replaceThis();
              }}
            />
            <Button
              variant="quiet"
              size="small"
              icon={ReplaceIcon}
              label={FIND_WORDS.replaceOne}
              disabled={!total}
              onClick={replaceThis}
            />
            <Button
              variant="quiet"
              size="small"
              icon={ReplaceAllIcon}
              label={FIND_WORDS.replaceAll}
              disabled={!total}
              onClick={replaceEvery}
            />
          </div>
        ) : null}
        {fault ? (
          <p id={`${id}-fault`} className={styles.fault}>
            {fault}
          </p>
        ) : stopped === 'steps' ? (
          <p className={styles.fault}>{FIND_WORDS.tooSlow}</p>
        ) : null}
        {lostWords || blocked || note ? <p className={styles.note}>{lostWords || blocked || note}</p> : null}
        <span id={`${id}-keys`} className="sr-only">
          {FIND_WORDS.keys}
        </span>
        <Heard kind="find" words={said.words} again={String(said.times)} />
      </div>
    </>
  );
}

/** One of the options: a toggle with its name in a tooltip. */
function Option({
  label,
  on,
  onToggle,
  children,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <ToggleButton label={label} pressed={on} onClick={onToggle}>
        {children}
      </ToggleButton>
    </Tooltip>
  );
}

/** The button in the row under the title: opens the bar. Its tooltip names the key. */
function FindButton() {
  return (
    <Tooltip
      content={
        <>
          {FIND_WORDS.openTip}
          <Kbd shortcut="f" />
        </>
      }
    >
      <Button
        variant="quiet"
        icon={SearchIcon}
        aria-keyshortcuts={shortcutAria('f')}
        onClick={(event) => {
          // Safari does not focus a button that is clicked, and the bar gives the focus back to where it was.
          event.currentTarget.focus();
          window.dispatchEvent(new CustomEvent<FindKey>(ASK, { detail: 'find' }));
        }}
      >
        {FIND_WORDS.open}
      </Button>
    </Tooltip>
  );
}
