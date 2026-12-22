// D658: the language of the whole document, kept with it on the server. A route of its own under the
// document, as the permission set's is, because the rename at `[id]` is authorised for `document.rename`
// before its body is read, and the language is set by whoever may edit the document's content
// (`document.content.edit`, FR-ED-44: the Owner and the Editors), which the Docs do not otherwise settle.
// The handler is made by `documentRoute`: the origin first, then the session's row, then the document and
// the permission, all before the body is read; ../../../../../lib/documents/language.ts reads the caller's role
// again under the lock of the document. A clearing refuses it (FR-AU-91: the document is read-only).
import { publishCollabEvent } from '../../../../../lib/collab/events.ts';
import { authorise, refusal } from '../../../../../lib/documents/access.ts';
import { languageTag } from '../../../../../lib/documents/language-tags.ts';
import { setDocumentLanguage } from '../../../../../lib/documents/language.ts';
import { documentRoute } from '../../../../../lib/documents/route.ts';
import { refusedByClearing } from '../../../../../lib/clearing/answer.ts';
import { errorResponse, notJson, readJson } from '../../../../../lib/http.ts';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
// `{"language":"en"}` and some white space: anything longer is no honest request.
const MAX_BODY_BYTES = 256;

// Text for a person, for the owner's approval.
const INVALID =
  'The request must give the language as one of the tags en, el, fr, de, it or es, or as null, and nothing else. The language was not changed.';

/**
 * `{ "language": "el" }` sets the document's language, and `{ "language": null }` takes it away; nothing else.
 * Authorisation before validation (the owner's answer to Q8): nothing is said of the body to a caller who may
 * not edit the document. The answer is `{ "language": … }` as it is now stored.
 */
export const PUT = documentRoute('document.content.edit', async ({ request, document, session }) => {
  const unsupported = notJson(request);
  if (unsupported) return unsupported;
  const body = await readJson(request, MAX_BODY_BYTES);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return errorResponse(422, 'invalid_request', INVALID);
  }
  const { language, ...rest } = body as Record<string, unknown>;
  const tag = languageTag(language);
  if (Object.keys(rest).length > 0 || !Object.hasOwn(body, 'language') || (language !== null && !tag)) {
    return errorResponse(422, 'invalid_request', INVALID);
  }

  if (!(await setDocumentLanguage(document.id, tag, session.userId))) {
    // The role or the permission went since the request was authorised: the caller is told so, as a rename is.
    const now = await authorise(session.userId, document.id, 'document.content.edit');
    if (now.outcome !== 'allowed') return refusal(now, session.userId, document.id, 'document.content.edit');
    // Or the document entered a clearing since (FR-AU-91), or was deleted beside this request.
    return (
      (await refusedByClearing(document.id, 'change')) ??
      refusal({ outcome: 'not_found' }, session.userId, document.id)
    );
  }
  // Every open tab of the document reads the page again, and with it the language (src/collab/server.ts). After
  // the commit; a notice that is not sent leaves the other tabs on the old language until they are next loaded.
  await publishCollabEvent({ kind: 'document-language-changed', documentId: document.id });
  return Response.json({ language: tag }, { headers: NO_STORE });
});
