import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type OfferInput, toMinor } from '@sarraf/shared';
import { type Api, GrammyError } from 'grammy';

import { openDb } from '../../db/index.ts';
import { flushChannelSync, startChannelSync } from '../offers/channel.ts';
import { createOffer, getOffer } from '../offers/service.ts';
import { flushMembershipChecks, memberOf, startMembershipChecks } from './service.ts';

const input: OfferInput = {
  giveCurrency: 'USDT',
  giveAmount: toMinor(200),
  giveMethods: ['TRC20'],
  getCurrency: 'RUB',
  getMethods: ['SBP'],
  rate: 96.5,
  negotiable: false,
  expiresInHours: 24,
  note: null,
};

const notFound = new GrammyError(
  "Call to 'getChatMember' failed!",
  { ok: false, error_code: 400, description: 'Bad Request: user not found' },
  'getChatMember',
  {},
);

/** Group -100 is "Innopolis Arabs"; `statuses` is who is in it. Posts are recorded, ids from 100. */
function wire(statuses: Map<number, string>) {
  const db = openDb(':memory:');
  const posts: { method: string; text: string }[] = [];
  const api = {
    getChat: () => Promise.resolve({ id: -100, type: 'supergroup', title: 'Innopolis Arabs' }),
    getChatMember: (_chat: string, userId: number) => {
      const status = statuses.get(userId);
      return status ? Promise.resolve({ status }) : Promise.reject(notFound);
    },
    sendMessage: (_chat: string, text: string) => {
      posts.push({ method: 'send', text });
      return Promise.resolve({ message_id: 100 + posts.length });
    },
    editMessageText: (_chat: string, messageId: number, text: string) => {
      posts.push({ method: 'edit', text });
      return Promise.resolve({ message_id: messageId });
    },
  } as unknown as Api;
  startChannelSync({ api, db, chat: '@innoexchange', botUsername: 'innoexchange_bot' });
  startMembershipChecks({ api, db, chats: ['-100'] });
  return { db, posts };
}

async function settle() {
  await flushMembershipChecks();
  await flushChannelSync();
}

test('a member gets the badge on their post; an outsider and a leaver do not', async () => {
  const statuses = new Map([[1, 'member']]);
  const { db, posts } = wire(statuses);

  const offer = createOffer(db, { id: 1, first_name: 'Alex' }, input);
  await settle();
  assert.equal(getOffer(db, offer.id).poster.memberOf, 'Innopolis Arabs');
  // Posted before the answer came back, then edited to carry it.
  assert.deepEqual(
    posts.map((p) => p.method),
    ['send', 'edit'],
  );
  assert.ok(posts.at(-1)!.text.includes('\n✅ Member of Innopolis Arabs\n#'));

  createOffer(db, { id: 2, first_name: 'Nour' }, input);
  await settle();
  assert.equal(memberOf(db, 2), null);

  statuses.set(1, 'left');
  createOffer(db, { id: 1, first_name: 'Alex' }, input);
  await settle();
  assert.equal(memberOf(db, 1), null);
  // The new post still went out with the old answer; then both of Alex's posts lost the line.
  assert.deepEqual(
    posts.slice(-3).map((p) => [p.method, p.text.includes('Member of')]),
    [
      ['send', true],
      ['edit', false],
      ['edit', false],
    ],
  );
});
