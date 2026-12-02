// Client for the friends/party endpoints. Kept out of Friends.tsx so the
// component module only exports components (React fast-refresh rule).

import { apiFetch } from '../backend';

export type FriendRow = {
  id: string;
  name: string;
  online: boolean;
  inMatch: boolean;
  roomId: string | null;
  mapId: string | null;
  joinable: boolean;
};
export type FriendRequest = { id: string; name: string };
export type PartyInvite = { id: number; from: string; roomId: string; mapId: string };
export type FriendsData = {
  friends: FriendRow[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  invites: PartyInvite[];
};

export const ERROR_TEXT: Record<string, string> = {
  not_found: 'No player with that name.',
  self: 'That’s you.',
  bad_username: 'Use 3–20 letters, numbers or underscores.',
  rate_limited: 'Too many requests — wait a minute.',
  network: 'Network error. Try again.',
  not_in_room: 'You’re not in a lobby right now.',
  not_friend: 'Not on your friends list.',
};

export const errText = (code: string): string =>
  ERROR_TEXT[code] ?? 'Something went wrong. Try again.';

// All friend endpoints are login-gated; a 401 just means "no panel data".
export async function fetchFriends(): Promise<FriendsData | null> {
  try {
    const r = await apiFetch('/api/friends', { credentials: 'same-origin' });
    if (!r.ok) return null;
    const d = (await r.json()) as Partial<FriendsData>;
    return {
      friends: Array.isArray(d.friends) ? d.friends : [],
      incoming: Array.isArray(d.incoming) ? d.incoming : [],
      outgoing: Array.isArray(d.outgoing) ? d.outgoing : [],
      invites: Array.isArray(d.invites) ? d.invites : [],
    };
  } catch {
    return null;
  }
}

export async function postFriend(path: string, body: object): Promise<string | null> {
  try {
    const r = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    if (r.ok) return null;
    const d = (await r.json().catch(() => ({}))) as { error?: string };
    return d.error ?? `http_${r.status}`;
  } catch {
    return 'network';
  }
}

export async function dismissPartyInvite(id: number): Promise<void> {
  await postFriend('/api/friends/invite/dismiss', { id });
}
