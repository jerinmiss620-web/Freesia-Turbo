// Freesia Turbo · modules/tag-cleaner.js
// 消息执事 · 标签内容清理（连标签带内容彻底移除）
//   - 支持单标签（如 status -> 匹配 <status>...</status>，兼容嵌套）
//   - 支持跨标签区间（如 开头 <status>、结尾 </abstract> -> 删除两者及中间全部内容）
//   - 跳过围栏代码块（``` / ~~~）与未闭合标签，绝不使用贪婪正则误吞正文
//   - 沿用与重 Roll 执事相同的安全链路：预检 -> 二次确认 -> 单次 saveChat -> 落盘核验 -> 失败回滚

import { parseFloors } from './swipe-manager.js';

const STALE = '聊天、楼层或内容有变化，请重新预览。';
const BUSY = '请先结束生成、编辑或切换版本，等酒馆保存完成后重试。';
const HIGH_RISK_HTML_TAGS = new Set([
  'div', 'span', 'p', 'section', 'article', 'main', 'header', 'footer',
  'style', 'script', 'html', 'body', 'br', 'hr', 'a', 'img', 'table',
  'tbody', 'thead', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'details', 'summary',
]);

const fail = message => { throw new Error(message); };
const chatKey = c => c?.getCurrentChatId?.() ?? c?.chatId;
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const utf8Len = s => new TextEncoder().encode(String(s || '')).length;

export function normalizeTagName(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const wrapped = s.match(/^<\/?\s*([\p{L}\p{N}_:-]+)(?:\s[^<>]*)?\/?\s*>$/u);
  if (wrapped) return wrapped[1].toLowerCase();
  if (/^[\p{L}\p{N}_:-]+$/u.test(s)) return s.toLowerCase();
  fail(`标签格式无效：「${s}」，请填写标签名或尖括号形式，例如 status、<status>、</abstract>、状态栏。`);
}

export function isHighRiskTag(tag) {
  return HIGH_RISK_HTML_TAGS.has(String(tag || '').toLowerCase());
}

function findFencedCodeRanges(text) {
  const ranges = [];
  const re = /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const start = m.index + (m[1] ? m[1].length : 0);
    ranges.push([start, m.index + m[0].length]);
  }
  return ranges;
}

function inRanges(pos, ranges) {
  for (let i = 0; i < ranges.length; i++) {
    if (pos >= ranges[i][0] && pos < ranges[i][1]) return true;
  }
  return false;
}

export function findTagRanges(text, rawStartTag, rawEndTag = '') {
  const startTag = normalizeTagName(rawStartTag);
  if (!startTag) fail('请先填写开头标签，例如 status 或 <status>。');
  const endTag = rawEndTag && String(rawEndTag).trim() ? normalizeTagName(rawEndTag) : startTag;
  if (typeof text !== 'string' || !text) return { startTag, endTag, ranges: [], unclosed: 0 };

  const codeRanges = findFencedCodeRanges(text);
  const ranges = [];
  let unclosed = 0;

  if (startTag === endTag) {
    const tagRe = new RegExp(`<(\\/)?${escRe(startTag)}(?=[\\s/>])([^<>]*?)>`, 'giu');
    let depth = 0;
    let rangeStart = -1;
    let m;
    while ((m = tagRe.exec(text)) !== null) {
      if (inRanges(m.index, codeRanges)) continue;
      const isClose = Boolean(m[1]);
      const attrs = m[2] || '';
      const isSelfClose = !isClose && /\/\s*$/.test(attrs);
      if (isSelfClose) continue;
      if (!isClose) {
        if (depth === 0) rangeStart = m.index;
        depth += 1;
      } else if (depth > 0) {
        depth -= 1;
        if (depth === 0 && rangeStart >= 0) {
          ranges.push([rangeStart, tagRe.lastIndex]);
          rangeStart = -1;
        }
      }
    }
    if (depth > 0) unclosed += 1;
  } else {
    const openRe = new RegExp(`<${escRe(startTag)}(?=[\\s/>])([^<>]*?)>`, 'giu');
    const closeRe = new RegExp(`<\\/${escRe(endTag)}\\s*>`, 'giu');
    let cursor = 0;
    while (cursor < text.length) {
      openRe.lastIndex = cursor;
      let om;
      while ((om = openRe.exec(text)) !== null) {
        if (!inRanges(om.index, codeRanges) && !/\/\s*$/.test(om[1] || '')) break;
      }
      if (!om) break;
      closeRe.lastIndex = openRe.lastIndex;
      let cm;
      while ((cm = closeRe.exec(text)) !== null) {
        if (!inRanges(cm.index, codeRanges)) break;
      }
      if (!cm) {
        unclosed += 1;
        break;
      }
      ranges.push([om.index, closeRe.lastIndex]);
      cursor = closeRe.lastIndex;
    }
  }

  return { startTag, endTag, ranges, unclosed };
}

export function stripTagRanges(text, ranges) {
  if (!ranges.length) return { text, removedBytes: 0, removedChars: 0, snippets: [] };
  const snippets = [];
  let out = '';
  let prev = 0;
  for (const [start, end] of ranges) {
    out += text.slice(prev, start);
    const raw = text.slice(start, end);
    if (snippets.length < 2) {
      const compact = raw.replace(/\s+/g, ' ').trim();
      snippets.push(compact.length > 68 ? `${compact.slice(0, 34)}……${compact.slice(-28)}` : compact);
    }
    prev = end;
  }
  out += text.slice(prev);
  // Collapse excess blank lines created right where the removed block sat.
  out = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  if (ranges[0][0] === 0) out = out.replace(/^\s+/, '');
  if (ranges.at(-1)[1] === text.length) out = out.replace(/\s+$/, '');
  return {
    text: out,
    removedBytes: Math.max(0, utf8Len(text) - utf8Len(out)),
    removedChars: Math.max(0, text.length - out.length),
    snippets,
  };
}

function ready(c, host, doc) {
  if (!c?.chat?.length || !chatKey(c) || typeof c.saveChat !== 'function' ||
      (host.chat && c.chat !== host.chat)) fail('请先打开已保存的聊天。');
  if (host.isGenerating?.() || (typeof c.isGenerating === 'function' ? c.isGenerating() : c.isGenerating) || c.streamingProcessor || host.isChatSaving ||
      host.isChatLoading || host.chatLoadFailed || host.is_send_press ||
      (host.swipeState && host.swipeState !== 'none') ||
      doc?.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea, #chat .mes_edit_done:not([hidden]).active')) fail(BUSY);
}

function eligible(m) {
  if (!m || m.is_user || m.role === 'user' || m.role === 'system' || m.role === 'tool' ||
      !m.name || m.name === 'SillyTavern System' || m.extra?.isSmallSys || m.extra?.uses_system_ui ||
      m.extra?.type || m.extra?.tool_invocations || m.tool_calls || typeof m.mes !== 'string') return false;
  if (Object.isFrozen(m)) return false;
  if (Array.isArray(m.swipes)) {
    const i = m.swipe_id;
    if (!Number.isInteger(i) || i < 0 || i >= m.swipes.length) return false;
    if (m.swipes[i] !== m.mes && !(m.tt_swipe_cold && m.swipes[i] == null)) return false;
    if (m.tt_swipe_cold && m.swipes[i] == null) return false;
  }
  return true;
}

export function previewTagClean(c, host, doc, { mode, floors = '', startInput = '', endInput = '' }) {
  ready(c, host, doc);
  if (mode !== 'manual' && mode !== 'hidden' && mode !== 'all') fail('请选择清理范围。');
  const startTag = normalizeTagName(startInput);
  if (!startTag) fail('请先填写开头标签，例如 status 或 <status>。');
  const endTag = endInput && String(endInput).trim() ? normalizeTagName(endInput) : startTag;

  const ids = mode === 'manual'
    ? parseFloors(floors, c.chat.length)
    : mode === 'hidden'
      ? c.chat.flatMap((m, id) => m?.is_system === true ? [id] : [])
      : c.chat.map((_, id) => id);

  const rows = [];
  const skipped = [];
  const unclosedFloors = [];
  const previews = [];
  let matchCount = 0;
  let removedBytes = 0;
  let unclosedCount = 0;

  for (const id of ids) {
    const msg = c.chat[id];
    if (!eligible(msg)) {
      skipped.push(id);
      continue;
    }
    const found = findTagRanges(msg.mes, startTag, endTag);
    if (found.unclosed > 0) {
      unclosedCount += found.unclosed;
      unclosedFloors.push(id);
    }
    if (!found.ranges.length) continue;
    const stripped = stripTagRanges(msg.mes, found.ranges);
    if (stripped.text === msg.mes) continue;
    rows.push({
      id,
      msg,
      hidden: msg.is_system === true,
      swipeIndex: Array.isArray(msg.swipes) ? msg.swipe_id : null,
      before: msg.mes,
      after: stripped.text,
      matches: found.ranges.length,
      removedBytes: stripped.removedBytes,
      unclosed: found.unclosed,
    });
    matchCount += found.ranges.length;
    removedBytes += stripped.removedBytes;
    if (previews.length < 5) {
      previews.push({ id, matches: found.ranges.length, removedBytes: stripped.removedBytes, sample: stripped.snippets[0] || '' });
    }
  }

  return {
    chat: c.chat,
    key: chatKey(c),
    character: c.characterId,
    group: c.groupId,
    length: c.chat.length,
    mode,
    startTag,
    endTag,
    highRisk: isHighRiskTag(startTag) || isHighRiskTag(endTag),
    rows,
    skipped,
    unclosedFloors,
    unclosedCount,
    matchCount,
    removedBytes,
    previews,
  };
}

function sameChat(p, c) {
  return p.chat === c?.chat && p.key === chatKey(c) && p.character === c.characterId &&
    p.group === c.groupId && p.length === c.chat.length;
}

export function buildTagBackupJson(plan) {
  return JSON.stringify({
    exportedAt: new Date().toISOString(),
    chatId: plan.key,
    startTag: plan.startTag,
    endTag: plan.endTag,
    floors: plan.rows.map(r => ({
      floor: r.id,
      swipe_id: r.swipeIndex,
      before: r.before,
    })),
  }, null, 2);
}

export async function commitTagClean(plan, { context, host, doc, authorized }) {
  if (!plan?.matchCount || !plan.rows.length) fail('没有可清理的标签内容。');
  function current() {
    const c = context();
    if (!authorized() || !sameChat(plan, c)) fail(STALE);
    ready(c, host, doc);
    return c;
  }
  const c = current();
  for (const row of plan.rows) {
    const m = c.chat[row.id];
    if (m !== row.msg || !eligible(m) || m.mes !== row.before) fail(STALE);
    if (row.swipeIndex !== null && (!Array.isArray(m.swipes) || m.swipe_id !== row.swipeIndex || m.swipes[row.swipeIndex] !== row.before)) {
      fail(STALE);
    }
  }

  const meta = c.chatMetadata;
  const priorTaint = meta?.tainted;
  const modified = [];
  const undo = () => {
    for (const row of modified) {
      row.msg.mes = row.before;
      if (row.swipeIndex !== null && Array.isArray(row.msg.swipes) && row.msg.swipes[row.swipeIndex] === row.after) {
        row.msg.swipes[row.swipeIndex] = row.before;
      }
    }
    if (meta && !Object.isFrozen(meta) && meta.tainted === true) {
      if (priorTaint === undefined) delete meta.tainted;
      else meta.tainted = priorTaint;
    }
  };

  try {
    for (const row of plan.rows) {
      modified.push(row);
      row.msg.mes = row.after;
      if (row.swipeIndex !== null && Array.isArray(row.msg.swipes) && row.msg.swipes[row.swipeIndex] === row.before) {
        row.msg.swipes[row.swipeIndex] = row.after;
      }
    }
    if (meta && !Object.isFrozen(meta)) meta.tainted = true;
    if (await c.saveChat() === false) fail('酒馆未保存。');
    if (!host.hydrateChatMessageSwipes && host.getChatsFromFiles && sameChat(plan, context())) {
      const files = await host.getChatsFromFiles([{ file_name: plan.key }], !!plan.group);
      const data = files?.[plan.key];
      const saved = plan.group && Array.isArray(data) && data[0] && Object.hasOwn(data[0], 'chat_metadata')
        ? data.slice(1) : data;
      if (!Array.isArray(saved) || saved.length !== plan.length || plan.rows.some(r =>
        saved[r.id]?.mes !== r.after || (r.swipeIndex !== null && saved[r.id]?.swipes?.[r.swipeIndex] !== r.after))) {
        fail('无法核实保存结果。');
      }
    }
  } catch {
    undo();
    fail('保存未确认，已尝试还原本次内存改动。请重新打开聊天核对，勿重复清理。');
  }

  let warn = false;
  try {
    const visible = new Set(Array.from(doc?.querySelectorAll('#chat .mes[mesid]') || [], el => Number(el.getAttribute('mesid'))));
    for (const r of plan.rows) {
      if (!visible.has(r.id)) continue;
      if (!sameChat(plan, context()) || plan.chat[r.id] !== r.msg) break;
      await host.updateMessageBlock?.(r.id, r.msg);
    }
  } catch { warn = true; }
  return { floors: plan.rows.length, matchCount: plan.matchCount, removedBytes: plan.removedBytes, warn };
}

function fmtBytes(bytes) {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

export const tagCleanerMarkup = `
            <div class="lt-sub-section lt-tag-box">
              <div class="lt-row">
                <span class="lt-section-label">🏷️ 清理标签内容（连标签带内容彻底删除）</span>
                <button type="button" class="lt-btn primary" data-tag-preview>预览清理范围</button>
              </div>
              <div class="lt-sub-status">只需填入开头标签（如 <code>status</code> 或 <code>&lt;status&gt;</code>）；结尾标签留空时默认匹配同名闭合标签（<code>&lt;/status&gt;</code>），也可填不同标签（如 <code>&lt;/abstract&gt;</code>）删掉两者之间全部内容。自动跳过代码块与未闭合标签。</div>
              <div class="lt-row" style="gap:6px;">
                <input class="lt-input" data-tag-start aria-label="开头标签" autocomplete="off" placeholder="开头标签，如 <status>" style="flex:1;min-width:0;">
                <input class="lt-input" data-tag-end aria-label="结尾标签（可选）" autocomplete="off" placeholder="结尾标签（可选），如 </abstract>" style="flex:1;min-width:0;">
              </div>
              <div class="lt-row">
                <label class="lt-switch-label"><input type="radio" name="ft-tag-scope" value="manual" checked>指定楼层</label>
                <input class="lt-input" data-tag-ids aria-label="标签清理指定楼层" autocomplete="off" size="13" placeholder="例如 #0-50">
                <label class="lt-switch-label"><input type="radio" name="ft-tag-scope" value="hidden">已隐藏</label>
                <label class="lt-switch-label"><input type="radio" name="ft-tag-scope" value="all">全部角色回复</label>
              </div>
              <div class="lt-sub-status" role="status" data-tag-status hidden></div>
              <div class="lt-sub-status" data-tag-list hidden></div>
              <div data-tag-confirm hidden>
                <div class="lt-sub-status">此操作不可逆，仅改动当前回复版本并同步对应 swipe 槽位（不改其他分支）。</div>
                <div class="lt-row">
                  <label class="lt-switch-label"><input type="checkbox" data-tag-consent>已核对预览，确认永久删除</label>
                  <button type="button" class="lt-btn" data-tag-backup>导出备份</button>
                  <button type="button" class="lt-btn" data-tag-commit disabled>永久清理</button>
                  <button type="button" class="lt-btn" data-tag-cancel>取消</button>
                </div>
              </div>
            </div>`;

export function bindTagCleaner({ box, context, loadHost }) {
  if (!box) return () => {};
  const doc = box.ownerDocument;
  const win = doc?.defaultView;
  const el = q => box.querySelector(q);
  const startInput = el('[data-tag-start]');
  const endInput = el('[data-tag-end]');
  const idsInput = el('[data-tag-ids]');
  const scan = el('[data-tag-preview]');
  const go = el('[data-tag-commit]');
  const backupBtn = el('[data-tag-backup]');
  const consent = el('[data-tag-consent]');
  const summary = el('[data-tag-status]');
  const list = el('[data-tag-list]');
  const confirmBox = el('[data-tag-confirm]');
  const mode = () => el('input[name="ft-tag-scope"]:checked').value;
  const fields = Array.from(box.querySelectorAll('input,button'));
  let plan = null, host = null, busy = false, revision = 0, unbind = null;

  function reset(message = '') {
    revision++;
    plan = null;
    unbind?.();
    unbind = null;
    list.textContent = '';
    list.hidden = true;
    summary.hidden = !message;
    summary.textContent = message;
    consent.checked = false;
    confirmBox.hidden = true;
    if (!busy) {
      idsInput.disabled = mode() !== 'manual';
      scan.disabled = false;
    }
    go.disabled = true;
  }

  el('[data-tag-cancel]').onclick = () => reset();
  for (const radio of box.querySelectorAll('input[type="radio"]')) radio.onchange = () => reset();
  startInput.oninput = () => reset();
  endInput.oninput = () => reset();
  idsInput.oninput = () => reset();
  consent.onchange = () => { go.disabled = !plan || !consent.checked || busy; };

  backupBtn.onclick = () => {
    if (!plan || !win?.Blob || !win?.URL?.createObjectURL) return;
    try {
      const json = buildTagBackupJson(plan);
      const blob = new win.Blob([json], { type: 'application/json;charset=utf-8' });
      const url = win.URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = `chat-tag-backup-${plan.startTag}-${plan.endTag}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      win.setTimeout(() => { try { win.URL.revokeObjectURL(url); } catch {} }, 1000);
    } catch (e) {
      summary.hidden = false;
      summary.textContent = `导出备份失败：${e.message || e}`;
    }
  };

  scan.onclick = async () => {
    if (busy) return;
    reset();
    const stamp = revision;
    scan.disabled = true;
    try {
      const c = context(), key = chatKey(c);
      host ??= await loadHost();
      if (stamp !== revision || !box.isConnected) return;
      const live = context();
      if (key !== chatKey(live) || live?.chat !== c?.chat) fail(STALE);
      const p = previewTagClean(live, host, doc, {
        mode: mode(),
        floors: idsInput.value,
        startInput: startInput.value,
        endInput: endInput.value,
      });
      const warnTag = p.highRisk ? ' ⚠️ 检测到常见 HTML 排版标签，请务必核对预览！' : '';
      const unclosedHint = p.unclosedCount ? ` 跳过 ${p.unclosedCount} 处未闭合标签（#${p.unclosedFloors.slice(0, 6).join('、#')}）。` : '';
      const rangeDesc = `<${p.startTag}>…</${p.endTag}>`;
      summary.hidden = false;
      summary.textContent = (p.matchCount
        ? `区间 ${rangeDesc}：涉及 ${p.rows.length} 楼，共命中 ${p.matchCount} 处，预计释放 ${fmtBytes(p.removedBytes)}。`
        : `区间 ${rangeDesc}：没有找到可清理的完整标签。`) + unclosedHint + warnTag;
      if (p.previews.length) {
        list.hidden = false;
        list.textContent = p.previews
          .map(x => `#${x.id}（${x.matches} 处 · ${fmtBytes(x.removedBytes)}）：${x.sample}`)
          .join('\n');
      }
      if (!p.matchCount) return;
      const source = live.eventSource, event = (live.eventTypes ?? live.event_types)?.CHAT_CHANGED;
      if (source?.on && event) {
        const invalidate = () => reset();
        const off = source.on(event, invalidate);
        unbind = typeof off === 'function' ? off : () => (source.off || source.removeListener)?.call(source, event, invalidate);
      }
      plan = p;
      plan.startInput = startInput.value;
      plan.endInput = endInput.value;
      plan.idsInput = idsInput.value;
      go.textContent = `永久删除 ${p.matchCount} 处`;
      confirmBox.hidden = false;
    } catch (e) {
      if (stamp === revision) reset(e.message);
    } finally {
      if (stamp === revision) scan.disabled = false;
    }
  };

  go.onclick = async () => {
    if (busy || !plan || !consent.checked) return;
    const target = plan;
    busy = true;
    fields.forEach(field => field.disabled = true);
    summary.textContent = '正在核对并保存聊天记录，请勿切换聊天。';
    let message;
    try {
      const result = await commitTagClean(target, {
        context,
        host,
        doc,
        authorized: () => box.isConnected && plan === target && consent.checked &&
          target.startInput === startInput.value && target.endInput === endInput.value &&
          target.idsInput === idsInput.value && target.mode === mode(),
      });
      message = `已清理 ${result.floors} 楼的 ${result.matchCount} 处标签内容，释放 ${fmtBytes(result.removedBytes)}。${result.warn ? '请重新打开聊天刷新显示。' : ''}`;
    } catch (e) {
      message = e.message || '未完成，请核对聊天。';
    } finally {
      busy = false;
      fields.forEach(field => field.disabled = false);
      reset(message);
    }
  };

  return () => reset();
}
