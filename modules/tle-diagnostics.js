import { SCENES, round, versionSnapshot, startupReport, runtimeReport, summarize, compareGroups } from "./tle-report.js";
import { startProbe } from "./tle-probe.js";
import { generationConsistency, quality } from "./tle-metrics.js";
import { buildTimeline, reportSections } from "./tle-analysis.js";

const ARM = "freesia.tle.next.v1", HISTORY = "freesia.tle.history.v1";
const CORE = "__TAVERN_LAYOUT_ENGINE_V02__";
const isStartup = scene => scene==="reload" || scene==="enable";
const ms = n => Number.isFinite(n) ? n+" ms" : "—";
const canControl = scene=>["daily","idle","scroll","chat","generation"].includes(scene);
const messages = {
  "tle-present":"检测到 TLE 实例或界面", "incomplete-generation":"未观察到生成结束",
  "no-core":"未检测到 Core", "not-ready":"Core 未就绪", "inactive-package":"有功能包异常",
  "unknown-packages":"功能包状态未知", "host-change":"版本、开关或实例发生变化",
  hidden:"页面进入后台", short:"提前结束", timeout:"等待超时", incomplete:"启动阶段不全",
  "no-signal":"未观察到对应操作", "external-sampler":"TLE 正在独立采样", "sampler-lost":"采样已被其他操作结束",
  "not-idle":"静置期间有操作", "unsettled":"未观察到面板状态变化", "no-probe":"当前环境无可用的长任务或长帧数据",
};
const labels = issues => issues.map(k=>messages[k]||k).join("、");
function contextState(win,context,settings,version) {
  const nav=win.navigator;
  const ua=nav.userAgent || "";
  const ctx=context();
  const chat=ctx?.chat;
  const stVersion=String(ctx?.version || win.SillyTavern?.version || "").match(/\b\d+\.\d+\.\d+\b/)?.[0] || null;
  return {
    turbo:version, stVersion, platform:win.__TAURITAVERN__ ? "TT" : "ST / web",
    browser:ua.match(/(?:Chrome|Firefox|Edg|Version)\/\d+/)?.[0] || "unknown",
    os:ua.match(/Windows|Android|iPhone|iPad|Macintosh|Linux/)?.[0] || "unknown",
    width:win.innerWidth,height:win.innerHeight,dpr:round(win.devicePixelRatio),
    floors:Array.isArray(chat) ? chat.length : null,
    mounted:win.document.getElementById("chat")?.childElementCount ?? null,
    boosts:settings(),
  };
}
function sceneChecks(scene,events) {
  const {counts:c,actions,scrollEvents,inputs}=events;
  if (isStartup(scene) || scene==="daily") return [];
  if (scene==="idle") return (actions.length || scrollEvents || inputs || Object.keys(c).length) ? ["not-idle"] : [];
  if (scene==="scroll") return scrollEvents ? [] : ["no-signal"];
  if (scene==="chat") return c.CHAT_CHANGED ? [] : ["no-signal"];
  if (scene==="generation") {
    if (!c.GENERATION_STARTED && !c.STREAM_TOKEN_RECEIVED) return ["no-signal"];
    if (!events.generation || events.generation.incomplete || !events.generation.started) return ["incomplete-generation"];
    return [];
  }
  const seen=actions.filter(a=>a.kind===scene);
  if (!seen.length) return ["no-signal"];
  return seen.some(a=>a.state==="timeout" || a.state==="pending") ? ["unsettled"] : [];
}

export function createTleDiagnostics({win,context,live,own,settings,version,busy,minimize,changed}) {
  let root=null, session=null, armed=false, destroyed=false, rows=null, saved=true;
  let status="按场景记录，结束后在此查看。仅在本标签页保存最近 30 次摘要。";
  const now = () => win.performance.now();
  const $ = name => root.querySelector("[data-lab="+name+"]");
  function hasTle() {
    const core=win[CORE];
    return (core && core.state?.destroyed!==true) ||
      [win.__TLE_REMOTE_LOADER_TEST_V1__,win.__TLE_REMOTE_LOADER_STABLE_V1__].some(loader=>
        loader?.diagnostics?.activeVersion && !loader.diagnostics.destroyed) ||
      !!win.document.querySelector('[data-tle-runtime-root="3"], #tle-nav-entry, #tle-mobile-hamburger');
  }
  function history() {
    if (rows) return rows;
    try {
      const data=JSON.parse(win.sessionStorage.getItem(HISTORY) || "[]");
      if (Array.isArray(data) && data.every(x=>x?.summary && Array.isArray(x.summary.issues) &&
          Object.hasOwn(SCENES,x.summary.scene) && Array.isArray(JSON.parse(x.summary.group)))) {
        return rows=data.slice(-30);
      }
    } catch {}
    return rows=[];
  }
  function persist() {
    // Limit stored details by size. Keep at least the latest full report in memory.
    let bytes=0;
    for (let i=rows.length-1;i>=0;i--) {
      if (!rows[i].detail) continue;
      bytes+=JSON.stringify(rows[i].detail).length*2;
      if (i<rows.length-1 && bytes>1500000) delete rows[i].detail;
    }
    try { win.sessionStorage.setItem(HISTORY,JSON.stringify(rows)); saved=true; }
    catch { saved=false; }
  }
  function bundle() {
    const records=history(), summaries=records.map(r=>r.summary);
    return {format:"Freesia Turbo / TLE",schemaVersion:2,turboVersion:version,
      generatedAt:new Date().toISOString(), summaries, groups:compareGroups(summaries),
      reports:records.map(r=>r.detail).filter(Boolean),
      notes:[
        "page 是本页观测，runtime 是 TLE 独立计时。两组、嵌套阶段、长任务和长帧可能重叠，均不可相加。",
        "启动阶段以 startSource 为准。页面观测仅从 Turbo 介入开始，结束时可能含后台更新。未测到启用前时间。",
        "actions 记录点击到状态变化或回调帧的近似耗时。导航为展开标记，不能证明像素已绘制或内容加载完成。",
        "事件时间为本次采样相对时间。CHAT_CHANGED 为收到通知的时刻。Event Timing 仅记录浏览器提供的慢事件。",
        "每类页面明细最多 64 条，长帧每条最多 6 个脚本。Core 排行最多 100 条、函数 80 条、任务 60 条。未识别来源不能算作 TLE。",
        "分组只按可观测条件。排除有提示的轮次，少于 20 个有效值省略 P95。缓存模式只反映功能包恢复路径。",
      ]};
  }
  function download() {
    const url=win.URL.createObjectURL(new win.Blob([JSON.stringify(bundle(),null,2)],{type:"application/json"}));
    const a=win.document.createElement("a");
    a.href=url;
    a.download="Freesia-Turbo-TLE-"+Date.now()+".json";
    a.click();
    win.setTimeout(()=>win.URL.revokeObjectURL(url),2000);
  }
  function update(message) {
    if (message) status=message;
    if (root) render();
    changed();
  }
  function arm() {
    try {
      if (armed) win.sessionStorage.removeItem(ARM);
      else win.sessionStorage.setItem(ARM,String(Date.now()+600000));
      armed=!armed;
      update(armed ? "已预约。请在 10 分钟内刷新本标签页一次，自动保存启动记录。" : "已取消下次刷新记录。");
    } catch { update("浏览器禁止本标签页存储，无法预约。可使用重新启用记录。"); }
  }
  function boot() {
    try {
      const until=Number(win.sessionStorage.getItem(ARM));
      if (!until) return;
      win.sessionStorage.removeItem(ARM);
      if (until>Date.now() && until<=Date.now()+600000) begin("reload",45);
    } catch { /* disabled storage must not block the extension */ }
  }
  function attachSampler(s) {
    const sampler=s.core?.performanceSampler;
    if (!sampler?.start || !sampler.stop || !sampler.snapshot) return;
    try {
      if (sampler.snapshot()?.active!==false) { s.issues.push("external-sampler"); return; }
      const beforeStart=now();
      const started=sampler.start();
      s.coreClock={offsetMs:beforeStart-s.start,uncertaintyMs:now()-beforeStart};
      if (started?.active && started.startedAt) {
        s.sampler=sampler;
        s.startedAt=started.startedAt;
      }
    } catch { s.issues.push("sampler-lost"); }
  }
  function releaseSampler(s) {
    if (!s.sampler) return null;
    try {
      const snap=s.sampler.snapshot();
      if (snap?.active && snap.startedAt===s.startedAt) return s.sampler.stop();
    } catch {}
    s.issues.push("sampler-lost");
    return null;
  }
  function finish(reason="timer") {
    const s=session;
    if (!s) return;
    session=null;
    win.clearTimeout(s.timer);
    win.clearTimeout(s.poll);
    win.removeEventListener("pagehide",s.exit);
    const end=now();
    const measured=s.freeze?.(end);
    const raw=releaseSampler(s);
    if (reason==="discard" || destroyed) {
      if (!destroyed) update("采样已中止。");
      return;
    }
    if (!measured) { update("已取消本轮采样。"); return; }
    try {
      const {page,events}=measured;
      const {scene,issues}=s, startup=isStartup(scene);
      const current=win[CORE];
      const after=versionSnapshot(live());
      const envAfter=contextState(win,context,settings,version);
      const runtime=runtimeReport(raw);
      // Heavy host diagnostics must run only after all measurement windows have closed.
      let trace=null;
      if (startup && current && current===s.observed && current.state?.ready===true) {
        try { trace=startupReport(current.diagnostics?.collectReport?.()?.startupPerformance); } catch {}
      }
      if (s.control) {
        if (hasTle() || current!==s.core) issues.push("tle-present");
      } else if (after.health!=="ready") issues.push(after.health);
      if (page.hidden) issues.push("hidden");
      if (reason==="manual") issues.push("short");
      if (reason==="timeout") issues.push("timeout");
      if (!page.longtask && !page.longFrame) issues.push("no-probe");
      if (startup && (!trace || trace.coreVersion!==after.version || trace.startSource!=="loader.diagnostics.startedAt" ||
          trace.loaderCompletionStatus!=="success" || trace.totalToCoreReadyMs==null ||
          trace.loaderStartupTotalMs==null || trace.possiblyTruncated)) issues.push("incomplete");
      if (!startup && (s.core!==current || JSON.stringify(s.before)!==JSON.stringify(after) ||
          JSON.stringify(s.env.boosts)!==JSON.stringify(envAfter.boosts))) issues.push("host-change");
      issues.push(...sceneChecks(scene,events));
      const run={id:new Date(s.epoch).toISOString(),scene,control:s.control,requestedSeconds:s.seconds,
        durationMs:round(end-s.start),environment:startup ? envAfter : s.env,
        before:s.before, after, endFloors:envAfter.floors,endMounted:envAfter.mounted,
        page, events, startup:trace, runtime, issues,
        browserStartEpochMs:round(win.performance.timeOrigin+s.start),
        coreObservedMs:s.observedMs??null, samplerStartedAt:s.startedAt??null,coreClock:s.coreClock??null,
        loaderStartEpochMs:Number.isFinite(s.loaderEpoch) ? s.loaderEpoch : null,
      };
      run.schemaVersion=2;
      run.generationConsistency=generationConsistency(events.counts,runtime?.generation);
      if (run.generationConsistency.status==="mismatch") issues.push("generation-mismatch");
      if (events.generation?.dropped || page.interaction?.overflowEvents) issues.push("detail-overflow");
      run.quality=quality(run);
      run.timeline=buildTimeline(run);
      run.sections=reportSections(run);
      const summary=summarize(run);
      history().push({summary,detail:run});
      rows=rows.slice(-30);
      persist();
      update(SCENES[scene]+"已记录。"+(issues.length ? "仅供排查，"+labels(issues) : "可在下方查看或导出。"));
    } catch { update("本次报告生成失败，采样已停止。"); }
  }
  function waitForCore(s) {
    if (session!==s) return;
    const core=win[CORE];
    if (core && (s.scene==="reload" || core!==s.core) && core.state?.ready===true && !core.state.destroyed) {
      if (s.observed!==core) {
        s.observed=core;
        s.observedMs=round(now()-s.start);
        s.seen=now();
        const loader=[win.__TLE_REMOTE_LOADER_TEST_V1__,win.__TLE_REMOTE_LOADER_STABLE_V1__]
          .find(x=>x?.diagnostics && !x.diagnostics.destroyed);
        s.loaderEpoch=Date.parse(loader?.diagnostics?.startedAt);
        s.loaderDone=!loader?.ready;
        if (!s.loaderDone) {
          const done=()=>{ if (session===s && s.observed===core) s.loaderDone=true; };
          Promise.resolve(loader.ready).then(done,done);
        }
      }
      if (s.loaderDone && now()-s.seen>=1200) { finish("complete"); return; }
    }
    s.poll=win.setTimeout(()=>waitForCore(s),100);
  }
  function begin(scene,seconds) {
    if (destroyed || session || !Object.hasOwn(SCENES,scene)) return;
    if (busy()) { update("请先结束「测速归因」里的计时，避免两次采样互相干扰。"); return; }
    const startup=isStartup(scene);
    const control=canControl(scene) && !!root && $("control").checked===true;
    if (control && hasTle()) {
      update("当前仍有 TLE 实例或界面，请先关闭 TLE，或取消勾选关闭对照。");
      return;
    }
    const s=session={scene,control,seconds,issues:[],exit:()=>finish("discard"), core:win[CORE]};
    win.addEventListener("pagehide",s.exit,{once:true});
    const start=()=>{
      if (session!==s) return;
      try {
        if (!startup) {
          s.core=win[CORE];
          s.before=versionSnapshot(live());
          s.env=contextState(win,context,settings,version);
        }
        s.epoch=Date.now();
        s.start=now();
        s.freeze=startProbe({win,context,own,start:s.start,daily:!startup});
        if (!startup && !control) attachSampler(s);
        if (control && hasTle()) s.issues.push("tle-present");
        s.timer=win.setTimeout(()=>finish(startup?"timeout":"timer"),seconds*1000);
        if (startup) waitForCore(s);
      } catch { finish("discard"); update("当前环境无法开启采样，已清理监听。"); }
    };
    update(startup ? (scene==="reload" ? "正在记录本次刷新，最长 45 秒。" : "等待新实例就绪，最长 45 秒。请在酒馆助手中重新启用 TLE。") :
      SCENES[scene]+"采样中，"+seconds+" 秒后自动停止。");
    if (scene!=="reload") minimize();
    if (startup) start();
    else s.timer=win.setTimeout(start,350);
  }
  function render() {
    const running=!!session;
    const records=history(), latest=records.at(-1)?.detail;
    $("scene").disabled=running;
    $("length").disabled=running;
    $("control").disabled=running || !canControl($("scene").value);
    $("start").disabled=running || armed;
    $("reload").disabled=running;
    $("reload").textContent=armed?"取消预约":"记录下次刷新";
    $("enable").disabled=running || armed;
    $("stop").hidden=!running;
    $("download").disabled=running || !records.length;
    $("clear").disabled=running || !records.length;
    $("status").textContent=status+(saved?"":" 存储空间不足，请在刷新前导出。");
    $("count").textContent=records.length+" 轮";
    $("count").title="本标签保留最近 30 轮摘要，明细按容量滚动淘汰。请及时导出。";
    $("results").replaceChildren();
    if (!records.length) return;
    const retained=records.filter(r=>r.detail).length;
    if (retained<records.length) $("count").textContent=records.length+" 轮 · "+retained+" 份明细";
    const line=(parent,str)=>{
      const el=win.document.createElement("div");
      el.textContent=str;
      parent.append(el);
    };
    const block=(title,open=false)=>{
      const el=win.document.createElement("details");
      el.open=open;
      const head=win.document.createElement("summary");
      head.textContent=title;
      el.append(head);
      $("results").append(el);
      return el;
    };
    if (latest) {
      const {page:p,events:e,runtime:r,startup:t,after,scene}=latest;
      const main=block("最近一次 · "+SCENES[scene]+" · "+(latest.control ? "关闭对照" : after.version || "版本未知"),true);
      if (latest.issues.length) line(main,"未纳入统计 · "+labels(latest.issues));
      if (t) {
        line(main,"Loader → Core 入口 "+ms(t.loaderToCoreEntryMs)+" · Core 就绪累计 "+ms(t.totalToCoreReadyMs));
        line(main,"恢复 "+ms(t.restoreMs)+" · 让出等待 "+ms(t.yieldWaitMs)+" · 后台检查 "+ms(t.backgroundMs));
        line(main,"初始化靠前 · "+t.packages.slice(0,4).map(x=>x.packageId+" "+ms(x.initMs)).join(" / "));
      }
      const summary=v=>v ? v.count+" 次，最长 "+ms(v.maxMs) : "不可用";
      line(main,"页面长任务 "+summary(p.longtask)+" · 长帧 "+summary(p.longFrame));
      if (!isStartup(scene)) {
        line(main,"最长帧间隔 "+ms(p.maxFrameGapMs)+" · 聊天滚动 "+e.scrollEvents+" 次 · 流式事件 "+(e.counts.STREAM_TOKEN_RECEIVED||0)+" 次");
        if (!r && !latest.control) line(main,"本轮仅有页面观测，未获得独立的 TLE 内部报告。");
        if (e.actions.length) {
          const a=block("操作时间线 · "+e.actions.length);
          for (const x of e.actions) {
            const state=({open:"展开",closed:"收起",event:"",timeout:"超时",pending:"未完成"})[x.state];
            line(a,"+"+ms(x.offsetMs)+" · "+(SCENES[x.kind] || x.kind)+" "+state+" · 下一帧 "+ms(x.nextFrameMs)+" · 状态变化 "+ms(x.transitionMs)+(x.panelEnd==="quiet"?" · 最后变动 "+ms(x.lastPanelChangeMs):""));
          }
        }
        if (r) {
          const b=block("TLE 回调与长帧归属");
          for (const [title,rank] of [["同步操作",r.synchronous],["观察器",r.observers],["长帧中已验证的模块",r.attribution.verifiedModules]]) {
            line(b,title+(rank.length?"":" · 未观察到"));
            for (const x of rank.slice(0,6)) line(b,(x.moduleId||x.label)+" · "+x.calls+" 次 · "+ms(x.totalDurationMs));
          }
        }
      }
    }
    const groups=compareGroups(records.map(x=>x.summary));
    const box=block("分组对照 · "+groups.length+" 组");
    line(box,"同场景、版本与采样条件分组。仅列中位数，异常或提前结束的记录只保留明细。");
    for (const g of groups.reverse()) {
      const m=g.stats;
      line(box,SCENES[g.scene]+" · "+(g.version||"版本未知")+" · "+g.ids.length+" 轮 · "+g.conditions[1]+" 秒 · "+(g.conditions[2]?.floors??"—")+" 楼");
      if (m.coreReadyMs) line(box,"就绪 "+ms(m.coreReadyMs.median)+" · 恢复 "+ms(m.restoreMs?.median));
      if (m.panelMedianMs) line(box,"展开 "+ms(m.panelMedianMs.median));
      line(box,"每秒长任务 "+ms(m.longTaskMsPerSec?.median)+" · 最长帧 "+ms(m.maxLongFrameMs?.median));
    }
  }
  function mount(node) {
    root=node;
    root.innerHTML=`
      <style>
        .lt-lab {min-width:0;overflow-wrap:anywhere}
        .lt-lab select {max-width:100%;min-width:0;flex:1 1 88px}
        .lt-lab select[data-lab=scene] {flex-basis:132px}
        .lt-lab [data-lab=results]:empty {display:none}
        .lt-lab button.lt-btn {white-space:nowrap}
        .lt-lab button[hidden] {display:none}
        .lt-lab summary {cursor:pointer;font-weight:600;padding:5px 0}
        .lt-lab details div {padding:2px 0}
        .lt-lab [data-lab=results] {max-height:38vh;overflow:auto;line-height:1.55;font-variant-numeric:tabular-nums}
      </style>
      <div class="lt-row"><span class="lt-section-label">TLE 专项诊断</span><span data-lab="count"></span></div>
      <div class="lt-row">
        <select data-lab="scene" aria-label="使用场景"></select>
        <select data-lab="length" aria-label="采样时长">
          <option value="15">15 秒</option><option value="30" selected>30 秒</option>
          <option value="60">1 分钟</option><option value="180">3 分钟</option>
        </select>
        <button class="lt-btn primary" data-lab="start" type="button">开始采样</button>
        <button class="lt-btn danger" data-lab="stop" type="button">停止</button>
      </div>
      <label style="display:flex;align-items:center;gap:5px"><input data-lab="control" type="checkbox">已手动关闭 TLE，记录酒馆对照组</label>
      <div class="lt-sub-status">选择场景后照常操作，静置时请勿操作。对照组仅限前五项，插件不会开关 TLE。可在最小化胶囊上停止。</div>
      <div class="lt-row">
        <button class="lt-btn" data-lab="reload" type="button">记录下次刷新</button>
        <button class="lt-btn" data-lab="enable" type="button">记录重新启用</button>
      </div>
      <div class="lt-sub-status" role="status" data-lab="status"></div>
      <div data-lab="results"></div>
      <div class="lt-row">
        <button class="lt-btn primary" data-lab="download" type="button">导出专项 JSON</button>
        <button class="lt-btn" data-lab="clear" type="button">清空专项记录</button>
      </div>`;
    for (const [id,label] of Object.entries(SCENES)) {
      if (!isStartup(id)) $("scene").add(new win.Option(label,id));
    }
    $("scene").onchange=()=>{
      if (!canControl($("scene").value)) $("control").checked=false;
      $("control").disabled=!canControl($("scene").value);
    };
    $("start").onclick=()=>begin($("scene").value,Number($("length").value));
    $("reload").onclick=arm;
    $("enable").onclick=()=>begin("enable",45);
    $("stop").onclick=()=>finish("manual");
    $("download").onclick=download;
    $("clear").onclick=()=>{
      if (!win.confirm("清空此标签页的所有 TLE 专项记录？")) return;
      rows=[];
      persist();
      update("已清空专项记录。");
    };
    render();
  }
  return {
    boot,mount,active:()=>!!session,stop:()=>finish("manual"),
    label:()=>session ? "TLE · "+SCENES[session.scene]+" · "+session.seconds+" 秒" : "",
    destroy(){destroyed=true;finish("discard");root=null;},
  };
}
