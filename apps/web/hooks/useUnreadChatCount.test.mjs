import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countUnreadConversations,
  resolveUnreadChatUserId,
} from './unread-chat-utils.ts';

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

test('returns null when token and currentUserId are both missing', () => {
  assert.equal(resolveUnreadChatUserId(null, null), null);
  assert.equal(resolveUnreadChatUserId(undefined, undefined), null);
  assert.equal(resolveUnreadChatUserId('', ''), null);
});

test('resolves userId from BFF business session without localStorage access token', () => {
  const userId = '90000000-0000-4000-8000-000000000011';
  assert.equal(resolveUnreadChatUserId(null, userId), userId);
  assert.equal(resolveUnreadChatUserId('', userId), userId);
});

test('resolves userId from valid customer JWT sub claim', () => {
  const token = makeJwt({ sub: 'student-user-123', role: 'STUDENT' });
  assert.equal(resolveUnreadChatUserId(token, null), 'student-user-123');
});

test('returns null for malformed or invalid JWTs without throwing', () => {
  assert.equal(resolveUnreadChatUserId('not-a-jwt', 'fallback-id'), null);
  assert.equal(resolveUnreadChatUserId('a.!!!invalid-base64!!!.c', 'fallback-id'), null);
  assert.equal(resolveUnreadChatUserId(makeJwt({ role: 'STUDENT' }), 'fallback-id'), null);
});

test('counts unread conversations safely and handles non-array payloads', () => {
  assert.equal(countUnreadConversations({ items: [] }, 'u-1'), 0);
  assert.equal(countUnreadConversations(null, 'u-1'), 0);

  const conversations = [
    {
      participants: [{ userId: 'u-1', lastReadAt: '2026-12-09T09:00:00Z' }],
      messages: [
        { senderId: 'u-2', createdAt: '2026-12-09T10:00:00Z' },
      ],
    },
    {
      participants: [{ userId: 'u-1', lastReadAt: '2026-12-09T11:00:00Z' }],
      messages: [
        { senderId: 'u-2', createdAt: '2026-12-09T10:00:00Z' },
      ],
    },
  ];
  assert.equal(countUnreadConversations(conversations, 'u-1'), 1);
});
