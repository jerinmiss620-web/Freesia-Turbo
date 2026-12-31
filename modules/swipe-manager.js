// Inline in the performance pane. Only the final, explicit confirmation can call commit().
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

export const rollMarkup = `
            <div class="lt-box lt-butler-box lt-roll-box">
              <div class="lt-row">
                <span class="lt-section-label">重 Roll 执事（清理多余回复分支）</span>
                <button type="button" class="lt-btn primary" data-preview>预览清理范围</button>
              </div>
              <div class="lt-sub-status">用途：清理指定楼层或已隐藏楼层里没选中的重 Roll 候选回复（swipe 分支）及其旧变量，只保留当前正在使用的那一版。</div>
              <div class="lt-sub-status">作用：每次重 Roll 都会把旧分支和对应变量留在聊天文件里。清理不再需要的旧分支可减小聊天文件体积，减轻打开、切换与保存聊天时的读写、解析和内存负担，减少冗余堆积。</div>
              <div class="lt-row">
                <label class="lt-switch-label"><input type="radio" name="ft-scope" value="manual" checked>指定楼层</label>
                <input class="lt-input" data-ids aria-label="指定楼层" autocomplete="off" size="15" placeholder="例如 #3, 8-12">
                <label class="lt-switch-label"><input type="radio" name="ft-scope" value="hidden">已隐藏的角色回复</label>
              </div>
              <div class="lt-sub-status">范围说明：楼层从 #0 开始；「已隐藏的角色回复」指已对 AI 隐藏（不发给 AI）的楼层，仅折叠的不算。会保留当前版本对应的酒馆助手变量，并自动跳过单版本、非角色回复、含工具调用或数据不完整的楼层。</div>
              <div class="lt-sub-status" role="status" data-status hidden></div>
              <div class="lt-sub-status" data-list hidden></div>
              <div data-confirm hidden>
                <div class="lt-sub-status">此操作不可逆。其他版本和对应变量将永久删除，建议先导出聊天备份。</div>
                <div class="lt-row">
                  <label class="lt-switch-label"><input type="checkbox" data-consent>已核对楼层，确认永久删除其他版本</label>
                  <button type="button" class="lt-btn" data-commit disabled>永久清理</button>
                  <button type="button" class="lt-btn" data-cancel>取消</button>
                </div>
              </div>
            </div>`;

export function bindRollButler({box, context, loadHost}) {
  const doc = box.ownerDocument;
  const el = q => box.querySelector(q);
  const input = el('[data-ids]'), go = el('[data-commit]'), consent = el('[data-consent]');
  const summary = el('[data-status]'), list = el('[data-list]'), scan = el('[data-preview]');
  const mode = () => el('input[name="ft-scope"]:checked').value;
  const fields = Array.from(box.querySelectorAll('input,button'));
  let plan, host, busy = false, revision = 0, unbind;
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
    el('[data-confirm]').hidden = true;
    if (!busy) {
      input.disabled = mode() === 'hidden';
      scan.disabled = false;
    }
    go.disabled = true;
  }
  el('[data-cancel]').onclick = () => reset();
  for (const radio of box.querySelectorAll('input[type="radio"]')) radio.onchange = () => reset();
  input.oninput = () => reset();
  consent.onchange = () => { go.disabled = !plan || !consent.checked || busy; };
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
      const p = preview(live,host,doc,mode(),input.value);
      const skip = p.skipped.length ? ` 跳过 ${p.skipped.length} 楼（单版本、非角色回复或数据不完整）。` : '';
      summary.hidden = false;
      summary.textContent = (p.count ? `涉及 ${p.rows.length} 楼，将永久删除 ${p.count} 个其他版本。` : '没有可清理的其他版本。') + skip;
      const lines = p.rows.map(r => `#${r.id}${r.hidden ? '（已隐藏）' : ''} 保留第 ${r.index + 1}/${r.versions.length} 版，删除 ${r.versions.length - 1} 版`);
      if (p.mode === 'manual' && p.skipped.length) lines.push('跳过 #' + p.skipped.join('、#'));
      list.hidden = !lines.length;
      list.textContent = lines.join(' · ');
      if (!p.count) return;
      const source = live.eventSource, event = (live.eventTypes ?? live.event_types)?.CHAT_CHANGED;
      if (source?.on && event) {
        const invalidate = () => reset();
        const off = source.on(event,invalidate);
        unbind = typeof off === 'function' ? off : () => (source.off || source.removeListener)?.call(source,event,invalidate);
      }
      plan = p;
      plan.input = input.value;
      go.textContent = `永久删除 ${p.count} 个其他版本`;
      el('[data-confirm]').hidden = false;
    } catch (e) { if (stamp === revision) reset(e.message); }
    finally { if (stamp === revision) scan.disabled = false; }
  };
  go.onclick = async () => {
    if (busy || !plan || !consent.checked) return;
    const target = plan;
    busy = true;
    fields.forEach(field => field.disabled = true);
    summary.textContent = '正在核对版本并保存，请勿切换聊天。';
    let message;
    try {
      const result = await commit(target, { context, host, doc, authorized:() => box.isConnected &&
        plan === target && consent.checked && target.input === input.value && target.mode === mode() });
      message = `已清理 ${result.floors} 楼的 ${result.count} 个其他版本。${result.warn ? '请重新打开聊天刷新计数。' : ''}`;
    } catch (e) { message = e.message || '未完成，请核对聊天。'; }
    finally {
      busy = false;
      fields.forEach(field => field.disabled = false);
      reset(message);
    }
  };
  return () => reset();
}
