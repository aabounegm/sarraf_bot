# Feature: member badge

Anyone may post and take, but people from the community's own group(s) get a line under their name:
**✅ Member of Innopolis Arabs** (the group's title, as Telegram has it). It says where someone is
from, not that the bot vouches for them; the wording is deliberately "member of", never "verified".

**Status (2026-10-25):** done on both surfaces. Not yet exercised against a real group.

## Setup

`MEMBER_CHATS` in `apps/bot/.env`: comma-separated `@handle`s or `-100…` ids. Empty = no badge for
anybody. The bot has to be in each group (as an admin, to be safe: Telegram only guarantees
`getChatMember` about other users to admins). The title is read with `getChat` at boot, so a bot
that cannot see a group logs it straight away.

## How it is decided

- `ensureUser` (post, take, save an alert) queues `queueMembershipCheck(userId)` —
  `features/members/service.ts`. After the transaction it asks `getChatMember` of each chat in order;
  the first one the user is in (`creator`, `administrator`, `member`, or `restricted` with
  `is_member`) is stored as its title in `users.memberOf`, otherwise null. "User not found" counts as
  not a member; any other error leaves the stored value alone.
- A changed answer re-renders the user's live channel posts. A brand-new member's first post therefore
  goes out without the line and is edited a moment later to carry it.

## Where it shows

| Surface      | Where                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Channel post | its own line above the `#1042 · Alex, 14 deals` footer (`renderOffer`)                                                               |
| Bot chat     | the same render: `/board`, `/mine`, the `/new` preview, alert DMs; the poster's request DM shows the **taker's** badge (`claimCard`) |
| Mini app     | `OfferCard` (Browse, My offers), the offer detail header, and each request in `ClaimRow`                                             |
| API          | `poster.memberOf` on every offer, `claims[].taker.memberOf` on a detail                                                              |

Always on its own line, never beside the name: a first name can contain "✅ Member of …", but
Telegram does not allow a line break in one.
