// The way to a document's sharing settings, in the row under its title. In the browser's half of the application
// because the link takes its icon as a component, which a server page cannot hand to it.
'use client';

import { ButtonLink } from '@ekdotico/domico/components';
import { UsersIcon } from '@ekdotico/domico/icons';

export function SharingLink({ documentId }: { documentId: string }) {
  return (
    <ButtonLink variant="quiet" edge="start" icon={UsersIcon} href={`/documents/${documentId}/sharing`}>
      Sharing
    </ButtonLink>
  );
}
