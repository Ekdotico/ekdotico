// UI audit F04, F21, F15: the words the owner approved on 17 November 2026 (ui-t1-sharing, ui-t2-nav),
// written out here and not taken from the code under test.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

let current = '/';
vi.mock('next/navigation', () => ({
  usePathname: () => current,
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

const { SharingHead } = await import('../../src/app/(app)/documents/[id]/sharing/sharing-head.tsx');
const { ShellHeader } = await import('../../src/app/(app)/shell-header.tsx');

const text = (markup: string) => markup.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, '|');

describe('the top of the Sharing page', () => {
  const markup = renderToStaticMarkup(
    createElement(SharingHead, { documentId: 'abc', title: 'Field notes <b>' }),
  );

  it('says which document it is for, with the title as text', () => {
    expect(text(markup)).toContain('|Document: |Field notes &lt;b&gt;|');
    expect(markup).not.toContain('<b>');
  });

  it('leads back to the document', () => {
    expect(markup).toContain('<a href="/documents/abc">Back to document</a>');
  });
});

describe('the header', () => {
  const shown = (path: string) => {
    current = path;
    return renderToStaticMarkup(createElement(ShellHeader, { feedback: false, name: 'Eleni Markou' }));
  };
  // The links of the one navigation, each with its attributes and its words.
  const links = (path: string) => {
    const nav = /<nav aria-label="Main"[^>]*>(.*?)<\/nav>/s.exec(shown(path))?.[1] ?? '';
    return [...nav.matchAll(/<a ([^>]*)>(.*?)<\/a>/gs)].map((each) => ({
      attributes: each[1] ?? '',
      words: (each[2] ?? '').replace(/<[^>]*>/g, ''),
    }));
  };

  it('holds its links in one landmark named "Main", with a link "Documents" to the list', () => {
    expect(shown('/').match(/<nav /g)).toHaveLength(1);
    expect(links('/').map((link) => link.words)).toEqual(['Documents', 'Notifications']);
    expect(links('/')[0]?.attributes).toContain('href="/"');
  });

  it('marks the link of the current page, and no other', () => {
    const marked = (path: string) =>
      links(path)
        .filter((link) => link.attributes.includes('aria-current="page"'))
        .map((link) => link.words);
    expect(marked('/')).toEqual(['Documents']);
    expect(marked('/notifications')).toEqual(['Notifications']);
    expect(marked('/documents/abc/sharing')).toEqual([]);
  });
});
