'use strict';
// The async queue that does the filing work (consumer timeout 900 s, see manifest.yml).
//
// No queue concurrency key is used: on the demo site (2026-12-06) a job pushed with
// concurrency { key: 'page-<id>', limit: 1 } shortly after another job on the same key had
// finished was never delivered (waited > 6 minutes). Two runs for one page are prevented by the
// storage lock in filer.js instead; a job that finds the page locked is re-queued (index.onJob).
const { Queue } = require('@forge/events');

const queue = new Queue({ key: 'inbox-jobs' });

async function enqueue(pageId, extra = {}, delayInSeconds = 3) {
  return queue.push({ body: { pageId: String(pageId), ...extra }, delayInSeconds });
}

// A document handed over through the agent tool (stored under pend:<docId>, see store.js).
async function enqueueDoc(docId, extra = {}, delayInSeconds = 0) {
  return queue.push({ body: { docId: String(docId), ...extra }, delayInSeconds });
}

module.exports = { enqueue, enqueueDoc };
