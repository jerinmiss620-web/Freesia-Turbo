// Loaded on demand. Only the final, explicit confirmation can call commit().
const STALE = '聊天、楼层或版本有变化，请重新预览。';
const BUSY = '请先结束生成、编辑或切换版本，等酒馆保存完成后重试。';
const fail = message => { throw new Error(message); };
const chatKey = c => c?.getCurrentChatId?.() ?? c?.chatId;

export function parseFloors(input, length) {
  const ids = new Set();
  for (const part of input.trim().split(/[,，、\n]/)) {
    const m = part.trim().match(/^#?(\d+)(?:\s*[-~～至–—]\s*#?(\d+))?$/u);
    if (!m) fail('请填写楼层号或区间，例如 #3, 8-12。');
    const first = Number(m[1]), last = Number(m[2] ?? m[1]);
    if (first > last || last >= length) fail(`楼层应在 #0 至 #${length-1} 之间，范围请从小到大填写。`);
    for (let id = first; id <= last; id++) ids.add(id);
  }
  return [...ids].sort((a,b) => a - b);
}

function ready(c, host, doc) {
  if (!c?.chat?.length || !chatKey(c) || typeof c.saveChat !== 'function' ||
      (host.chat && c.chat !== host.chat)) fail('请先打开已保存的聊天。');
  if (host.isGenerating?.() || (typeof c.isGenerating === 'function' ? c.isGenerating() : c.isGenerating) || c.streamingProcessor || host.isChatSaving ||
      host.isChatLoading || host.chatLoadFailed || host.is_send_press ||
      (host.swipeState && host.swipeState !== 'none') ||
      doc?.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea, #chat .mes_edit_done:not([hidden]).active')) fail(BUSY);
}

// Tavern Helper uses either an array or a map keyed by swipe index.
// Keep unrelated named entries. Never mutate the source object during preview.
function selectedVariables(vars, index) {
  if (Array.isArray(vars)) return vars.length ? [vars[index] ?? {}] : [];
  const result = { ...vars };
  for (const key of Object.keys(result)) {
    if (/^(0|[1-9]\d*)$/.test(key)) delete result[key];
  }
  if (Object.hasOwn(vars, index)) result[0] = vars[index];
  return result;
}

function eligible(m) {
  if (!m || m.is_user || m.role === 'user' || m.role === 'system' || m.role === 'tool' ||
      !m.name || m.name === 'SillyTavern System' || m.extra?.isSmallSys || m.extra?.uses_system_ui ||
      m.extra?.type || m.extra?.tool_invocations || m.tool_calls || typeof m.mes !== 'string') return false;
  const s = m.swipes, i = m.swipe_id, info = m.swipe_info;
  if (!Array.isArray(s) || s.length < 2 || !Number.isInteger(i) || i < 0 || i >= s.length) return false;
  if (Object.isFrozen(m)) return false;
  if (m.variables != null && typeof m.variables !== 'object') return false;
  if (info != null && (!Array.isArray(info) || (info.length && info.length !== s.length))) return false;
  if (s[i] !== m.mes && !(m.tt_swipe_cold && s[i] == null)) return false;
  // Avoid removing slots that own separate Agent state or tool transcripts.
  for (let k = 0; k < s.length; k++) {
    if (typeof s[k] !== 'string' && !(m.tt_swipe_cold && s[k] == null)) return false;
    const ex = info?.[k]?.extra;
    if (k !== i && (ex?.tauritavern?.agent?.persistStateId || ex?.tool_invocations)) return false;
  }
  return true;
}

export function preview(c, host, doc, mode, input = '') {
  ready(c, host, doc);
  if (mode !== 'hidden' && mode !== 'manual') fail('请选择清理范围。');
  const ids = mode === 'manual' ? parseFloors(input,c.chat.length)
    : c.chat.flatMap((m,id) => m?.is_system === true ? [id] : []);
  const rows = [], skipped = [];
  let count = 0;
  for (const id of ids) {
    const msg = c.chat[id];
    if (!eligible(msg)) { skipped.push(id); continue; }
    rows.push({id, msg, text:msg.mes, hidden:msg.is_system, index:msg.swipe_id,
      vars:msg.variables, activeVars:msg.variables?.[msg.swipe_id],
      versions:msg.swipes.slice(), info:msg.swipe_info?.slice(), cold:msg.tt_swipe_cold});
    count += msg.swipes.length - 1;
  }
  return { chat:c.chat, key:chatKey(c), character:c.characterId, group:c.groupId,
    length:c.chat.length, mode, rows, skipped, count };
}

function sameChat(p,c) {
  return p.chat === c?.chat && p.key === chatKey(c) && p.character === c.characterId &&
    p.group === c.groupId && p.length === c.chat.length;
}

function validateRow(row,c,loaded = false) {
  const m = c.chat[row.id];
  if (m !== row.msg || !eligible(m) || row.hidden !== m.is_system || row.text !== m.mes ||
      row.vars !== m.variables || row.activeVars !== m.variables?.[row.index] ||
      row.index !== m.swipe_id || row.versions.length !== m.swipes.length ||
      row.info?.length !== m.swipe_info?.length || (loaded ? m.tt_swipe_cold : row.cold !== m.tt_swipe_cold)) fail(STALE);
  for (let k=0;k<row.versions.length;k++) {
    if ((!loaded || row.versions[k] != null) && row.versions[k] !== m.swipes[k]) fail(STALE);
    if ((!loaded || row.info?.[k] != null) && row.info?.[k] !== m.swipe_info?.[k]) fail(STALE);
  }
}

export async function commit(plan, { context, host, doc, authorized }) {
  if (!plan?.count || !plan.rows.length) fail('没有可清理的版本。');
  function current() {
    const c = context();
    if (!authorized() || !sameChat(plan,c)) fail(STALE);
    ready(c,host,doc);
    return c;
  }
  const initial = current();
  for (const row of plan.rows) validateRow(row,initial);
  // TT stores some older swipes out of line. Do not shorten a cold array.
  for (const row of plan.rows) {
    if (!row.cold) continue;
    validateRow(row,current());
    if (typeof host.hydrateChatMessageSwipes !== 'function' ||
        !await host.hydrateChatMessageSwipes(row.id)) fail('未能完整读取 TT 历史版本，已停止。');
  }
  const c = current();
  for (const row of plan.rows) validateRow(row,c,!!row.cold);
  const meta = c.chatMetadata;
  const priorTaint = meta?.tainted;
  const modified = [];
  // No await between final identity checks, the batch mutation and the single host save.
  const undo = () => {
    for (const {row,versions,info,kept} of modified) {
      const m = row.msg;
      if (m.swipes !== kept || m.swipe_id !== 0 || kept.length !== 1 || m.mes !== row.text) continue;
      m.swipes = versions;
      if (row.vars != null) m.variables = row.vars;
      if (info) m.swipe_info = info;
      m.swipe_id = row.index;
    }
    if (meta && !Object.isFrozen(meta) && meta.tainted === true) {
      if (priorTaint === undefined) delete meta.tainted;
      else meta.tainted = priorTaint;
    }
  };
  try {
    for (const row of plan.rows) {
      const m = row.msg, kept = [row.text], info = m.swipe_info;
      modified.push({row,versions:m.swipes,info,kept});
      m.swipes = kept;
      m.swipe_id = 0;
      if (info?.length) m.swipe_info = [info[row.index]];
      if (row.vars != null) m.variables = selectedVariables(row.vars,row.index);
    }
    if (meta && !Object.isFrozen(meta)) meta.tainted = true;
    if (await c.saveChat() === false) fail('酒馆未保存。');
    // ST 1.20.1 can resolve saveChat after logging an error. Verify its persisted slots.
    if (!host.hydrateChatMessageSwipes && host.getChatsFromFiles && sameChat(plan,context())) {
      const files = await host.getChatsFromFiles([{file_name:plan.key}],!!plan.group);
      const data = files?.[plan.key];
      // getChatsFromFiles strips the header for individual chats only.
      const saved = plan.group && Array.isArray(data) && data[0] && Object.hasOwn(data[0],'chat_metadata')
        ? data.slice(1) : data;
      if (!Array.isArray(saved) || saved.length !== plan.length || plan.rows.some(r =>
        saved[r.id]?.mes !== r.text || saved[r.id]?.swipes?.length !== 1 ||
        saved[r.id].swipes[0] !== r.text || saved[r.id].swipe_id !== 0)) {
        fail('无法核实保存结果。');
      }
    }
  } catch {
    undo();
    fail('保存未确认，已尝试还原本次内存改动。请重新打开聊天核对，勿重复清理。');
  }
  // Update mounted messages only. Never remount an entire chat to refresh counters.
  let warn = false;
  try {
    const visible = new Set(Array.from(doc?.querySelectorAll('#chat .mes[mesid]') || [], el => Number(el.getAttribute('mesid'))));
    for (const r of plan.rows) {
      if (!visible.has(r.id)) continue;
      if (!sameChat(plan,context()) || plan.chat[r.id] !== r.msg) break;
      await host.updateSwipeCounter?.(r.id);
    }
    if (sameChat(plan,context()) && plan.rows.some(r=>r.id === plan.length-1)) {
      if (host.refreshActiveSwipeButtons) host.refreshActiveSwipeButtons([plan.length-1],false);
      else c.swipe?.refresh?.(false,false);
    }
  } catch { warn = true; }
  return {floors:plan.rows.length,count:plan.count,warn};
}

export function openSwipeManager({win,context,host,closed}) {
  const doc = win.document;
  const dialog = doc.createElement('dialog');
  dialog.style.maxWidth = 'min(94vw, 32rem)';
  dialog.style.maxHeight = '85dvh';
  dialog.style.overflowY = 'auto';
  dialog.className = 'popup';
  dialog.setAttribute('aria-label','重 Roll 管家');
  dialog.innerHTML = `
    <div class="flex-container flexFlowColumn" style="text-align:start;gap:8px">
      <strong class="standoutHeader">重 Roll 管家</strong>
      <div>只清理当前聊天里角色回复的其他版本。保留当前正文、对应的酒馆助手变量、楼层和隐藏状态。</div>
      <label class="checkbox_label"><input type="radio" name="ft-scope" value="manual" checked>指定楼层</label>
      <input class="text_pole" type="text" autocomplete="off" data-ids aria-label="指定楼层" placeholder="例如 #3, 8-12，楼层号从 0 开始">
      <label class="checkbox_label"><input type="radio" name="ft-scope" value="hidden">已隐藏的角色回复（不发送给 AI）</label>
      <small>隐藏按酒馆消息标记判断。折叠和滚出屏幕都不算隐藏。</small>
      <button type="button" class="menu_button" data-preview>预览清理范围</button>
      <div role="status" data-status></div>
      <div data-list style="white-space:pre-wrap;max-height:26vh;overflow:auto;overflow-wrap:anywhere"></div>
      <div data-confirm hidden>
        <strong>此操作不可逆。其他版本的正文和对应变量将一起删除，建议先导出聊天备份。</strong>
        <label class="checkbox_label"><input type="checkbox" data-consent>我已核对楼层，确认永久删除列出的其他版本</label>
        <button type="button" class="menu_button redWarningBG" data-commit disabled>永久清理</button>
      </div>
      <button type="button" class="menu_button" data-close>取消并关闭</button>
    </div>`;
  const el = q => dialog.querySelector(q);
  const input = el('[data-ids]'), go = el('[data-commit]'), consent = el('[data-consent]');
  const summary = el('[data-status]'), list = el('[data-list]'), cancel = el('[data-close]');
  const mode = () => el('input[name="ft-scope"]:checked').value;
  const fields = Array.from(dialog.querySelectorAll('input,button'));
  let plan, busy = false, disposed = false, unbind;
  function reset(message = '') {
    plan = null;
    list.textContent = '';
    summary.textContent = message;
    consent.checked = false;
    el('[data-confirm]').hidden = true;
    input.disabled = mode() === 'hidden';
    go.disabled = true;
  }
  function close() {
    if (disposed) return;
    disposed = true;
    plan = null;
    unbind?.();
    dialog.remove();
    closed?.();
  }
  dialog.addEventListener('cancel',e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('close',close);
  cancel.onclick = () => { if (!busy) close(); };
  for (const radio of dialog.querySelectorAll('input[type="radio"]')) radio.onchange = () => reset();
  input.oninput = () => reset();
  consent.onchange = () => { go.disabled = !plan || !consent.checked || busy; };
  el('[data-preview]').onclick = () => {
    if (busy) return;
    reset();
    try {
      const p = preview(context(),host,doc,mode(),input.value);
      const skip = p.skipped.length ? ` 跳过 ${p.skipped.length} 楼（无多版本、非角色回复或数据不完整）。` : '';
      summary.textContent = (p.count ? `本次涉及 ${p.rows.length} 楼，将永久删除 ${p.count} 个其他版本。` : '没有可清理的其他版本。') + skip;
      list.textContent = p.rows.map(r => `#${r.id}${r.hidden ? '（已隐藏）' : ''}　保留第 ${r.index + 1}/${r.versions.length} 版，删除 ${r.versions.length - 1} 版`).join('\n');
      if (p.mode === 'manual' && p.skipped.length) list.textContent += '\n跳过 #' + p.skipped.join('、#');
      if (!p.count) return;
      plan = p;
      plan.input = input.value;
      go.textContent = `永久删除 ${p.count} 个其他版本`;
      el('[data-confirm]').hidden = false;
    } catch (e) { reset(e.message); }
  };
  go.onclick = async () => {
    if (busy || !plan || !consent.checked) return;
    const target = plan;
    busy = true;
    fields.forEach(field => field.disabled = true);
    summary.textContent = '正在核对版本并保存，请勿切换聊天。';
    let message;
    try {
      const result = await commit(target, { context, host, doc, authorized:() => !disposed &&
        dialog.open && plan === target && consent.checked && target.input === input.value && target.mode === mode() });
      message = `已清理 ${result.floors} 楼的 ${result.count} 个其他版本。${result.warn ? '请重新打开聊天刷新计数。' : ''}`;
    } catch (e) { message = e.message || '未完成，请核对聊天。'; }
    finally {
      busy = false;
      fields.forEach(field => field.disabled = false);
      reset(message);
      cancel.textContent = '关闭';
    }
  };
  const c = context(), source = c?.eventSource, event = (c?.eventTypes ?? c?.event_types)?.CHAT_CHANGED;
  if (source?.on && event) {
    const invalidate = () => { if (!busy) close(); else plan = null; };
    const off = source.on(event,invalidate);
    unbind = typeof off === 'function' ? off : () => (source.off || source.removeListener)?.call(source,event,invalidate);
  }
  doc.body.append(dialog);
  try { dialog.showModal(); } catch (error) { close(); throw error; }
  return {close, dialog};
}
