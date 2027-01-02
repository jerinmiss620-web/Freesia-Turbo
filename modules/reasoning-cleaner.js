// Freesia Turbo · modules/reasoning-cleaner.js
// 消息执事 · 原生思维链清理（清理 msg.extra 与 swipe_info[i].extra 中的原生 reasoning 字段）
//   - 仅删除: reasoning / reasoning_duration / reasoning_signature / reasoning_type
//   - 完整保留正文 msg.mes 以及 api / model / token_count / time_to_first_token 等其余字段
//   - 默认跳过最后 2 楼（保护续写所需 reasoning_signature），并沿用单次 saveChat + 落盘核验 + 失败回滚

import { parseFloors } from './swipe-manager.js';

export const REASONING_EXTRA_KEYS = Object.freeze([
  'reasoning',
  'reasoning_duration',
  'reasoning_signature',
  'reasoning_type',
]);

const STALE = '聊天、楼层或内容有变化，请重新预览。';
const BUSY = '请先结束生成、编辑或切换版本，等酒馆保存完成后重试。';
const fail = message => { throw new Error(message); };
const chatKey = c => c?.getCurrentChatId?.() ?? c?.chatId;
const utf8Len = s => new TextEncoder().encode(String(s || '')).length;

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
      m.extra?.type || m.extra?.tool_invocations || m.tool_calls) return false;
  if (Object.isFrozen(m)) return false;
  return true;
}

function snapshotReasoningKeys(extra) {
  if (!extra || typeof extra !== 'object' || Object.isFrozen(extra)) return null;
  const saved = {};
  let hasAny = false;
  let bytes = 0;
  let hasSignature = false;
  for (const key of REASONING_EXTRA_KEYS) {
    if (Object.hasOwn(extra, key)) {
      const val = extra[key];
      saved[key] = val;
      hasAny = true;
      if (key === 'reasoning' && typeof val === 'string') bytes += utf8Len(val);
      else if (key === 'reasoning_signature' && val) {
        hasSignature = true;
        if (typeof val === 'string') bytes += utf8Len(val);
      } else if (val != null) {
        bytes += utf8Len(String(val));
      }
      bytes += key.length + 4;
    }
  }
  return hasAny ? { saved, bytes, hasSignature } : null;
}

function hasAnyReasoningKey(extra) {
  if (!extra || typeof extra !== 'object') return false;
  return REASONING_EXTRA_KEYS.some(key => Object.hasOwn(extra, key));
}

function sameChat(p, c) {
  return p.chat === c?.chat && p.key === chatKey(c) && p.character === c.characterId &&
    p.group === c.groupId && p.length === c.chat.length;
}

export function previewReasoningClean(c, host, doc, {
  mode = 'hidden',
  floors = '',
  skipTail = true,
  includeSwipes = true,
} = {}) {
  ready(c, host, doc);
  if (mode !== 'manual' && mode !== 'hidden' && mode !== 'all') fail('请选择清理范围。');

  const tailCutoff = skipTail ? Math.max(0, c.chat.length - 2) : c.chat.length;
  const rawIds = mode === 'manual'
    ? parseFloors(floors, c.chat.length)
    : mode === 'hidden'
      ? c.chat.flatMap((m, id) => m?.is_system === true ? [id] : [])
      : c.chat.map((_, id) => id);

  const rows = [];
  const skipped = [];
  let activeCleared = 0;
  let swipeCleared = 0;
  let removedBytes = 0;
  let signatureCount = 0;
  let skippedTail = 0;

  for (const id of rawIds) {
    if (skipTail && id >= tailCutoff) {
      skippedTail += 1;
      continue;
    }
    const msg = c.chat[id];
    if (!eligible(msg)) {
      skipped.push(id);
      continue;
    }

    const activeSnap = snapshotReasoningKeys(msg.extra);
    const swipeTargets = [];
    if (Array.isArray(msg.swipe_info)) {
      const indices = includeSwipes
        ? msg.swipe_info.map((_, idx) => idx)
        : (Number.isInteger(msg.swipe_id) && msg.swipe_id >= 0 && msg.swipe_id < msg.swipe_info.length ? [msg.swipe_id] : []);
      for (const idx of indices) {
        const ex = msg.swipe_info[idx]?.extra;
        const snap = snapshotReasoningKeys(ex);
        if (snap) swipeTargets.push({ idx, extra: ex, ...snap });
      }
    }

    if (!activeSnap && !swipeTargets.length) continue;

    let rowBytes = 0;
    let rowSig = false;
    if (activeSnap) {
      activeCleared += 1;
      rowBytes += activeSnap.bytes;
      if (activeSnap.hasSignature) { rowSig = true; signatureCount += 1; }
    }
    for (const st of swipeTargets) {
      swipeCleared += 1;
      rowBytes += st.bytes;
      if (st.hasSignature) { rowSig = true; signatureCount += 1; }
    }
    removedBytes += rowBytes;

    rows.push({
      id,
      msg,
      hidden: msg.is_system === true,
      activeExtra: activeSnap ? msg.extra : null,
      activeSaved: activeSnap ? activeSnap.saved : null,
      swipeTargets,
      removedBytes: rowBytes,
      hasSignature: rowSig,
    });
  }

  return {
    chat: c.chat,
    key: chatKey(c),
    character: c.characterId,
    group: c.groupId,
    length: c.chat.length,
    mode,
    skipTail: Boolean(skipTail),
    includeSwipes: Boolean(includeSwipes),
    rows,
    skipped,
    skippedTail,
    activeCleared,
    swipeCleared,
    totalSlots: activeCleared + swipeCleared,
    removedBytes,
    signatureCount,
  };
}

export function buildReasoningBackupJson(plan) {
  return JSON.stringify({
    exportedAt: new Date().toISOString(),
    chatId: plan.key,
    floors: plan.rows.map(r => ({
      floor: r.id,
      activeReasoning: r.activeSaved || null,
      swipes: r.swipeTargets.map(s => ({ swipe_id: s.idx, saved: s.saved })),
    })),
  }, null, 2);
}

export async function commitReasoningClean(plan, { context, host, doc, authorized }) {
  if (!plan?.totalSlots || !plan.rows.length) fail('没有可清理的原生思维链。');
  function current() {
    const c = context();
    if (!authorized() || !sameChat(plan, c)) fail(STALE);
    ready(c, host, doc);
    return c;
  }
  const c = current();
  for (const row of plan.rows) {
    const m = c.chat[row.id];
    if (m !== row.msg || !eligible(m)) fail(STALE);
    if (row.activeExtra && m.extra !== row.activeExtra) fail(STALE);
    for (const st of row.swipeTargets) {
      if (m.swipe_info?.[st.idx]?.extra !== st.extra) fail(STALE);
    }
  }

  const meta = c.chatMetadata;
  const priorTaint = meta?.tainted;
  const modified = [];
  const undo = () => {
    for (const row of modified) {
      if (row.activeExtra && row.activeSaved) {
        for (const [k, v] of Object.entries(row.activeSaved)) row.activeExtra[k] = v;
      }
      for (const st of row.swipeTargets) {
        for (const [k, v] of Object.entries(st.saved)) st.extra[k] = v;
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
      if (row.activeExtra) {
        for (const key of REASONING_EXTRA_KEYS) delete row.activeExtra[key];
      }
      for (const st of row.swipeTargets) {
        for (const key of REASONING_EXTRA_KEYS) delete st.extra[key];
      }
    }
    if (meta && !Object.isFrozen(meta)) meta.tainted = true;
    if (await c.saveChat() === false) fail('酒馆未保存。');
    if (!host.hydrateChatMessageSwipes && host.getChatsFromFiles && sameChat(plan, context())) {
      const files = await host.getChatsFromFiles([{ file_name: plan.key }], !!plan.group);
      const data = files?.[plan.key];
      const saved = plan.group && Array.isArray(data) && data[0] && Object.hasOwn(data[0], 'chat_metadata')
        ? data.slice(1) : data;
      if (!Array.isArray(saved) || saved.length !== plan.length || plan.rows.some(r => {
        if (r.activeExtra && hasAnyReasoningKey(saved[r.id]?.extra)) return true;
        return r.swipeTargets.some(st => hasAnyReasoningKey(saved[r.id]?.swipe_info?.[st.idx]?.extra));
      })) {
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
      if (!visible.has(r.id) || !r.activeExtra) continue;
      if (!sameChat(plan, context()) || plan.chat[r.id] !== r.msg) break;
      await host.updateMessageBlock?.(r.id, r.msg);
    }
  } catch { warn = true; }
  return {
    floors: plan.rows.length,
    activeCleared: plan.activeCleared,
    swipeCleared: plan.swipeCleared,
    totalSlots: plan.totalSlots,
    removedBytes: plan.removedBytes,
    warn,
  };
}

function fmtBytes(bytes) {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

export const reasoningCleanerMarkup = `
            <div class="lt-sub-section lt-reason-box">
              <div class="lt-row">
                <span class="lt-section-label">🧠 清理原生思维链（不动正文）</span>
                <button type="button" class="lt-btn primary" data-rsn-preview>预览思维链</button>
              </div>
              <div class="lt-sub-status">仅清除酒馆原生 <code>extra.reasoning</code>、<code>reasoning_duration</code>、<code>reasoning_signature</code>、<code>reasoning_type</code> 字段，保留正文及 <code>api</code> / <code>model</code> / <code>token_count</code> / <code>time_to_first_token</code>。正文内嵌的 <code>&lt;think&gt;</code> 标签请用上方「清理标签内容」。</div>
              <div class="lt-row">
                <label class="lt-switch-label"><input type="radio" name="ft-reason-scope" value="manual">指定楼层</label>
                <input class="lt-input" data-rsn-ids aria-label="思维链指定楼层" autocomplete="off" size="13" placeholder="例如 #0-50">
                <label class="lt-switch-label"><input type="radio" name="ft-reason-scope" value="hidden" checked>已隐藏</label>
                <label class="lt-switch-label"><input type="radio" name="ft-reason-scope" value="all">全部角色回复</label>
              </div>
              <div class="lt-row" style="gap:10px;">
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="避免影响最新一两轮带签名的思考模型续写"><input type="checkbox" data-rsn-skiptail checked>跳过最后 2 楼</label>
                <label class="lt-switch-label" style="font-weight:500;font-size:12px;" title="一并清理该楼 swipe_info 里的旧分支思维链，大幅减小聊天文件体积"><input type="checkbox" data-rsn-swipes checked>一并清理旧 swipe 分支思维链</label>
              </div>
              <div class="lt-sub-status" role="status" data-rsn-status hidden></div>
              <div class="lt-sub-status" data-rsn-list hidden></div>
              <div data-rsn-confirm hidden>
                <div class="lt-sub-status">此操作不可逆，建议先核对上方统计信息。</div>
                <div class="lt-row">
                  <label class="lt-switch-label"><input type="checkbox" data-rsn-consent>已核对预览，确认永久删除</label>
                  <button type="button" class="lt-btn" data-rsn-backup>导出备份</button>
                  <button type="button" class="lt-btn" data-rsn-commit disabled>永久清理</button>
                  <button type="button" class="lt-btn" data-rsn-cancel>取消</button>
                </div>
              </div>
            </div>`;

export function bindReasoningCleaner({ box, context, loadHost }) {
  if (!box) return () => {};
  const doc = box.ownerDocument;
  const win = doc?.defaultView;
  const el = q => box.querySelector(q);
  const idsInput = el('[data-rsn-ids]');
  const skipTailChk = el('[data-rsn-skiptail]');
  const swipesChk = el('[data-rsn-swipes]');
  const scan = el('[data-rsn-preview]');
  const go = el('[data-rsn-commit]');
  const backupBtn = el('[data-rsn-backup]');
  const consent = el('[data-rsn-consent]');
  const summary = el('[data-rsn-status]');
  const list = el('[data-rsn-list]');
  const confirmBox = el('[data-rsn-confirm]');
  const mode = () => el('input[name="ft-reason-scope"]:checked').value;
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

  el('[data-rsn-cancel]').onclick = () => reset();
  for (const radio of box.querySelectorAll('input[type="radio"]')) radio.onchange = () => reset();
  idsInput.oninput = () => reset();
  skipTailChk.onchange = () => reset();
  swipesChk.onchange = () => reset();
  consent.onchange = () => { go.disabled = !plan || !consent.checked || busy; };

  backupBtn.onclick = () => {
    if (!plan || !win?.Blob || !win?.URL?.createObjectURL) return;
    try {
      const json = buildReasoningBackupJson(plan);
      const blob = new win.Blob([json], { type: 'application/json;charset=utf-8' });
      const url = win.URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = `chat-reasoning-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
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
      const p = previewReasoningClean(live, host, doc, {
        mode: mode(),
        floors: idsInput.value,
        skipTail: skipTailChk.checked,
        includeSwipes: swipesChk.checked,
      });
      const tailHint = p.skippedTail ? `（已跳过最后 ${p.skippedTail} 楼）` : '';
      const sigHint = p.signatureCount ? ` ⚠️ 含 ${p.signatureCount} 处思考签名（reasoning_signature）。` : '';
      summary.hidden = false;
      summary.textContent = (p.totalSlots
        ? `涉及 ${p.rows.length} 楼，将清理当前 ${p.activeCleared} 处 + 分支 ${p.swipeCleared} 处，预计释放 ${fmtBytes(p.removedBytes)}。`
        : '范围内没有找到原生思维链字段。') + tailHint + sigHint;
      if (p.rows.length) {
        const sample = p.rows.slice(0, 12).map(r => `#${r.id}${r.hidden ? '（已隐藏）' : ''} ${fmtBytes(r.removedBytes)}`);
        if (p.rows.length > 12) sample.push(`……共 ${p.rows.length} 楼`);
        list.hidden = false;
        list.textContent = sample.join(' · ');
      }
      if (!p.totalSlots) return;
      const source = live.eventSource, event = (live.eventTypes ?? live.event_types)?.CHAT_CHANGED;
      if (source?.on && event) {
        const invalidate = () => reset();
        const off = source.on(event, invalidate);
        unbind = typeof off === 'function' ? off : () => (source.off || source.removeListener)?.call(source, event, invalidate);
      }
      plan = p;
      plan.idsInput = idsInput.value;
      go.textContent = `永久删除 ${p.totalSlots} 处思维链`;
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
      const result = await commitReasoningClean(target, {
        context,
        host,
        doc,
        authorized: () => box.isConnected && plan === target && consent.checked &&
          target.idsInput === idsInput.value && target.mode === mode() &&
          target.skipTail === skipTailChk.checked && target.includeSwipes === swipesChk.checked,
      });
      message = `已清理 ${result.floors} 楼共 ${result.totalSlots} 处原生思维链，释放 ${fmtBytes(result.removedBytes)}。${result.warn ? '请重新打开聊天刷新显示。' : ''}`;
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
