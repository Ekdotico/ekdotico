import { describe, expect, it } from 'vitest';
import { assertOrigin, collabUrlOf } from '../../scripts/measure/commands.ts';
import { SCHEMA } from '../../src/lib/collab/protocol.ts';

describe('where the measuring command sends cookies', () => {
  it('opens the collaboration address of the origin with the schema number, so it is not read as an old tab', () => {
    expect(collabUrlOf('https://app.example.test')).toBe(`wss://app.example.test/collab?schema=${SCHEMA}`);
    expect(collabUrlOf('http://localhost:3000')).toBe(`ws://localhost:3000/collab?schema=${SCHEMA}`);
  });

  it('takes the collaboration address of the origin, and one on this machine', () => {
    expect(() => assertOrigin('https://app.example.test')).not.toThrow();
    expect(() =>
      assertOrigin('https://app.example.test', collabUrlOf('https://app.example.test')),
    ).not.toThrow();
    expect(() => assertOrigin('https://app.example.test', 'wss://app.example.test/collab')).not.toThrow();
    expect(() => assertOrigin('https://app.example.test', 'ws://127.0.0.1:40123/collab')).not.toThrow();
    expect(() => assertOrigin('http://localhost:3000', 'ws://localhost:1234/collab')).not.toThrow();
  });

  it('refuses a collaboration address on another host, and one that only looks local', () => {
    expect(() => assertOrigin('https://app.example.test', 'wss://other.example.test/collab')).toThrow(
      /host of --origin/,
    );
    expect(() => assertOrigin('https://app.example.test', 'wss://app.example.test:8443/collab')).toThrow(
      /host of --origin/,
    );
    expect(() => assertOrigin('https://app.example.test', 'ws://localhost.example.test/collab')).toThrow(
      /host of --origin/,
    );
  });
});
