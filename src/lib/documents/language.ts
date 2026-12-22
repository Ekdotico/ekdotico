// The language of a whole document, kept on the server (D658), from the list in ./language-tags.ts. Whether a caller
// may set it is not decided here: the route asks ./access.ts first. Nothing here is of Next.js or of the editor.
import { db } from '../db.ts';
import type { LanguageTag } from './language-tags.ts';
import { COLLABORATOR_ROLE, holds, type Permission } from './permissions.ts';
import { lockDocument } from './sharing.ts';

/**
 * Who may set the document's language: whoever may rename it, the Owner, and Editors only where the Owner granted
 * it (the owner's answer to `v4a10-who-sets-language`, 22 December 2026). The route authorises for it, this module
 * checks it again under the lock, and the page offers the control only to an account that holds it.
 */
export const SETS_LANGUAGE: Permission = 'document.rename';

/**
 * Stores the document's language, or takes it away (`null`), for a caller who was authorised to rename the
 * document. `'written'` where it changed; `'unchanged'` where it already was that language, and nothing is written;
 * false where the caller may not: the document was deleted, or entered a clearing, or the caller lost the role or
 * the permission between the authorisation and this write. As a rename does, the row is held and the role read
 * again under it. A change of the language is an edit, so `updatedAt` moves; asking for the same one is not.
 */
export async function setDocumentLanguage(
  id: string,
  language: LanguageTag | null,
  userId: string,
): Promise<'written' | 'unchanged' | false> {
  return db().$transaction(async (tx) => {
    if (!(await lockDocument(tx, id))) return false;
    const found = await tx.document.findUnique({
      where: { id },
      select: {
        ownerId: true,
        permissionSet: true,
        language: true,
        deletedAt: true,
        clearingAt: true,
        collaborators: { where: { userId }, select: { role: true } },
      },
    });
    const held = found?.collaborators[0]?.role;
    const role = found?.ownerId === userId ? 'owner' : held ? COLLABORATOR_ROLE[held] : null;
    if (!found || !role || !holds(found.permissionSet, role, SETS_LANGUAGE)) return false;
    // FR-AU-91: a document in a clearing is read-only for everyone. Read under the lock, so nothing moves after.
    if (found.deletedAt !== null || found.clearingAt !== null) return false;
    if (found.language === language) return 'unchanged';
    await tx.document.update({ where: { id }, data: { language, updatedAt: new Date() } });
    return 'written';
  });
}
