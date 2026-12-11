'use client';

import { useState } from 'react';
import { Button, type ButtonVariant } from '@ekdotico/domico/components';
import { useReady } from '../../components/ready.ts';
import { send, type Fault } from '../../components/send.ts';

export const SIGN_OUT_TEXT = { action: 'Sign out', pending: 'Signing out…' };

/**
 * FR-AU-84: signing out ends the session at once, and the browser's cookies
 * are cleared. Then the sign-in page, by a full navigation, so that nothing
 * rendered for the account stays in the browser's memory of the pages. Returns
 * what refused it, or null where the page is leaving.
 */
export async function signOut(): Promise<Fault | null> {
  const refused = await send('/api/auth/sign-out');
  // A session that had ended already is signed out all the same.
  if (!refused || refused.code === 'unauthenticated') {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full navigation on purpose: the router would keep the pages it rendered for the account
    window.location.assign('/sign-in');
    return null;
  }
  return refused;
}

export function SignOutButton({
  variant,
  onFault,
}: {
  variant: ButtonVariant;
  /** A sign-out that did not complete is stated in text by whoever holds the button. */
  onFault: (fault: Fault | null) => void;
}) {
  const ready = useReady();
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant={variant}
      disabled={!ready}
      pending={pending}
      pendingLabel={SIGN_OUT_TEXT.pending}
      onClick={async () => {
        setPending(true);
        onFault(null);
        const refused = await signOut();
        if (!refused) return;
        onFault(refused);
        setPending(false);
      }}
    >
      {SIGN_OUT_TEXT.action}
    </Button>
  );
}
