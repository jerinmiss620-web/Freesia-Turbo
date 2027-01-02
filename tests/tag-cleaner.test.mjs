import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTagName,
  findTagRanges,
  stripTagRanges,
  previewTagClean,
  commitTagClean,
  buildTagBackupJson,
} from '../modules/tag-cleaner.js';

test('normalizeTagName handles bare, wrapped, closing, attribute, and CJK tags', () => {
  assert.equal(normalizeTagName('status'), 'status');
  assert.equal(normalizeTagName('<Status class="x">'), 'status');
  assert.equal(normalizeTagName('</abstract>'), 'abstract');
  assert.equal(normalizeTagName('<状态栏>'), '状态栏');
  assert.throws(() => normalizeTagName('bad tag name'));
});

test('single tag handles nesting, removes tag + content, skips fenced code and unclosed tags', () => {
  const src = [
    '正文开始',
    '<status>外层<status>内层</status>结束</status>',
    '```xml',
    '<status>示例保留</status>',
    '```',
    '尾段<status>未闭合应该保留',
  ].join('\n');
  const found = findTagRanges(src, 'status');
  assert.equal(found.ranges.length, 1);
  assert.equal(found.unclosed, 1);
  const res = stripTagRanges(src, found.ranges);
  assert.ok(!res.text.includes('外层'));
  assert.ok(!res.text.includes('内层'));
  assert.ok(res.text.includes('<status>示例保留</status>'));
  assert.ok(res.text.includes('未闭合应该保留'));
});

test('cross-tag range deletes from <startTag> through </endTag>', () => {
  const src = '前文\n<status foo="1">\n表格内容\n<abstract>摘要</abstract>\n后文';
  const found = findTagRanges(src, '<status>', '</abstract>');
  assert.equal(found.ranges.length, 1);
  assert.equal(found.unclosed, 0);
  const res = stripTagRanges(src, found.ranges);
  assert.equal(res.text, '前文\n\n后文');
});

test('preview and commit update active mes + swipe slot only, verify save, and rollback on failure', async () => {
  const msg0 = {
    name: 'Char',
    is_user: false,
    is_system: true,
    swipe_id: 1,
    swipes: ['分支0 <status>old</status>', '分支1 <status>删我</abstract> 保留正文'],
    mes: '分支1 <status>删我</abstract> 保留正文',
  };
  let savedCalls = 0;
  let updatedBlock = null;
  let shouldFailSave = false;
  const ctx = {
    chatId: 'c1',
    characterId: 0,
    groupId: null,
    chat: [msg0],
    chatMetadata: {},
    async saveChat() {
      savedCalls += 1;
      if (shouldFailSave) return false;
      return true;
    },
  };
  const host = {
    chat: ctx.chat,
    async updateMessageBlock(id, m) { updatedBlock = { id, mes: m.mes }; },
  };

  const mockDoc = { querySelector: () => null, querySelectorAll: () => [{ getAttribute: () => '0' }] };

  // Failure triggers rollback.
  shouldFailSave = true;
  const pFail = previewTagClean(ctx, host, null, {
    mode: 'hidden',
    startInput: '<status>',
    endInput: '</abstract>',
  });
  assert.equal(pFail.matchCount, 1);
  assert.equal(JSON.parse(buildTagBackupJson(pFail)).floors[0].floor, 0);
  await assert.rejects(() => commitTagClean(pFail, {
    context: () => ctx,
    host,
    doc: mockDoc,
    authorized: () => true,
  }));
  assert.equal(msg0.mes, '分支1 <status>删我</abstract> 保留正文');
  assert.equal(msg0.swipes[1], '分支1 <status>删我</abstract> 保留正文');

  // Success updates active swipe only, preserves swipe 0.
  shouldFailSave = false;
  const pOk = previewTagClean(ctx, host, null, {
    mode: 'all',
    startInput: '<status>',
    endInput: '</abstract>',
  });
  const res = await commitTagClean(pOk, {
    context: () => ctx,
    host,
    doc: mockDoc,
    authorized: () => true,
  });
  assert.equal(res.floors, 1);
  assert.equal(res.matchCount, 1);
  assert.equal(savedCalls, 2);
  assert.equal(msg0.mes, '分支1  保留正文');
  assert.equal(msg0.swipes[1], '分支1  保留正文');
  assert.equal(msg0.swipes[0], '分支0 <status>old</status>');
  assert.deepEqual(updatedBlock, { id: 0, mes: '分支1  保留正文' });
});

test('flags high-risk HTML tags in preview', () => {
  const ctx = {
    chatId: 'c2',
    chat: [{ name: 'Char', is_user: false, is_system: false, mes: '<div>x</div>' }],
    async saveChat() { return true; },
  };
  const p = previewTagClean(ctx, { chat: ctx.chat }, null, {
    mode: 'all',
    startInput: 'div',
  });
  assert.equal(p.highRisk, true);
  assert.equal(p.matchCount, 1);
});
