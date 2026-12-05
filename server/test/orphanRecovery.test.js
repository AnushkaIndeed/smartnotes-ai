const test = require('node:test');
const assert = require('node:assert/strict');
const { requeueOrphans } = require('../lib/orphanRecovery');

function setup({ files, jobs = {}, matched = true }) {
  const updates = [];
  const enqueued = [];
  const logs = [];
  const File = {
    find: () => ({ select: async () => files }),
    updateOne: async (filter, update) => {
      updates.push({ filter, update });
      return { matchedCount: matched ? 1 : 0 };
    },
  };
  const queue = {
    getJob: async (id) => jobs[id] ?? null,
  };
  const logger = { log: (message) => logs.push(message) };
  return {
    deps: { File, getQueue: () => queue, requeueIngest: async (id) => enqueued.push(String(id)), logger },
    updates, enqueued, logs,
  };
}

test('requeues queued or processing files with no live job', async () => {
  const state = setup({ files: [{ _id: 'missing-job' }] });
  await requeueOrphans(state.deps);
  assert.deepEqual(state.enqueued, ['missing-job']);
  assert.equal(state.updates[0].update.$set.status, 'queued');
  assert.match(state.logs[0], /re-queued orphaned document missing-job/);
});

test('requeues files whose old job is failed or completed', async () => {
  const state = setup({
    files: [{ _id: 'failed-job' }, { _id: 'completed-job' }],
    jobs: {
      'failed-job': { getState: async () => 'failed' },
      'completed-job': { getState: async () => 'completed' },
    },
  });
  await requeueOrphans(state.deps);
  assert.deepEqual(state.enqueued, ['failed-job', 'completed-job']);
});

test('does not touch a file with a live job', async () => {
  const state = setup({
    files: [{ _id: 'active-job' }],
    jobs: { 'active-job': { getState: async () => 'active' } },
  });
  await requeueOrphans(state.deps);
  assert.deepEqual(state.enqueued, []);
  assert.deepEqual(state.updates, []);
});

test('does not enqueue a file that changed state during the scan', async () => {
  const state = setup({ files: [{ _id: 'deleted-file' }], matched: false });
  await requeueOrphans(state.deps);
  assert.deepEqual(state.enqueued, []);
});
