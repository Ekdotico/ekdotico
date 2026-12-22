// The language of a whole document, kept on the server (D658; NFR-I18-02; Q106 answered on 4 December 2026): its
// route, called as Next.js calls it, against a provisioned database, with every refusal; the database's own hold on
// the column; and the notice that makes every open tab of the document read its page again, through the real
// collaboration server in this process and the real provider of the editor.
import type { AddressInfo } from 'node:net';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { listen, until } from './channel.ts';
import { cookiesOf, createAccount, load, ORIGIN, prepare, signIn } from './identity.ts';

const database = prepare('doclanguage', { TRUSTED_PROXY_COUNT: '1' });
const loaded = await load();
const { auth, db, valkey, settings } = loaded;
const { createDocument } = await import('../../src/lib/documents/documents.ts');
const { defaultPermissionSet } = await import('../../src/lib/documents/permissions.ts');
const { setDocumentLanguage } = await import('../../src/lib/documents/language.ts');
const { COLLAB_PATH } = await import('../../src/lib/collab/protocol.ts');
const { createCollabServer } = await import('../../src/collab/server.ts');
const route = await import('../../src/app/api/documents/[id]/language/route.ts');

const UNKNOWN = '3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b';
const INVALID =
  'The request must give the language as one of the tags en, el, fr, de, it or es, or as null, and nothing else. The language was not changed.';

let people = 0;
async function person(prefix = 'writer') {
  const email = `${prefix}${++people}@example.com`;
  const id = await createAccount(auth, email);
  return { id, cookie: cookiesOf(await signIn(auth, email)) };
}
const documentOf = async (userId: string) => (await createDocument(userId)).id;
const share = (documentId: string, userId: string, role: 'EDITOR' | 'REVIEWER' | 'VIEWER') =>
  db().documentCollaborator.create({ data: { documentId, userId, role } });
const row = (id: string) => db().document.findUniqueOrThrow({ where: { id } });
/** The Owner lets Editors rename the document, or takes it back: off by default (FR-ED-44). */
async function editorsRename(id: string, on: boolean) {
  const set = defaultPermissionSet() as Record<string, Record<string, unknown>>;
  set['document.rename']!.editor = on;
  await db().document.update({ where: { id }, data: { permissionSet: set as never } });
}

/** A PUT as a page sends it: JSON, from the application's origin, unless a test says otherwise. */
function put(
  id: string,
  cookie: string | undefined,
  body: unknown,
  { type = 'application/json', origin = ORIGIN }: { type?: string; origin?: string | null } = {},
) {
  const request = new Request(`${ORIGIN}/api/documents/${id}/language`, {
    method: 'PUT',
    headers: {
      'content-type': type,
      ...(origin ? { origin } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return route.PUT(request, { params: Promise.resolve({ id }) });
}

async function refused(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = await response.json();
  expect(Object.keys(body)).toEqual(['error']);
  return body.error as { code: string; message: string };
}

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await db().$disconnect();
  valkey().disconnect();
  database.drop();
});

describe('a document has no language until a writer sets one (Q106)', () => {
  it('is created without one, and nothing assumes one', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    expect((await row(id)).language).toBeNull();
  });
});

describe('setting the language of a document (D658)', () => {
  // Whoever may rename the document (the owner's answer of 22 December 2026, `v4a10-who-sets-language`).
  it('is done by the Owner, and by an Editor the Owner lets rename, to any of the six, and taken away with null', async () => {
    const owner = await person();
    const editor = await person();
    const id = await documentOf(owner.id);
    await share(id, editor.id, 'EDITOR');
    await editorsRename(id, true);
    for (const [who, language] of [
      [owner, 'el'],
      [editor, 'fr'],
      [owner, 'de'],
      [editor, 'it'],
      [owner, 'es'],
      [editor, 'en'],
    ] as const) {
      const response = await put(id, who.cookie, { language });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ language });
      expect((await row(id)).language).toBe(language);
    }
    const before = (await row(id)).updatedAt;
    const cleared = await put(id, editor.cookie, { language: null });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ language: null });
    const after = await row(id);
    expect(after.language).toBeNull();
    // A change of the language is an edit.
    expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it('writes nothing, and tells no tab, when the language asked for is the one already set', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    expect((await put(id, owner.cookie, { language: 'el' })).status).toBe(200);
    const before = (await row(id)).updatedAt;
    const channel = await listen();
    try {
      for (const language of ['el', 'el'] as const) {
        const again = await put(id, owner.cookie, { language });
        expect(again.status).toBe(200);
        expect(await again.json()).toEqual({ language });
      }
      // Not an edit: the documents list keeps its order.
      expect((await row(id)).updatedAt).toEqual(before);
      await channel.quiet();
      expect(channel.about(id)).toEqual([]);
      // A real change is still told.
      expect((await put(id, owner.cookie, { language: null })).status).toBe(200);
      await until(() => channel.about(id).length === 1);
      expect((await row(id)).updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      // And null asked for again is the same: nothing written.
      const cleared = (await row(id)).updatedAt;
      expect(await (await put(id, owner.cookie, { language: null })).json()).toEqual({ language: null });
      expect((await row(id)).updatedAt).toEqual(cleared);
    } finally {
      channel.stop();
    }
  });

  it('is refused without a session, before anything else', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    await refused(await put(id, undefined, { language: 'el' }), 401);
    await refused(await put(id, 'ekdotico.session_token=forged', { language: 'el' }), 401);
    expect((await row(id)).language).toBeNull();
  });

  it('is refused from another origin, and with no origin at all', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    await refused(
      await put(id, owner.cookie, { language: 'el' }, { origin: 'https://elsewhere.example' }),
      403,
    );
    await refused(await put(id, owner.cookie, { language: 'el' }, { origin: null }), 403);
    expect((await row(id)).language).toBeNull();
  });

  it('is refused to an Editor who may not rename the document, and to a Reviewer and a Viewer, whatever the body', async () => {
    const owner = await person();
    const editor = await person();
    const reviewer = await person();
    const viewer = await person();
    const id = await documentOf(owner.id);
    await share(id, editor.id, 'EDITOR');
    await share(id, reviewer.id, 'REVIEWER');
    await share(id, viewer.id, 'VIEWER');
    // Editors may edit the text and, by default, not rename the document: no language either.
    for (const who of [editor, reviewer, viewer]) {
      const error = await refused(await put(id, who.cookie, { language: 'el' }), 403);
      expect(error.code).toBe('forbidden');
      // Authorisation before validation: nothing is said of a body to a caller who may not.
      await refused(await put(id, who.cookie, 'not json'), 403);
      await refused(await put(id, who.cookie, { language: 'el' }, { type: 'text/plain' }), 403);
      await refused(await put(id, who.cookie, { language: 'xx' }), 403);
    }
    expect((await row(id)).language).toBeNull();
    // Let Editors rename: the Editor sets it, the Reviewer and the Viewer still may not (their cell is "never").
    await editorsRename(id, true);
    expect((await put(id, editor.cookie, { language: 'el' })).status).toBe(200);
    for (const who of [reviewer, viewer]) await refused(await put(id, who.cookie, { language: 'fr' }), 403);
    // Taken back: refused again, and nothing changes.
    await editorsRename(id, false);
    await refused(await put(id, editor.cookie, { language: 'fr' }), 403);
    expect((await row(id)).language).toBe('el');
  });

  it('answers another account’s document as one that does not exist, and changes nothing', async () => {
    const owner = await person();
    const stranger = await person();
    const id = await documentOf(owner.id);
    const theirs = await refused(await put(id, stranger.cookie, { language: 'el' }), 404);
    const none = await refused(await put(UNKNOWN, stranger.cookie, { language: 'el' }), 404);
    expect(theirs).toEqual(none);
    await refused(await put('not-an-identifier', stranger.cookie, { language: 'el' }), 404);
    expect((await row(id)).language).toBeNull();
  });

  it('refuses a value outside the list, and a body that is not one, and changes nothing', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    await put(id, owner.cookie, { language: 'el' });
    for (const body of [
      { language: 'EN' },
      { language: 'en-GB' },
      { language: 'gr' },
      { language: 'xx' },
      { language: '' },
      { language: ' el' },
      { language: 5 },
      { language: true },
      { language: ['el'] },
      { language: { tag: 'el' } },
      {},
      { lang: 'el' },
      { language: 'fr', title: 'Renamed' },
      { language: null, extra: null },
      [{ language: 'fr' }],
      'null',
      '"fr"',
      'not json',
      '{"language":"fr"',
      `{"language":"${'f'.repeat(300)}"}`,
    ]) {
      const error = await refused(await put(id, owner.cookie, body), 422);
      expect(error).toEqual({ code: 'invalid_request', message: INVALID });
    }
    // A body not sent as JSON is a 415, after the authorisation.
    expect((await put(id, owner.cookie, { language: 'fr' }, { type: 'text/plain' })).status).toBe(415);
    expect((await row(id)).language).toBe('el');
  });

  it('is refused for a document in a clearing (FR-AU-91) and for a deleted one (FR-ED-36)', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    await db().document.update({ where: { id }, data: { clearingAt: new Date(Date.now() + 86_400_000) } });
    await refused(await put(id, owner.cookie, { language: 'el' }), 409);
    const gone = await documentOf(owner.id);
    await db().document.update({
      where: { id: gone },
      data: { deletedAt: new Date(), deletedById: owner.id },
    });
    await refused(await put(gone, owner.cookie, { language: 'el' }), 404);
    expect((await row(id)).language).toBeNull();
    expect((await row(gone)).language).toBeNull();
  });

  it('is written under the role the caller holds at the write, not at the authorisation', async () => {
    const owner = await person();
    const editor = await person();
    const id = await documentOf(owner.id);
    await share(id, editor.id, 'EDITOR');
    // An Editor who may not rename the document may not set its language here either.
    expect(await setDocumentLanguage(id, 'el', editor.id)).toBe(false);
    await editorsRename(id, true);
    expect(await setDocumentLanguage(id, 'el', editor.id)).toBe('written');
    // Between an authorisation and the write: the Owner took the renaming back from Editors; the Editor became a
    // Viewer; the Editor was removed.
    await editorsRename(id, false);
    expect(await setDocumentLanguage(id, 'fr', editor.id)).toBe(false);
    await editorsRename(id, true);
    await db().documentCollaborator.updateMany({
      where: { documentId: id, userId: editor.id },
      data: { role: 'VIEWER' },
    });
    expect(await setDocumentLanguage(id, 'fr', editor.id)).toBe(false);
    await db().documentCollaborator.deleteMany({ where: { documentId: id, userId: editor.id } });
    expect(await setDocumentLanguage(id, 'fr', editor.id)).toBe(false);
    expect((await row(id)).language).toBe('el');
    // The Owner's renaming is not adjustable (FR-ED-44): no permission set takes it from the Owner.
    const set = defaultPermissionSet() as Record<string, Record<string, unknown>>;
    set['document.rename']!.owner = false;
    await db().document.update({ where: { id }, data: { permissionSet: set as never } });
    expect(await setDocumentLanguage(id, 'de', owner.id)).toBe('written');
  });

  it('is not written to a document that entered a clearing or was deleted after the authorisation', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    await db().document.update({ where: { id }, data: { clearingAt: new Date() } });
    expect(await setDocumentLanguage(id, 'el', owner.id)).toBe(false);
    await db().document.update({ where: { id }, data: { clearingAt: null, deletedAt: new Date() } });
    expect(await setDocumentLanguage(id, 'el', owner.id)).toBe(false);
    expect((await row(id)).language).toBeNull();
  });

  it('is held to the list by the database as well', async () => {
    const owner = await person();
    const id = await documentOf(owner.id);
    await expect(db().document.update({ where: { id }, data: { language: 'xx' } })).rejects.toThrow();
    await expect(db().document.update({ where: { id }, data: { language: 'EL' } })).rejects.toThrow();
    await db().document.update({ where: { id }, data: { language: 'es' } });
    expect((await row(id)).language).toBe('es');
  });
});

describe('the other open tabs of the document', () => {
  it('are told to read the page again within 5 seconds of a change, by a notice that carries nothing else', async () => {
    const channel = await listen();
    const collab = createCollabServer({ ...settings(), limits: settings().limits }, { recheckMs: 3_600_000 });
    await new Promise<void>((resolve) => collab.httpServer.listen(0, resolve));
    await collab.listenForEvents();
    const port = (collab.httpServer.address() as AddressInfo).port;
    const sockets: HocuspocusProviderWebsocket[] = [];
    try {
      const owner = await person();
      const viewer = await person();
      const id = await documentOf(owner.id);
      const other = await documentOf(owner.id);
      await share(id, viewer.id, 'VIEWER');
      const open = (cookie: string, name: string) => {
        class Socket extends WebSocket {
          constructor(url: string) {
            super(url, { headers: { cookie, origin: ORIGIN } } as never);
          }
        }
        const socket = new HocuspocusProviderWebsocket({
          url: `ws://127.0.0.1:${port}${COLLAB_PATH}`,
          WebSocketPolyfill: Socket,
        });
        sockets.push(socket);
        const provider = new HocuspocusProvider({ websocketProvider: socket, name });
        const heard: string[] = [];
        provider.on('stateless', ({ payload }: { payload: string }) => heard.push(payload));
        const synced = new Promise<void>((resolve) => provider.on('synced', () => resolve()));
        provider.attach();
        return { heard, synced };
      };
      const tabs = [open(owner.cookie, id), open(viewer.cookie, id), open(owner.cookie, other)];
      for (const tab of tabs) await tab.synced;
      const language = (tab: (typeof tabs)[number]) =>
        tab.heard.filter((each) => each === '{"kind":"language"}');

      expect((await put(id, owner.cookie, { language: 'el' })).status).toBe(200);
      // Every tab of the document, a reader's too, since the text it reads is now marked.
      await until(() => language(tabs[0]!).length === 1 && language(tabs[1]!).length === 1);
      // The message on the channel names the document and nothing else (NFR-SE-19).
      expect(channel.about(id)).toEqual([`{"kind":"document-language-changed","documentId":"${id}"}`]);
      // A refused change tells nobody.
      await put(id, owner.cookie, { language: 'xx' });
      await channel.quiet();
      expect(language(tabs[0]!)).toHaveLength(1);
      // Another document's tab is told nothing.
      expect(language(tabs[2]!)).toEqual([]);
    } finally {
      for (const socket of sockets) socket.destroy();
      channel.stop();
      await collab.stop();
    }
  });
});
