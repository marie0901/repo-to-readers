// The single guarded write path: nothing reaches the server unless it targets the inbox space.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInbox, InboxGuardError } from '../src/inbox.js';

const SRC = 'github.com/acme/shop';
const T = `${SRC} :: a.md`;

function setup() {
  const calls = [];
  const pages = { 1: { id: '1', title: T, space: { key: 'INBOX' } }, 2: { id: '2', title: T, space: { key: 'PRODUCT' } } };
  const call = async (tool, args) => {
    calls.push(tool);
    if (tool === 'confluence_create_page') return { page: { id: '9', title: args.title, space: { key: args.space_key } } };
    if (tool === 'confluence_update_page') return { page: pages[args.page_id] };
    return [];
  };
  return { calls, pages, inbox: createInbox({ call, inbox: 'INBOX', source: SRC }) };
}

test('create only with the inbox space key', async () => {
  const { calls, inbox } = setup();
  await assert.rejects(inbox.write('confluence_create_page', { space_key: 'PRODUCT', title: T, content: 'x' }), InboxGuardError);
  await assert.rejects(inbox.write('confluence_create_page', { space_key: 'inbox', title: T, content: 'x' }), InboxGuardError);
  await assert.rejects(inbox.write('confluence_create_page', { title: T, content: 'x' }), InboxGuardError);
  assert.deepEqual(calls, []);
  await inbox.write('confluence_create_page', { space_key: 'INBOX', title: T, content: 'x', content_format: 'markdown' });
  assert.deepEqual(calls, ['confluence_create_page']);
});

test('update and label only pages seen inside the inbox space', async () => {
  const { calls, pages, inbox } = setup();
  await assert.rejects(inbox.write('confluence_update_page', { page_id: '1', title: T, content: 'x' }), /not seen in the inbox/);
  assert.equal(inbox.remember(pages[2]), false); // a page in another space is never remembered
  await assert.rejects(inbox.write('confluence_update_page', { page_id: '2', title: T, content: 'x' }), /not seen in the inbox/);
  await assert.rejects(inbox.write('confluence_add_label', { page_id: '2', name: 'l' }), /not seen in the inbox/);
  assert.deepEqual(calls, []);
  assert.equal(inbox.remember(pages[1]), true);
  await inbox.write('confluence_update_page', { page_id: '1', title: T, content: 'x' });
  await inbox.write('confluence_add_label', { page_id: '1', name: 'l' });
  assert.deepEqual(calls, ['confluence_update_page', 'confluence_add_label']);
});

test('no delete, no other tools, no extra arguments such as parent_id, no foreign titles', async () => {
  const { calls, pages, inbox } = setup();
  inbox.remember(pages[1]);
  await assert.rejects(inbox.write('confluence_delete_page', { page_id: '1' }), /not allowed/);
  await assert.rejects(inbox.write('confluence_upload_attachment', { content_id: '1' }), /not allowed/);
  await assert.rejects(inbox.write('jira_create_issue', {}), /not allowed/);
  await assert.rejects(inbox.write('confluence_update_page', { page_id: '1', title: T, parent_id: '77' }), /argument not allowed: parent_id/);
  await assert.rejects(inbox.write('confluence_create_page', { space_key: 'INBOX', title: T, parent_id: '77' }), /argument not allowed/);
  await assert.rejects(inbox.write('confluence_create_page', { space_key: 'INBOX', title: 'Some other page' }), /refusing title/);
  await assert.rejects(inbox.read('confluence_create_page', { space_key: 'INBOX', title: T }), /not a read tool/);
  assert.deepEqual(calls, []);
});

test('a server answer that places the page outside the inbox is reported as an error', async () => {
  const inbox = createInbox({ call: async () => ({ page: { id: '3', title: T, space: { key: 'ELSEWHERE' } } }), inbox: 'INBOX', source: SRC });
  await assert.rejects(inbox.write('confluence_create_page', { space_key: 'INBOX', title: T }), /outside the inbox space/);
});

test('no inbox key, no gateway', () => {
  assert.throws(() => createInbox({ call: async () => {}, inbox: null, source: SRC }), InboxGuardError);
});
