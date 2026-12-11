'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  Avatar,
  avatarInitials,
  Badge,
  ButtonLink,
  FormFault,
  Logo,
  MenuButton,
} from '@ekdotico/domico/components';
import {
  BellIcon,
  FilesIcon,
  LogOutIcon,
  MessageSquareIcon,
  PaletteIcon,
  SettingsIcon,
  type IconProps,
} from '@ekdotico/domico/icons';
import { AppearanceMenu } from '@ekdotico/domico/theme';
import { useReady } from '../../components/ready.ts';
import type { Fault } from '../../components/send.ts';
import { WIDGET_TEXT } from '../../lib/feedback/widget.ts';
import { FeedbackDialog } from './feedback-dialog.tsx';
import { NOTIFICATIONS_CHANGED } from './notifications/changed.ts';
import { useFittedLines, useRunningHead, useWriting } from './shell-hooks.ts';
import styles from './shell.module.css';
import { signOut, SIGN_OUT_TEXT } from './sign-out-button.tsx';

/**
 * FR-ED-42: the count of unread notifications, read again at each change of
 * page, since the header stays when the page changes. Where it cannot be
 * read, no count is shown: the list itself is one click away.
 */
function useUnread(): number {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  // A page that changes the count without changing the address says so.
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    const changed = () => setChanges((count) => count + 1);
    window.addEventListener(NOTIFICATIONS_CHANGED, changed);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, changed);
  }, []);
  useEffect(() => {
    let current = true;
    fetch('/api/notifications', { credentials: 'same-origin', cache: 'no-store', redirect: 'error' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { unread?: unknown } | null) => {
        if (current) setUnread(typeof body?.unread === 'number' ? body.unread : 0);
      })
      .catch(() => {
        if (current) setUnread(0);
      });
    return () => {
      current = false;
    };
  }, [pathname, changes]);
  return unread;
}

/** The words of the bar and of the account menu that are new with it. */
export const SHELL_TEXT = {
  documents: 'Documents',
  notifications: 'Notifications',
  settings: 'Account settings',
  appearance: 'Appearance',
  account: (name: string) => `Account: ${name}`,
};

/** The word of the notifications link, and the count of those unread (FR-ED-42) where there are any. */
export function NotificationsName({ unread }: { unread: number }) {
  return (
    <>
      <span className={styles.word}>{SHELL_TEXT.notifications}</span>
      {unread > 0 ? (
        <>
          {' '}
          <span className={styles.badge}>
            <Badge variant="new">{`${unread} unread`}</Badge>
          </span>
        </>
      ) : null}
    </>
  );
}

// The bar's pictures, at 18px and quieter than its words.
const DocumentsGlyph = (props: IconProps) => <FilesIcon {...props} size={18} className={styles.glyph} />;
const NotificationsGlyph = (props: IconProps) => <BellIcon {...props} size={18} className={styles.glyph} />;

// A refusal on a page scrolled down would be drawn out of sight, and the session it left standing unnoticed.
// Instant, and under the bar by the page's scroll padding. Declared here, so it runs once for each strip.
const intoView = (strip: HTMLElement | null) => strip?.scrollIntoView({ block: 'nearest' });

/**
 * The header of the signed-in pages: the product's name, which leads to the
 * list of documents; the page's title once its heading has gone; that list and
 * the notifications with their unread count (FR-ED-42); and the account menu,
 * with the account settings (FR-AU-85), the appearance, the feedback and the
 * way to sign out (FR-AU-84).
 */
export function ShellHeader({ feedback, name }: { feedback: boolean; name: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const ready = useReady();
  const unread = useUnread();
  const bar = useRef<HTMLElement>(null);
  const account = useRef<HTMLSpanElement>(null);
  const head = useRunningHead(bar);
  const { column, text: headText } = useFittedLines(head.text);
  useWriting(bar);
  const [appearance, setAppearance] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [fault, setFault] = useState<Fault | null>(null);
  // A refusal goes with the page it is shown on.
  const [faultPath, setFaultPath] = useState(pathname);
  if (faultPath !== pathname) {
    setFaultPath(pathname);
    setFault(null);
  }

  const current = (path: string) =>
    pathname === path || pathname.startsWith(`${path}/`) ? ('page' as const) : undefined;
  // The package's link is a plain anchor: a plain press goes by the router, as every link of the app does, and
  // a press that asks for a new tab or window is left to the browser.
  const go = (href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    router.push(href);
  };
  const leave = async () => {
    setFault(null);
    setLeaving(true);
    const refused = await signOut();
    if (refused) {
      setFault(refused);
      setLeaving(false);
    }
  };

  return (
    <>
      {/* `data-page-bar`: the package keeps its menus and tooltips clear of the bar. */}
      <header
        ref={bar}
        className={styles.top}
        data-page-bar=""
        data-document={/^\/documents\/[^/]+$/.test(pathname) ? '' : undefined}
      >
        <div className={styles.bar}>
          <Link href="/" prefetch={false} className={styles.home}>
            <Logo variant="ink" size={22} compact />
          </Link>
          <div
            ref={column}
            className={styles.head}
            data-shown={head.shown ? '' : undefined}
            aria-hidden="true"
          >
            <div className={styles.headRow}>
              <span className={styles.headRule} />
              <span ref={headText} className={styles.headText}>
                {head.text}
              </span>
              <span className={styles.headRule} />
            </div>
          </div>
          <div className={styles.end}>
            <div id="bar-tools" className={styles.tools} />
            <nav aria-label="Main" className={styles.nav}>
              <ButtonLink
                variant="quiet"
                href="/"
                icon={DocumentsGlyph}
                onClick={go('/')}
                aria-current={pathname === '/' ? 'page' : undefined}
              >
                <span className={styles.word}>{SHELL_TEXT.documents}</span>
              </ButtonLink>
              <ButtonLink
                variant="quiet"
                href="/notifications"
                icon={NotificationsGlyph}
                onClick={go('/notifications')}
                aria-current={current('/notifications')}
              >
                <NotificationsName unread={unread} />
              </ButtonLink>
            </nav>
            <span className={styles.divider} aria-hidden="true" />
            <span ref={account} className={styles.account}>
              <MenuButton
                variant="quiet"
                align="end"
                label={<Avatar name={name} collaboratorSlot={1} size="sm" decorative />}
                // WCAG 2.5.3: the name begins with the letters the picture shows, from the function that draws them.
                aria-label={`${avatarInitials(name)} ${SHELL_TEXT.account(name)}`}
                disabled={!ready}
                items={[
                  {
                    label: SHELL_TEXT.settings,
                    icon: SettingsIcon,
                    onSelect: () => router.push('/settings'),
                  },
                  { label: SHELL_TEXT.appearance, icon: PaletteIcon, onSelect: () => setAppearance(true) },
                  // FR-AU-60, FR-AU-61: only where the switch is on.
                  ...(feedback
                    ? [
                        {
                          label: WIDGET_TEXT.control,
                          icon: MessageSquareIcon,
                          onSelect: () => setFeedbackOpen(true),
                        },
                      ]
                    : []),
                  {
                    label: SIGN_OUT_TEXT.action,
                    icon: LogOutIcon,
                    separatorBefore: true,
                    disabled: leaving,
                    onSelect: () => void leave(),
                  },
                ]}
              />
            </span>
          </div>
        </div>
        <p aria-live="polite" className={styles.leaving}>
          {leaving ? <span>{SIGN_OUT_TEXT.pending}</span> : null}
        </p>
      </header>
      {/* Outside the sticky bar, in the flow of the page, as /4 sets it: inside the bar it made the bar taller
          than the room the page keeps for it, and covered a focused control (WCAG 2.4.11). */}
      {fault ? (
        <div ref={intoView} className={styles.faultStrip}>
          <div className={styles.fault}>
            {/* Announced, and focus stays on the account button, whose menu is the way to try again. */}
            <FormFault title={fault.message} autoFocus={false} />
          </div>
        </div>
      ) : null}
      {/* The package's one appearance control, opened from the account menu and hung from its button. */}
      <AppearanceMenu open={appearance} onOpenChange={setAppearance} anchorRef={account} />
      {feedback ? <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} /> : null}
    </>
  );
}
