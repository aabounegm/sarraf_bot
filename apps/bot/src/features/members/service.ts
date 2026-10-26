import { and, eq, isNotNull } from 'drizzle-orm';
import type { Api } from 'grammy';
import type { ChatMember } from 'grammy/types';

import { type Db, type DbOrTx, schema } from '../../db/index.ts';
import { complains, createQueue, withRetry } from '../../lib/telegram-queue.ts';
import { queueChannelSync } from '../offers/channel.ts';

const { users, offers } = schema;

interface MembersDeps {
  api: Api;
  db: Db;
  /** `MEMBER_CHATS`: the groups whose members get the badge. The bot must be in each one. */
  chats: string[];
}

let deps: MembersDeps | null = null;
const queue = createQueue('membership check');
const titles = new Map<string, Promise<string>>();

/** Wired at boot; with no `MEMBER_CHATS` (or in tests that don't wire it) checking is a no-op. */
export function startMembershipChecks(d: MembersDeps) {
  if (d.chats.length === 0) return;
  deps = d;
  // A bot that is not in the group fails here, at boot, rather than on the first poster.
  for (const chat of d.chats) titleOf(chat).catch((err) => console.error(`${chat}:`, err));
}

export const flushMembershipChecks = () => queue.idle();

export const memberOf = (db: DbOrTx, userId: number): string | null =>
  db.select({ memberOf: users.memberOf }).from(users).where(eq(users.id, userId)).get()?.memberOf ??
  null;

/**
 * Asks Telegram after the caller's transaction, like the channel post: called from `ensureUser`,
 * i.e. whenever someone posts, takes or saves an alert — the moments their name goes in front of
 * someone. A change re-renders their live channel posts.
 */
export function queueMembershipCheck(userId: number) {
  if (!deps) return;
  queue.push(() => check(userId));
}

async function check(userId: number) {
  const { db, chats } = deps!;
  let group: string | null = null;
  for (const chat of chats) {
    if (!(await isMember(chat, userId))) continue;
    group = await titleOf(chat);
    break;
  }
  if (group === memberOf(db, userId)) return;
  db.update(users).set({ memberOf: group }).where(eq(users.id, userId)).run();
  db.select({ id: offers.id })
    .from(offers)
    .where(and(eq(offers.posterId, userId), isNotNull(offers.channelMessageId)))
    .all()
    .forEach((o) => queueChannelSync(o.id));
}

const IN: ChatMember['status'][] = ['creator', 'administrator', 'member'];

async function isMember(chat: string, userId: number) {
  try {
    const m = await withRetry(() => deps!.api.getChatMember(chat, userId));
    return IN.includes(m.status) || (m.status === 'restricted' && m.is_member);
  } catch (err) {
    // Someone who was never in the group; anything else (bot removed, network) is logged upstream.
    if (complains(err, 'user not found', 'PARTICIPANT_ID_INVALID')) return false;
    throw err;
  }
}

function titleOf(chat: string): Promise<string> {
  if (!titles.has(chat)) {
    const title = withRetry(() => deps!.api.getChat(chat)).then((c) => c.title ?? chat);
    title.catch(() => titles.delete(chat)); // retried on the next check
    titles.set(chat, title);
  }
  return titles.get(chat)!;
}
