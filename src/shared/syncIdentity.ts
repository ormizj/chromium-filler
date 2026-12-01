/**
 * Whose data is this? The check that stands before every sync merge.
 *
 * Connecting the wrong Google account is a single misclick in Google's chooser,
 * and a merge would then fold a stranger's job list, profile and lessons into this
 * one. That used to be guarded by a "Combine?" prompt on the first sync — a toast
 * that, once missed, left sync stuck waiting with nothing saying why. The guard
 * now reads the data itself: the email in Your details on each side. One person's
 * two browsers carry the same one; a stranger's file carries theirs.
 *
 * Fail open on absence, closed on difference: a side with no email (a fresh
 * browser, a fresh Drive file) has nothing to contradict, so it merges; two
 * different emails stop the merge until the user says "Combine anyway".
 */

import type { Snapshot } from './syncState';

const EMAIL_UNIT = 'profile.values.email';

/** The profile email a snapshot carries, normalized for comparing — or none. */
export function profileEmail(s: Snapshot): string | undefined {
  const value = s.state[EMAIL_UNIT]?.value;
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  return email || undefined;
}

export interface EmailMismatch {
  local: string;
  remote: string;
}

/** Both sides name a profile email, and not the same one. */
export function emailMismatch(local: Snapshot, remote: Snapshot): EmailMismatch | undefined {
  const here = profileEmail(local);
  const there = profileEmail(remote);
  return here && there && here !== there ? { local: here, remote: there } : undefined;
}
