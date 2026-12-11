// The Closed α notice, on the server
// (FR-AU-55, FR-AU-56): its fixed text, its version, whether an account is
// still to be shown it, and the record of an acknowledgement. Nothing here is
// of Next.js. The notice gates pages and not API routes (API design, "Paths
// without a session"), so no route asks `closedAlphaNoticeDue`.
import { db } from './db.ts';

/**
 * FR-AU-56: the version of the notice. It "starts at 1 and is raised whenever
 * its fixed text changes", and an account whose recorded version is lower is
 * shown the notice once more. Version 2 added the sentence on feedback, with
 * the Feedback Widget: the owner's answer of 21 November 2026 raised the
 * version then (fw-notice-version, register D463), so that every account sees
 * the notice once more. Version 3 says that Send feedback is in the account
 * menu: the owner's answer of 11 December 2026 (v4a2-closed-alpha-sentence).
 * One change is still foreseen: the sentence with the contact address, added
 * before the first test user is admitted (FR-AU-55).
 */
export const CLOSED_ALPHA_NOTICE_VERSION = 3;

/** FR-AU-55: the fixed title, verbatim. */
export const CLOSED_ALPHA_NOTICE_TITLE = 'Closed α';

/**
 * FR-AU-55: the fixed body, verbatim, as a release with the Feedback Widget
 * shows it (register D111) and while there is no contact address: the first
 * six sentences and "To send feedback, choose Send feedback in the account menu
 * at the top of any page." The words "in the account menu" are the owner's
 * answer of 11 December 2026. Left out is "To reach the Ekdotico team, write to
 * [contact address]."
 */
export const CLOSED_ALPHA_NOTICE_BODY =
  'Ekdotico is in Closed α. Closed α is an early test release. Only invited people can create an account. This release does not reflect the planned first public version of Ekdotico. It may be unavailable at times, and the Ekdotico team makes no commitment about its availability. The Ekdotico team uses feedback from the people who test this release to design and develop the next steps. To send feedback, choose Send feedback in the account menu at the top of any page.';

/** What `GET /api/account/closed-alpha-notice` reports (API design, "Account"). */
export interface ClosedAlphaNoticeState {
  currentVersion: number;
  /** Null where the account has acknowledged no version. */
  acknowledgedVersion: number | null;
  acknowledgedAt: Date | null;
}

export async function closedAlphaNotice(userId: string): Promise<ClosedAlphaNoticeState> {
  const user = await db().user.findUnique({
    where: { id: userId },
    select: { closedAlphaNoticeVersion: true, closedAlphaNoticeAcknowledgedAt: true },
  });
  return {
    currentVersion: CLOSED_ALPHA_NOTICE_VERSION,
    acknowledgedVersion: user?.closedAlphaNoticeVersion ?? null,
    acknowledgedAt: user?.closedAlphaNoticeAcknowledgedAt ?? null,
  };
}

/**
 * FR-AU-55, FR-AU-56: whether the notice is shown in place of a page. Due
 * where the account has acknowledged nothing, or a version lower than the
 * current one; and due where nothing can be read of the account.
 */
export async function closedAlphaNoticeDue(userId: string): Promise<boolean> {
  const { acknowledgedVersion } = await closedAlphaNotice(userId);
  return !(acknowledgedVersion !== null && acknowledgedVersion >= CLOSED_ALPHA_NOTICE_VERSION);
}

/**
 * FR-AU-56: records the acknowledgement of this account, with the server's
 * time. Accepted "only for the current version": any other is `false`, and
 * nothing is written. Repeated for the version already recorded it changes
 * nothing, the time included: the one statement writes only where the recorded
 * version is absent or lower, so two requests at once record one time.
 */
export async function acknowledgeNotice(userId: string, version: unknown): Promise<boolean> {
  if (version !== CLOSED_ALPHA_NOTICE_VERSION) return false;
  await db().user.updateMany({
    where: {
      id: userId,
      OR: [{ closedAlphaNoticeVersion: null }, { closedAlphaNoticeVersion: { lt: version } }],
    },
    data: { closedAlphaNoticeVersion: version, closedAlphaNoticeAcknowledgedAt: new Date() },
  });
  return true;
}
