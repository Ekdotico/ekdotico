// The schema number on the collaboration handshake (question v4w1-stale-tab-signal,
// the owner's answer of 4 December 2026): the address may carry `?schema=` and one to
// four digits, which the server logs and refuses no one for; any other query is a 404
// as before. The real server answers real upgrade requests here; only the session,
// the limit and the origin are stubbed, each to let the handshake through, so that
// what is tested is the path. tests/integration/collab.test.ts runs every check.
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCollabServer, handshakeSchema } from '../../src/collab/server.ts';
import { COLLAB_PATH, SCHEMA } from '../../src/lib/collab/protocol.ts';

const ORIGIN = 'https://app.example.test';
vi.mock('../../src/lib/auth/session.ts', async (original) => ({
  ...(await original<typeof import('../../src/lib/auth/session.ts')>()),
  validateSessionRow: async () => ({ session: { userId: 'user', sessionId: 'session' }, stopped: null }),
}));
vi.mock('../../src/lib/rate-limit.ts', async (original) => ({
  ...(await original<typeof import('../../src/lib/rate-limit.ts')>()),
  takeLimit: async () => ({ ok: true }),
}));
vi.mock('../../src/lib/origin.ts', () => ({ isOwnOrigin: (origin: unknown) => origin === ORIGIN }));

const collab = createCollabServer({
  collabStoreDelayMs: 2000,
  collabStoreMaxMs: 10000,
  limits: { COLLAB_MESSAGES_PER_USER: { max: 600, windowSeconds: 60 } },
}).httpServer;
let port = 0;
beforeAll(async () => {
  await new Promise<void>((resolve) => collab.listen(0, '127.0.0.1', resolve));
  port = (collab.address() as AddressInfo).port;
});
afterAll(() => collab.close());

const log = vi.spyOn(console, 'log').mockImplementation(() => {});
beforeEach(() => log.mockClear());
const accepted = () => log.mock.calls.filter(([line]) => String(line).startsWith('collab: handshake'));
const closed = () => log.mock.calls.filter(([line]) => String(line).startsWith('collab: connection'));
/** Long enough for a close the server saw to be logged; a refusal must log nothing in it. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

/**
 * One upgrade request, as a browser sends it; the status of the answer (101 where accepted).
 * An accepted socket is closed at once, unless `keep` is given the socket to close later.
 */
function handshake(path: string, origin = ORIGIN, keep?: (socket: Duplex) => void) {
  return new Promise<number>((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path,
      agent: false,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        Origin: origin,
      },
    });
    request.on('response', (response) => {
      response.resume();
      resolve(response.statusCode!);
    });
    request.on('upgrade', (_response, socket) => {
      if (keep) keep(socket);
      else socket.destroy();
      resolve(101);
    });
    request.on('error', reject);
    request.end();
  });
}

describe('the schema number on the handshake', () => {
  it.each([
    ['no parameter: a tab of the release before', '/collab', null],
    ['this release', '/collab?schema=1', 1],
    ['a lower number', '/collab?schema=0', 0],
    ['a higher number', '/collab?schema=9999', 9999],
    ['leading zeros, read as the number', '/collab?schema=0002', 2],
  ])(
    'admits %s (%s), and logs the number it read as it opens and once as it closes',
    async (_, path, schema) => {
      expect(await handshake(path)).toBe(101);
      expect(accepted()).toEqual([[`collab: handshake accepted, schema ${schema}`]]);
      await vi.waitFor(() => expect(closed()).toHaveLength(1), { timeout: 5000 });
      await settled();
      expect(closed()).toEqual([[`collab: connection closed, schema ${schema}`]]);
    },
  );

  it('logs the close only when the socket closes', async () => {
    let socket: Duplex | undefined;
    expect(await handshake('/collab?schema=1', ORIGIN, (kept) => (socket = kept))).toBe(101);
    await settled();
    expect(accepted()).toHaveLength(1);
    expect(closed()).toEqual([]);
    socket!.destroy();
    await vi.waitFor(() => expect(closed()).toEqual([['collab: connection closed, schema 1']]), {
      timeout: 5000,
    });
  });

  it.each([
    ['letters', '/collab?schema=abc'],
    ['an empty value', '/collab?schema='],
    ['five digits', '/collab?schema=12345'],
    ['a second parameter', '/collab?schema=1&x=1'],
    ['another parameter', '/collab?other=1'],
    ['the parameter twice', '/collab?schema=1&schema=1'],
    ['a sign', '/collab?schema=-1'],
    ['another case', '/collab?SCHEMA=1'],
    ['an escaped digit', '/collab?schema=%31'],
    ['a trailing slash', '/collab/?schema=1'],
    ['a trailing slash alone', '/collab/'],
    ['a bare question mark', '/collab?'],
    ['a doubled slash', '//collab?schema=1'],
    ['the absolute form', 'http://app.example.test/collab?schema=1'],
  ])('refuses %s with a 404, and logs nothing', async (_, path) => {
    expect(await handshake(path)).toBe(404);
    await settled();
    expect(accepted()).toEqual([]);
    expect(closed()).toEqual([]);
  });

  it('still refuses another origin after the path, with the number or without', async () => {
    expect(await handshake('/collab?schema=1', 'https://evil.example')).toBe(403);
    expect(await handshake('/collab', 'https://evil.example')).toBe(403);
    await settled();
    expect(accepted()).toEqual([]);
    expect(closed()).toEqual([]);
  });

  it('reads the number the client sends as the number, and never as its text', () => {
    expect(handshakeSchema(`${COLLAB_PATH}?schema=${SCHEMA}`)).toBe(SCHEMA);
    expect(handshakeSchema('/collab?schema=0040')).toBe(40);
    expect(handshakeSchema('/collab')).toBeNull();
    expect(handshakeSchema(undefined)).toBeUndefined();
    // A final newline, which `$` matches before only with the `m` flag.
    expect(handshakeSchema('/collab?schema=1\n')).toBeUndefined();
  });
});
