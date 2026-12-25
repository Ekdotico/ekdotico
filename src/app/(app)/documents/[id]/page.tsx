// The page of one document (the owner's decision E4 of 8 October 2026: its
// address is `/documents/[id]`): the title, the mark "Not recorded"
// (FR-ED-43), and the editor.
//
// The page authorises the request itself, by the one function every route of a
// document asks (NFR-SE-04, FR-ED-39). To an account that holds no role on the
// document, the address is no page: a document that does not exist, one that
// is deleted, and one of another account are the same answer (the owner's
// answer to Q8 of the plan), but for a document deleted before a clearing, which those who held a role on it may
// read until the day (FR-AU-91; the owner's answer to S23-1, 26 Oct 2026). Nothing of the document's content is rendered
// here: it arrives over the collaboration connection, which authorises the
// account again (FR-AU-08).
import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { Tooltip } from '@ekdotico/domico/components';
import { noticeRuns } from '../../../../lib/clearing/period.ts';
import { authorise } from '../../../../lib/documents/access.ts';
import { languageTag } from '../../../../lib/documents/language-tags.ts';
import { SETS_LANGUAGE } from '../../../../lib/documents/language.ts';
import { holds } from '../../../../lib/documents/permissions.ts';
import { settings } from '../../../../lib/settings.ts';
import { reading } from '../../../page-fault.ts';
import styles from '../../../pages.module.css';
import { currentAccount, titled } from '../../account.ts';
import { NOT_RECORDED, NOT_RECORDED_EXPLANATION } from '../../not-recorded.ts';
import { DocumentTitle } from './document-title.tsx';
import contents from './contents.module.css';
import { DocumentView } from './document-view.tsx';
import editor from './editor.module.css';
import { ExportDraft } from './export-draft.tsx';
import {
  CONTENTS_SLOT,
  COUNTS_SLOT,
  EXPORT_SAYS,
  FIND_SLOT,
  INSPECTOR_SLOT,
  PEOPLE_SLOT,
  STATUS_LINE,
  STATUS_ROOM,
  STATUS_SLOT,
} from './people-slot.ts';
import { SharingLink } from './sharing-link.tsx';
import line from './status-line.module.css';

type Props = { params: Promise<{ id: string }> };

// Once for each request, for the title and for the page. The account is the
// session's, validated in account.ts; the identifier is whatever the address
// holds, and `authorise` reads it as one or as none.
const open = cache(async (id: string) => {
  const { userId } = await currentAccount();
  // A fault of the read is the page of a fault, and one line (page-fault.ts).
  return reading(() => authorise(userId, id, 'document.view'));
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // FR-AU-55: nothing of the document while the notice is due, its title included.
  if ((await currentAccount()).noticeDue) return titled('Document');
  const access = await open((await params).id);
  return titled(access.outcome === 'allowed' ? access.document.title : 'Page not found');
}

export default async function DocumentPage({ params }: Props) {
  if ((await currentAccount()).noticeDue) return null; // FR-AU-55: see account.ts
  const access = await open((await params).id);
  // `document.view` is held by every role (FR-ED-44), so there is no 403 here.
  if (access.outcome !== 'allowed') notFound();
  const { document, role } = access;
  // A document deleted or in a clearing is renamed by no one, and its language is set by no one.
  const writable = document.deletedAt === null && document.clearingAt === null;
  return (
    <>
      {/* The sheet the title and the text stand on is the design package's (`ekd-sheet`). It sets the writing serif,
          which its width of 64 characters is measured in, so the one box inside it is the interface's again; the
          title and the text then take their own. */}
      <div className="ekd-sheet" data-sheet="">
        <div className={editor.within}>
          {/* The title is text, whatever it holds (NFR-SE-08). */}
          {/* FR-ED-35: an account that may rename the document renames it here, where the title stands. */}
          <DocumentTitle
            documentId={document.id}
            title={document.title}
            language={languageTag(document.language)}
            canRename={holds(document.permissionSet, role, 'document.rename') && writable}
          />
          {/* What the export says: above the row and not in it, since the row stays over the text as it scrolls. */}
          <div id={EXPORT_SAYS} className={editor.says} />
          {/* One ruled row under the title. Tab order: title, contents menu, mark, Sharing, Export, status. It is not
              marked `data-page-bar`: as on /4, the top bar's menu and the list of blocks may open over it. The text is
              kept clear of it by status-room.ts. */}
          <div className={editor.working} data-working-row="">
            {/* The contents menu, which the editor draws here while the box is not shown (./contents.tsx). First, at
                the text's edge, as on /4. */}
            <span id={CONTENTS_SLOT} className={contents.slot} />
            {document.recording === 'UNRECORDED' ? (
              <Tooltip content={NOT_RECORDED_EXPLANATION}>{NOT_RECORDED}</Tooltip>
            ) : null}
            {/* FR-ED-17: the people who have the document open, which the editor draws here once it is connected. */}
            <span id={PEOPLE_SLOT} className={`${styles.peopleSlot} ${editor.people}`} />
            <div className={editor.workingEnd}>
              {/* FR-ED-21, FR-ED-37: the sharing settings, for every role. */}
              {document.deletedAt === null ? <SharingLink documentId={document.id} /> : null}
              {/* FR-EX-36, FR-ED-44: the draft export, for a role that holds the permission. The editor has this page
                  read again when its role or its permissions change (FR-ED-40 (g)), so the control follows them. */}
              {holds(document.permissionSet, role, 'document.export.draft') ||
              noticeRuns(document, new Date()) ? (
                <ExportDraft documentId={document.id} />
              ) : null}
              {/* FR-ED-50: the button that opens find and replace, which the editor draws here once it is mounted.
                  Last, so that the Tab order of the row that stood before it is as it was. */}
              <span id={FIND_SLOT} />
              {/* The inspector's button under 1100px, which the editor draws here (./inspector.tsx). Last. */}
              <span id={INSPECTOR_SLOT} />
            </div>
          </div>
          {/* D646: the status line, fixed to the foot of the window. It stands here in the page so that the status
              of the connection follows the row in the Tab order. */}
          <div id={STATUS_LINE} className={line.line} data-page-bar="">
            <div className={line.inner}>
              <div id={COUNTS_SLOT} className={line.counts} />
              <div id={STATUS_SLOT} className={line.sync} />
            </div>
          </div>
          <div className={editor.view}>
            <DocumentView
              documentId={document.id}
              // FR-ED-44: fixed by role. The server discards what a role that cannot
              // edit sends (FR-ED-39); this only withdraws the controls.
              role={role}
              canEdit={
                holds(document.permissionSet, role, 'document.content.edit') && document.clearingAt === null
              }
              // FR-ED-23: "30 seconds (an initial value)".
              errorAfterMs={settings().collabErrorAfterMs}
              imageDays={settings().imageUnreferencedDays}
              // FR-AU-91: the page is opened already read-only, with the fixed statement, for a document in a clearing.
              deletedOn={document.clearingAt?.toISOString() ?? null}
              alreadyDeleted={document.deletedAt !== null}
              // D658: read from the row each time the page is; a tab is told to read the page again when it changes.
              language={languageTag(document.language)}
              // Whoever may rename the document sets it; others see it. The page is read again when the role or the
              // permissions change (FR-ED-40 (g)), so the control follows them.
              setsLanguage={holds(document.permissionSet, role, SETS_LANGUAGE) && writable}
            />
          </div>
        </div>
      </div>
      {/* The status line's room, after the sheet (./status-room.ts). */}
      <div id={STATUS_ROOM} className={line.room} aria-hidden="true" />
    </>
  );
}
