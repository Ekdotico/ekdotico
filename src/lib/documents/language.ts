// The language of a whole document, kept on the server (D658), from the list in ./language-tags.ts. Whether a caller
// may set it is not decided here: the route asks ./access.ts first. Nothing here is of Next.js or of the editor.
import { db } from '../db.ts';
import type { LanguageTag } from './language-tags.ts';
import { COLLABORATOR_ROLE, holds } from './permissions.ts';
import { lockDocument } from './sharing.ts';

/**
 * Stores the document's language, or takes it away (`null`), for a caller who was authorised to edit the
 * document's content; false where nothing was written: the document was deleted, or entered a clearing, or the
 * caller lost the role or the permission between the authorisation and this write. As a rename does, the row is
 * held and the role read again under it. A change of the language is an edit, so `updatedAt` moves.
 */
export async function setDocumentLanguage(
  id: string,
  language: LanguageTag | null,
  userId: string,
): Promise<boolean> {
  return db().$transaction(async (tx) => {
    if (!(await lockDocument(tx, id))) return false;
    const found = await tx.document.findUnique({
      where: { id },
      select: {
        ownerId: true,
        permissionSet: true,
        collaborators: { where: { userId }, select: { role: true } },
      },
    });
    const held = found?.collaborators[0]?.role;
    const role = found?.ownerId === userId ? 'owner' : held ? COLLABORATOR_ROLE[held] : null;
    if (!found || !role || !holds(found.permissionSet, role, 'document.content.edit')) return false;
    const { count } = await tx.document.updateMany({
      // FR-AU-91: a document in a clearing is read-only for everyone.
      where: { id, deletedAt: null, clearingAt: null },
      data: { language, updatedAt: new Date() },
    });
    return count === 1;
  });
}
