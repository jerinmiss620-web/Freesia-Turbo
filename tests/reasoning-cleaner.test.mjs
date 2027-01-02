import test from 'node:test';
import assert from 'node:assert/strict';
import {
  previewReasoningClean,
  commitReasoningClean,
  buildReasoningBackupJson,
} from '../modules/reasoning-cleaner.js';

function makeChatFixture() {
  const makeExtra = (reasoning, sig = null) => ({
    api: 'custom',
    model: 'gemini-3.1-pro-preview',
    reasoning,
    reasoning_duration: 12.3,
    reasoning_signature: sig,
    token_count: 1500,
    time_to_first_token: 2.1,
    reasoning_type: 'parsed',
  });
  const m0 = {
    name: 'Char',
    is_user: false,
    is_system: true,
    swipe_id: 0,
    mes: '正文0',
    extra: makeExtra('思考0', 'sig0'),
    swipe_info: [
      { extra: makeExtra('分支0思考', 'sig0') },
      { extra: makeExtra('分支1思考', null) },
    ],
  };
  const m1 = {
    name: 'Char',
    is_user: false,
    is_system: false,
    swipe_id: 0,
    mes: '正文1（倒数第二楼）',
    extra: makeExtra('思考1', 'sig1'),
    swipe_info: [{ extra: makeExtra('分支0思考1', 'sig1') }],
  };
  const m2 = {
    name: 'Char',
    is_user: false,
    is_system: false,
    swipe_id: 0,
    mes: '正文2（最新楼）',
    extra: makeExtra('思考2', 'sig2'),
    swipe_info: [{ extra: makeExtra('分支0思考2', 'sig2') }],
  };
  let saved = 0;
  let updated = [];
  let shouldFail = false;
  const ctx = {
    chatId: 'r-chat',
    characterId: 0,
    groupId: null,
    chat: [m0, m1, m2],
    chatMetadata: {},
    async saveChat() {
      saved += 1;
      return !shouldFail;
    },
  };
  const host = {
    chat: ctx.chat,
    async updateMessageBlock(id) { updated.push(id); },
  };
  const doc = {
    querySelector: () => null,
    querySelectorAll: () => [{ getAttribute: () => '0' }],
  };
  return {
    ctx, host, doc, m0, m1, m2,
    get saved() { return saved; },
    get updated() { return updated; },
    setFail(v) { shouldFail = v; },
  };
}

test('skipTail protects last 2 floors by default and detects signatures', () => {
  const f = makeChatFixture();
  const p = previewReasoningClean(f.ctx, f.host, f.doc, { mode: 'all', skipTail: true, includeSwipes: true });
  assert.equal(p.rows.length, 1);
  assert.equal(p.rows[0].id, 0);
  assert.equal(p.skippedTail, 2);
  assert.equal(p.activeCleared, 1);
  assert.equal(p.swipeCleared, 2);
  assert.equal(p.signatureCount, 2);
  const backup = JSON.parse(buildReasoningBackupJson(p));
  assert.equal(backup.floors[0].activeReasoning.reasoning, '思考0');
  assert.equal(backup.floors[0].swipes.length, 2);
});

test('commit removes only reasoning fields, preserves model/api/tokens/body, and rolls back on failure', async () => {
  const f = makeChatFixture();
  f.setFail(true);
  const pFail = previewReasoningClean(f.ctx, f.host, f.doc, { mode: 'hidden', skipTail: true, includeSwipes: true });
  await assert.rejects(() => commitReasoningClean(pFail, {
    context: () => f.ctx, host: f.host, doc: f.doc, authorized: () => true,
  }));
  assert.equal(f.m0.extra.reasoning, '思考0');
  assert.equal(f.m0.swipe_info[1].extra.reasoning, '分支1思考');

  f.setFail(false);
  const pOk = previewReasoningClean(f.ctx, f.host, f.doc, { mode: 'hidden', skipTail: true, includeSwipes: true });
  const res = await commitReasoningClean(pOk, {
    context: () => f.ctx, host: f.host, doc: f.doc, authorized: () => true,
  });
  assert.equal(res.floors, 1);
  assert.equal(res.activeCleared, 1);
  assert.equal(res.swipeCleared, 2);
  assert.equal(f.m0.mes, '正文0');
  assert.equal(f.m0.extra.api, 'custom');
  assert.equal(f.m0.extra.model, 'gemini-3.1-pro-preview');
  assert.equal(f.m0.extra.token_count, 1500);
  assert.equal(f.m0.extra.time_to_first_token, 2.1);
  assert.equal('reasoning' in f.m0.extra, false);
  assert.equal('reasoning_duration' in f.m0.extra, false);
  assert.equal('reasoning_signature' in f.m0.extra, false);
  assert.equal('reasoning_type' in f.m0.extra, false);
  assert.equal('reasoning' in f.m0.swipe_info[0].extra, false);
  assert.equal('reasoning' in f.m0.swipe_info[1].extra, false);
  assert.equal(f.m0.swipe_info[1].extra.model, 'gemini-3.1-pro-preview');
  assert.deepEqual(f.updated, [0]);
});
