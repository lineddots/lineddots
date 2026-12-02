// Friends, party invites and the public "who's online" bridge. Accounts only —
// a guest has no durable identity to befriend. Presence (which lobby someone is
// sitting in) lives in the game server's socket table, so `server/index.ts`
// hands us a read-only lookup after the WS is attached; this router never keeps
// a second copy that could drift.

import { Router, type Request, type Response } from 'express';
import {
  createPartyInvite,
  dismissPartyInvite,
  findAccountByName,
  listFriends,
  listPartyInvites,
  logEvent,
  removeFriend,
  requestFriend,
  respondFriend,
} from './db';
import { accountId } from './auth';
import { clientIp, RateLimiter } from './security';

// What a friend is doing right now, from the live socket view. `roomId` is only
// exposed to the caller's accepted friends (never in the public presence list),
// because a private room code is effectively an invite.
export type SocialPresence = {
  inMatch: boolean;
  roomId: string | null;
  mapId: string | null;
  joinable: boolean;
};
export type PresenceSource = (accountId: string) => SocialPresence | null;

let presenceOf: PresenceSource = () => null;
export function setFriendPresenceSource(fn: PresenceSource): void {
  presenceOf = fn;
}

export const friendsRouter = Router();

const writes = new RateLimiter(40, 60_000);

function requireAccount(req: Request, res: Response): string {
  const id = accountId(req);
  if (!id) {
    res.status(401).json({ error: 'login_required' });
    return '';
  }
  return id;
}
function guardWrite(req: Request, res: Response): boolean {
  if (!writes.allow(clientIp(req), Date.now())) {
    res.status(429).json({ error: 'rate_limited' });
    return false;
  }
  return true;
}
const strField = (body: Record<string, unknown>, key: string, max = 64): string =>
  typeof body[key] === 'string' ? (body[key] as string).trim().slice(0, max) : '';

// The caller's social state: accepted friends (with live presence), pending
// requests in both directions, and unexpired party invites.
friendsRouter.get('/friends', (req, res) => {
  const id = requireAccount(req, res);
  if (!id) return;
  const rows = listFriends(id);
  const withPresence = (otherId: string) => {
    const p = presenceOf(otherId);
    return p
      ? {
          online: true,
          inMatch: p.inMatch,
          roomId: p.roomId,
          mapId: p.mapId,
          joinable: p.joinable,
        }
      : { online: false, inMatch: false, roomId: null, mapId: null, joinable: false };
  };
  res.json({
    friends: rows
      .filter((r) => r.direction === 'friend')
      .map((r) => ({ id: r.otherId, name: r.otherName, ...withPresence(r.otherId) })),
    incoming: rows
      .filter((r) => r.direction === 'incoming')
      .map((r) => ({ id: r.otherId, name: r.otherName })),
    outgoing: rows
      .filter((r) => r.direction === 'outgoing')
      .map((r) => ({ id: r.otherId, name: r.otherName })),
    invites: listPartyInvites(id).map((i) => ({
      id: i.id,
      from: i.fromName,
      roomId: i.roomId,
      mapId: i.mapId,
    })),
  });
});

friendsRouter.post('/friends/request', (req, res) => {
  const id = requireAccount(req, res);
  if (!id || !guardWrite(req, res)) return;
  const name = strField((req.body ?? {}) as Record<string, unknown>, 'name', 20);
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(name)) {
    res.status(400).json({ error: 'bad_username' });
    return;
  }
  const other = findAccountByName(name.toLowerCase());
  if (!other) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  if (other.id === id) {
    res.status(400).json({ error: 'self' });
    return;
  }
  const state = requestFriend(id, other.id);
  if (state === 'created') {
    logEvent({
      event: 'friend.request',
      actorId: id,
      targetId: other.id,
      detail: { to: other.username },
      ip: clientIp(req),
    });
  }
  res.json({ state, name: other.username });
});

friendsRouter.post('/friends/respond', (req, res) => {
  const id = requireAccount(req, res);
  if (!id || !guardWrite(req, res)) return;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const otherId = strField(body, 'id', 64);
  const accept = body.accept === true;
  const ok = !!otherId && respondFriend(id, otherId, accept);
  if (!ok) {
    res.status(404).json({ error: 'no_request' });
    return;
  }
  logEvent({
    event: accept ? 'friend.accept' : 'friend.decline',
    actorId: id,
    targetId: otherId,
    ip: clientIp(req),
  });
  res.json({ ok: true });
});

friendsRouter.post('/friends/remove', (req, res) => {
  const id = requireAccount(req, res);
  if (!id || !guardWrite(req, res)) return;
  const otherId = strField((req.body ?? {}) as Record<string, unknown>, 'id', 64);
  if (!otherId || !removeFriend(id, otherId)) {
    res.status(404).json({ error: 'not_friend' });
    return;
  }
  res.json({ ok: true });
});

// Invite a friend into the room you're in (a private lobby IS the party). The
// invite is a short-lived row the friend's menu polls; accepting just joins the
// room through the normal WS `join`, so capacity/duplicate rules still apply.
friendsRouter.post('/friends/invite', (req, res) => {
  const id = requireAccount(req, res);
  if (!id || !guardWrite(req, res)) return;
  const otherId = strField((req.body ?? {}) as Record<string, unknown>, 'id', 64);
  const me = presenceOf(id);
  if (!me?.roomId) {
    res.status(400).json({ error: 'not_in_room' });
    return;
  }
  const isFriend = listFriends(id).some((f) => f.direction === 'friend' && f.otherId === otherId);
  if (!otherId || !isFriend) {
    res.status(404).json({ error: 'not_friend' });
    return;
  }
  createPartyInvite(id, otherId, me.roomId, me.mapId ?? '');
  logEvent({
    event: 'party.invite',
    actorId: id,
    targetId: otherId,
    detail: { room: me.roomId },
    ip: clientIp(req),
  });
  res.json({ ok: true, roomId: me.roomId });
});

friendsRouter.post('/friends/invite/dismiss', (req, res) => {
  const id = requireAccount(req, res);
  if (!id || !guardWrite(req, res)) return;
  const n = Number(((req.body ?? {}) as Record<string, unknown>).id);
  if (!Number.isInteger(n) || n <= 0 || !dismissPartyInvite(n, id)) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  res.json({ ok: true });
});
