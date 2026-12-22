// The channel on which the web application tells every collaboration server
// instance of a change that ends or alters open connections (NFR-SE-03 (d),
// FR-ED-40): a Valkey channel, since Valkey is what the instances share
// (NFR-SC-04). The web application publishes; each collaboration server
// subscribes (src/collab/server.ts) and acts on the connections it holds.
//
// The events are the list of FR-ED-40, and one more. Built so far: (a) and (b),
// a removal, a leave, and a change of role (`collaborator-changed`); (c), the
// deletion of a document; (d), the end of a session (`session-ended`); and
// (g), a change of the permission set (`permission-set-changed`), and (i), a
// document entering or leaving the notice period of a clearing
// (`clearing-changed`). The one more is not of FR-ED-40 and ends or alters no
// connection: the document's language changed (D658,
// `document-language-changed`), and every open tab of it reads its page again.
// It has no re-check behind it: a tab whose notice was lost keeps the old
// language until it is next loaded. The
// slices that build the others add a member to `CollabEvent`, a case to
// `readEvent`, a publish after the commit of the change, and a case where the
// collaboration server acts on an event.
//
// A notice can be lost: Valkey keeps no message for a subscriber that is not
// connected, and a publish can fail after its change was committed. The
// channel is the fast path and never the guarantee; the guarantee is the
// re-check of every open connection at least once in 60 seconds (FR-ED-41,
// NFR-SE-03 (e)), which `recheck` of src/collab/server.ts runs: a lost notice
// leaves a connection open for no longer than that.
//
// NFR-SE-19: a message holds the kind and identifiers of the application, and
// nothing else: no title, no content, no address. A message is read as data
// and is never obeyed for what it says: anything that reaches Valkey can
// publish one, and a genuine one can arrive after what it tells of was undone.
// It is a reason to look, and the collaboration server acts on what the
// document's row then says (src/collab/server.ts, `endDocument`).
//
// Nothing here is of Next.js.
import { Redis } from 'ioredis';
import { faultOf } from '../fault.ts';
import { settings } from '../settings.ts';
import { valkey } from '../valkey.ts';

/** One change, as it is published. A union: each event of FR-ED-40 that is built is a member. */
export type CollabEvent =
  /** FR-ED-40 (c): the document was deleted; every connection to it is closed. */
  | { kind: 'document-deleted'; documentId: string }
  /**
   * FR-ED-40 (a), (b): this user was removed from the document, or left it, or
   * holds another role on it. The server looks at that user's connections to
   * that document, and closes them or switches them as the rows say.
   */
  | { kind: 'collaborator-changed'; documentId: string; userId: string }
  /**
   * FR-ED-40 (d): a session of this user ended, by sign-out, by revocation, by
   * a change of the password or of the address, or with the account. The
   * server looks at every connection the user holds, and closes those whose
   * session no longer stands.
   */
  | { kind: 'session-ended'; userId: string }
  /**
   * FR-ED-40 (g): the Owner changed the permission set of this document. The
   * server looks at every open connection to it and applies the new set in
   * place, closing none and switching none between editable and read-only.
   */
  | { kind: 'permission-set-changed'; documentId: string }
  /**
   * FR-ED-40 (i): a clearing was confirmed for this document, or cancelled for it, or its ownership
   * passed to another account. The server looks at every open connection to it and makes each read-only
   * in place, or gives it back what its role allows (the rows decide, as for (g)).
   */
  | { kind: 'clearing-changed'; documentId: string }
  /**
   * D658: the language of this document was set or taken away. The server tells every open connection to it to
   * read the page again (`languageNotice`), which reads the language from the row; the notice carries no value.
   */
  | { kind: 'document-language-changed'; documentId: string };

/**
 * The one channel. Every instance of the collaboration server subscribes to it.
 * The name is `COLLAB_EVENTS_CHANNEL` where that is set, and is not set in
 * production: the tests give each run a name of its own, since Valkey is shared
 * by every run on a machine and a run that reads the channel would hear the
 * events of another. Read once, as `COLLAB_PORT` is.
 */
export const COLLAB_EVENTS_CHANNEL = process.env.COLLAB_EVENTS_CHANNEL || 'ekdotico:collab-events';

// `Document.id` as the application writes it (FR-ED-35).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// `User.id` as the identity library writes it; a session's identifier is of the same form.
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The event a message holds, or null for anything else: text that is not
 * JSON, a kind this version does not know (another version of the web
 * application may be running beside it during a deployment), or a field that
 * is not what its kind takes. Each field is read by name, so nothing else a
 * message carries goes further.
 */
export function readEvent(message: string): CollabEvent | null {
  let read: unknown;
  try {
    read = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof read !== 'object' || read === null) return null;
  const { kind, documentId, userId } = read as Record<string, unknown>;
  const document = typeof documentId === 'string' && UUID.test(documentId) ? documentId : null;
  const user = typeof userId === 'string' && USER_ID.test(userId) ? userId : null;
  if (kind === 'document-deleted' && document) return { kind, documentId: document };
  if (kind === 'collaborator-changed' && document && user)
    return { kind, documentId: document, userId: user };
  if (kind === 'session-ended' && user) return { kind, userId: user };
  if (kind === 'permission-set-changed' && document) return { kind, documentId: document };
  if (kind === 'clearing-changed' && document) return { kind, documentId: document };
  if (kind === 'document-language-changed' && document) return { kind, documentId: document };
  return null;
}

/** What a line says a change was about: its document where it has one, else its user (NFR-SE-19: identifiers only). */
function subjectOf(event: CollabEvent): string {
  return 'documentId' in event ? `document ${event.documentId}` : `user ${event.userId}`;
}

/** The message of an event, field by field, so that nothing else an object carries is sent. */
function messageOf(event: CollabEvent): string {
  switch (event.kind) {
    case 'document-deleted':
      return JSON.stringify({ kind: event.kind, documentId: event.documentId });
    case 'collaborator-changed':
      return JSON.stringify({ kind: event.kind, documentId: event.documentId, userId: event.userId });
    case 'session-ended':
      return JSON.stringify({ kind: event.kind, userId: event.userId });
    case 'permission-set-changed':
    case 'clearing-changed':
    case 'document-language-changed':
      return JSON.stringify({ kind: event.kind, documentId: event.documentId });
  }
}

/**
 * Publishes a change that HAS BEEN COMMITTED. It never rejects, and answers
 * whether the notice was handed to Valkey: the change stands either way, so a
 * caller neither fails its request nor undoes anything for a notice that was
 * not sent. The failure is not silent: one line, with the kind, the document's
 * identifier (or the user's, for an event that has no document), and the class
 * of the fault (NFR-SE-19). What it leaves open is
 * closed by the re-check (see the head of this file).
 */
export async function publishCollabEvent(event: CollabEvent): Promise<boolean> {
  try {
    await valkey().publish(COLLAB_EVENTS_CHANNEL, messageOf(event));
    return true;
  } catch (error) {
    console.error(`collab events: ${event.kind} not published for ${subjectOf(event)} (${faultOf(error)})`);
    return false;
  }
}

// A subscription that was refused is asked for again after this long, then
// after twice as long each time, and never less often than the last of these.
const SUBSCRIBE_RETRY_MS = 1000;
const SUBSCRIBE_RETRY_MAX_MS = 30_000;

/** How long after the `failures`-th refusal in a row the subscription is asked for again: 1 s, 2 s, 4 s … 30 s. */
export function subscribeRetryDelay(failures: number): number {
  return Math.min(SUBSCRIBE_RETRY_MS * 2 ** (failures - 1), SUBSCRIBE_RETRY_MAX_MS);
}

/**
 * What a line says of a subscription that failed: the class of the fault, and
 * for a reply of Valkey the code word it begins with, such as `NOPERM` (the
 * ACL lacks the channel) or `NOAUTH`. The word is Valkey's own, capitals and
 * nothing else, and the rest of the reply, which names a user, is left out
 * (NFR-SE-19).
 */
function subscribeFault(error: unknown): string {
  const word =
    error instanceof Error && error.name === 'ReplyError' ? /^[A-Z]{2,16}(?= |$)/.exec(error.message) : null;
  return word ? `${faultOf(error)} ${word[0]}` : faultOf(error);
}

export interface CollabEventSubscription {
  /** Resolves when the channel is first subscribed to. It never rejects. */
  subscribed: Promise<void>;
  /** Whether the channel is subscribed to now: false until the first time, and from the loss of the connection until it is subscribed again. */
  isSubscribed: () => boolean;
  /** The connection, for the process that holds it to end, and for the tests. */
  client: Redis;
}

/**
 * Subscribes this process to the channel, on a connection of its own: a
 * Valkey connection that subscribes can send nothing else, so it cannot be
 * the one of src/lib/valkey.ts. The timeouts and the line of a fault are that
 * module's.
 *
 * The subscription is made each time the connection becomes ready, the first
 * time and after every loss of the connection (the client reconnects by
 * itself, for ever), and not by the client's own bookkeeping, which
 * resubscribes only what was once subscribed and so never recovers a first
 * attempt that failed. A subscription that fails on a ready connection drops
 * the connection, so that the next one tries again: but only after a wait of
 * this module's own (`subscribeRetryDelay`), because the client begins its
 * own waits afresh each time a connection becomes ready, and a Valkey that
 * accepts the connection and refuses the subscription, as one whose ACL lacks
 * the channel does, would otherwise be asked seven times a second for ever.
 * One line is printed for each distinct state and not for each attempt: the
 * fault when it first appears or changes, and the recovery.
 *
 * `handle` is called for each event that `readEvent` passes. What it throws,
 * or rejects with, is reported by its class and goes no further.
 */
export function subscribeCollabEvents(
  handle: (event: CollabEvent) => void | Promise<void>,
): CollabEventSubscription {
  const client = new Redis(settings().valkeyUrl, {
    maxRetriesPerRequest: 2,
    connectTimeout: 5000,
    commandTimeout: 5000,
    autoResubscribe: false,
  });
  client.on('error', (error) => console.error(`valkey: connection fault (${faultOf(error)})`));

  let first!: () => void;
  const subscribed = new Promise<void>((resolve) => (first = resolve));
  // How many subscriptions were refused in a row, the fault the last line
  // named, and how many were asked for in all.
  let failures = 0;
  let said: string | undefined;
  let attempts = 0;
  // Whether this connection holds the subscription: a subscription lives and
  // ends with its connection, however that ends.
  let live = false;
  client.on('close', () => (live = false));
  client.on('ready', () => {
    const attempt = ++attempts;
    client.subscribe(COLLAB_EVENTS_CHANNEL).then(
      () => {
        if (said !== undefined) console.error('collab events: subscribed again');
        failures = 0;
        said = undefined;
        // Not where the connection was ended meanwhile, by `disconnect` or `quit`.
        live = client.status === 'ready';
        first();
      },
      (error: unknown) => {
        const state = subscribeFault(error);
        if (state !== said) console.error(`collab events: not subscribed (${state})`);
        said = state;
        // unref: the wait never keeps a stopping process alive.
        setTimeout(() => {
          // Not where the connection was lost and made again meanwhile: that
          // one has asked for itself. And not after `quit` or `disconnect`: a
          // connection that was ended stays ended.
          if (attempt === attempts && client.status === 'ready') client.disconnect(true);
        }, subscribeRetryDelay(++failures)).unref();
      },
    );
  });
  client.on('message', (_channel, message) => {
    const event = readEvent(message);
    if (!event) return;
    // `handle` may throw or reject: both end here.
    new Promise<void>((resolve) => resolve(handle(event))).catch((error: unknown) => {
      console.error(`collab events: ${event.kind} not handled for ${subjectOf(event)} (${faultOf(error)})`);
    });
  });
  return { subscribed, isSubscribed: () => live, client };
}
