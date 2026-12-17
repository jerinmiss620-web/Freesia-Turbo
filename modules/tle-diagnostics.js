import {createGuide,hints,panels,timed,controls,standard,comparisonStages,comparisonCohorts,verifyComparisonCohort} from "./tle-guide.js";
import {chatSnapshot} from "./tle-chat.js";
import { SCENES, round, versionSnapshot, startupReport, runtimeReport, summarize, compareGroups, compareVariants, compareCohorts } from "./tle-report.js";
import { startProbe } from "./tle-probe.js";
import { startLifecycleProbe } from "./tle-lifecycle-probe.js";
import { generationConsistency, quality } from "./tle-metrics.js";
import { buildTimeline, reportSections } from "./tle-analysis.js";
import { environmentSnapshot } from "./tle-environment.js";
import { readReportBundle } from "./tle-schema.js";
import { behaviorStages,isBehavior,isFloorBehavior,behaviorSelection,floorPreflight,createBehaviorGuide } from "./tle-behavior-guide.js";

const ARM = "freesia.tle.next.v1", HISTORY = "freesia.tle.history.v1", WIZARD = "freesia.tle.wizard.v1";
const CORE = "__TAVERN_LAYOUT_ENGINE_V02__";
const isStartup = scene => scene==="reload" || scene==="enable";
const ms = n => Number.isFinite(n) ? round(n)+" ms" : "—";
const canControl=scene=>controls.has(scene) || scene==="reload";
const messages = {
  "wrong-workload":"未确认目标楼层", "changed-target":"目标聊天被切换或规模变化", "missing-trigger":"未捕获点击或回车起点",
  "no-quiet-observer":"缺少聊天 DOM 稳定信号", "unstable-chat":"聊天未稳定或规模不确定", "insufficient-actions":"有效操作次数不足",
  "no-host-ready":"未接入酒馆 APP_READY", "skipped":"已跳过", "no-window":"未获得有效时间窗口",
  "missing-cache":"未选择缓存条件", "missing-virtualization":"虚拟化状态未知","changed-virtualization":"虚拟化开关发生变化",
  "missing-host-version":"宿主版本未知","missing-tle-version":"TLE 版本或通道不完整","missing-chat-size":"聊天规模未知",
  "missing-device-id":"未填设备代号","missing-workload-id":"未填任务代号","missing-resource-scale":"未选资源规模",
  "lifecycle-probe-enabled":"生命周期深度归因单独统计，不参加常规对照",
  "mixed-workload":"混入其他聊天操作","insufficient-scroll":"连续滚动不足","missing-window":"缺少有效窗口","changed-chat-size":"聊天规模变化",
  "probe-failed":"部分探针采集失败", "legacy-schema":"旧版报告，保留原始口径",
  "generation-mismatch":"Host 与 Core 生成统计不一致", "detail-overflow":"明细或交互身份超出容量",
  "tle-present":"检测到 TLE 实例或界面", "comparison-mismatch":"当前环境与目标对照组不符，样本不参与三组比较", "incomplete-generation":"未观察到生成结束",
  "no-core":"未检测到 Core", "not-ready":"Core 未就绪", "inactive-package":"有功能包异常",
  "unknown-packages":"功能包状态未知", "host-change":"版本、开关或实例发生变化",
  "pending-optional":"已启用可选功能包尚未就绪", "optional-timeout":"可选功能包未在采样期限内完成",
  "missing-build-identity":"候选构建身份不完整",
  hidden:"页面进入后台", short:"提前结束", timeout:"等待超时", incomplete:"启动阶段不全",
  "no-signal":"未观察到对应操作", "external-sampler":"TLE 正在独立采样", "sampler-lost":"采样已被其他操作结束",
  "not-idle":"静置期间有操作", "unsettled":"未观察到面板状态变化", "no-probe":"当前环境无可用的长任务或长帧数据",
};
const labels = issues => issues.map(k=>messages[k]||k).join("、");
function contextState(win,context,settings,version,workload) {
  return environmentSnapshot(win,context(),settings(),version,workload);
}
function sceneChecks(scene,events) {
  const {counts:c,actions,scrollEvents,inputs}=events;
  if (isStartup(scene) || isBehavior(scene) || scene==="daily" || scene==="longevity") return [];
  if (scene==="idle") return (actions.length || scrollEvents || inputs || Object.keys(c).length) ? ["not-idle"] : [];
  if (scene==="scroll") return scrollEvents ? [] : ["no-signal"];
  if (scene==="chat" || scene==="roundtrip") return c.CHAT_CHANGED ? [] : ["no-signal"];
  if (scene==="generation") {
    if (!events.generation?.started && !c.STREAM_TOKEN_RECEIVED) return ["no-signal"];
    if (!events.generation || events.generation.incomplete || !events.generation.started) return ["incomplete-generation"];
    return [];
  }
  // The guide validates scoped resource operations independently of the
  // bounded action list. Scroll and change need not have an opening click.
  if(scene==="characters" || scene==="worldbooks") return [];
  const seen=actions.filter(a=>a.kind===scene);
  if (!seen.length) return ["no-signal"];
  return seen.some(a=>a.state==="timeout" || a.state==="pending") ? ["unsettled"] : [];
}

export function createTleDiagnostics({win,context,live,own,settings,version,busy,minimize,changed,virtual}) {
  let root=null, session=null, armed=false, destroyed=false, rows=null, saved=true;
  const downloads=new Map();
  let status="按场景记录，结束后在此查看。仅在本标签页保存最近 30 次摘要。";
  const now = () => win.performance.now();
  const $ = name => root.querySelector("[data-lab="+name+"]");
  function hasTle() {
    const core=win[CORE];
    return !!win.__TLE_REMOTE_BOOTSTRAP_V1__ ||
      (core && core.state?.destroyed!==true) ||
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
        return rows=data.slice(-30).map(row=>{
          if(row.detail?.schemaVersion===2 && row.detail.guide) return row;
          if(!row.detail && JSON.parse(row.summary.group)[2]?.protocol==="guided-v1") return row;
          return {...row,summary:{...row.summary,comparisonEligible:false,
            issues:[...new Set([...row.summary.issues,"legacy-schema"])]}};
        });
      }
    } catch {}
    return rows=[];
  }
  function persist() {
    // Limit stored details by size. Keep at least the latest full report in memory.
    const stored=rows.map(x=>({...x}));
    let bytes=0;
    for (let i=rows.length-1;i>=0;i--) {
      if (!rows[i].detail) continue;
      bytes+=JSON.stringify(rows[i].detail).length*2;
      if (i<rows.length-1 && bytes>1500000) delete stored[i].detail;
      if(i<rows.length-1 && bytes>8000000) delete rows[i].detail;
    }
    try { win.sessionStorage.setItem(HISTORY,JSON.stringify(stored)); saved=true; }
    catch { saved=false; }
  }
  function bundle() {
    const records=history(), summaries=records.map(r=>r.summary);
    return {format:"Freesia Turbo / TLE",schemaVersion:2,turboVersion:version,
      generatedAt:new Date().toISOString(), summaries, groups:compareGroups(summaries),
      cohortComparisons:compareCohorts(summaries),
      comparisons:Object.fromEntries(["version","settings","modules","virtualization","control"].map(d=>[d,compareVariants(summaries,d)])),
      reports:records.map(r=>r.detail).filter(Boolean),
      notes:[
        "guide.windows 是有效窗口。原始 page 和 runtime 含等待。事件场景对照只按窗口内开始的任务统计，明细截断时相应指标为空。",
        "聊天总数只按可确认的宿主 Context 记录，挂载数仅含 #chat 直接消息节点。第二帧和 DOM 静默不代表数据加载完成。",
        "page 是本页观测，runtime 是 TLE 独立计时。两组、嵌套阶段、长任务和长帧可能重叠，均不可相加。",
        "启动阶段以 startSource 为准。页面观测仅从 Turbo 介入开始，结束时可能含后台更新。未测到启用前时间。",
        "actions 分别记录可见、后续帧、DOM 变化、静默和关闭。dataReady 未接入时为空，DOM 静默不代表数据完成。",
        "事件时间为本次采样相对时间。CHAT_CHANGED 为收到通知的时刻。Event Timing 仅记录浏览器提供的慢事件。",
        "页面明细有界 Top-K，保留最慢、阻塞、强制布局及首尾；累计统计独立保留。Core 侧已丢弃的数据不能恢复。未知来源不归 TLE。",
        "page.lifecycle 仅覆盖主动窗口内的注册与取消，不是历史实例清单或回调计时；开启后不参加常规性能对照。",
        "分组只按可观测条件。排除有提示的轮次，少于 20 个有效值省略 P95。缓存模式只反映功能包恢复路径。",
      ]};
  }
  function download() {
    const url=win.URL.createObjectURL(new win.Blob([JSON.stringify(bundle(),null,2)],{type:"application/json"}));
    const a=win.document.createElement("a");
    a.href=url;
    a.download="Freesia-Turbo-TLE-"+Date.now()+".json";
    a.click();
    const timer=win.setTimeout(()=>{win.URL.revokeObjectURL(url);downloads.delete(url);},2000);
    downloads.set(url,timer);
  }
  let lastPillLabel=null;
  function update(message) {
    if (message) status=message;
    if (root) render();
    lastPillLabel=pillLabel();
    changed();
  }
  let wizard=null, lastRun=null, feedback="", reservation=null, armTimer=null;
  const currentCohort=()=>{
    if(wizard?.mode!=="comparison") return null;
    const cohort=comparisonCohorts[wizard.cohortIndex];
    if(!cohort) return null;
    const locked=wizard.coreLocks?.[cohort.id];
    return locked?{...cohort,expectedCoreVersion:locked,label:(cohort.expectedChannel==="stable"?"Stable ":"Test ")+locked}:cohort;
  };
  const stageList=()=>wizard?(wizard.mode==="comparison"?comparisonStages:wizard.mode==="behavior"?behaviorStages:standard(wizard.control)):[];
  const stage=()=>wizard&&!wizard.awaitingCohort?stageList()[wizard.index]||null:null;
  const prefix=()=>{
    if(wizard?.mode==="comparison") {
      const cohort=currentCohort();
      return "对照 "+(wizard.cohortIndex+1)+"/3 · "+(cohort?.label||"未知组")+" · "+
        (wizard.awaitingCohort?"等待切换":"步骤 "+(wizard.index+1)+"/"+stageList().length)+" · ";
    }
    return wizard?(wizard.mode==="behavior"?"功能专项 ":"标准 ")+(wizard.index+1)+"/"+stageList().length+" · ":"";
  };
  function saveWizard() {
    try {
      if(wizard?.mode==="comparison")
        win.sessionStorage.setItem(WIZARD,JSON.stringify({...wizard,updatedAt:Date.now()}));
      else win.sessionStorage.removeItem(WIZARD);
    } catch { saved=false; }
  }
  function pillLabel() {
    if(armed) return prefix()+"请在 "+Math.max(0,Math.ceil((reservation.until-Date.now())/1000))+" 秒内刷新本标签页";
    if(!session) return feedback;
    const s=session;
    return prefix()+(s.guide?.label() || "准备采样，请稍候");
  }
  function refreshPill() {
    const label=pillLabel();
    if(label===lastPillLabel) return;
    lastPillLabel=label;
    const statusLabel=label+(saved?"":" 存储空间不足，请在刷新前导出。");
    if(root && (session||armed) && $("status").textContent!==statusLabel) $("status").textContent=statusLabel;
    changed();
  }
  function cancelArm() {
    win.clearTimeout(armTimer);
    try { win.sessionStorage.removeItem(ARM); } catch {}
    armed=false;reservation=null;
  }
  function arm() {
    if(armed) {cancelArm();update("已取消预约。");return;}
    if(busy() || session) {update("请先结束当前采样。");return;}
    const cohort=currentCohort();
    const options={workload:wizard?.workload||readWorkload(),
      control:cohort?.control??wizard?.control??!!$("control").checked};
    if(wizard?.mode==="comparison" && !cohortPreflight(cohort,"reload")) return;
    if(options.control && hasTle() && wizard?.mode!=="comparison") {
      update("单组纯酒馆基线要求先关闭 TLE（包括 Loader），请关闭后重试。");return;
    }
    try {
      reservation={until:Date.now()+600000,workload:options.workload,control:options.control,wizard};
      win.sessionStorage.setItem(ARM,JSON.stringify(reservation));
      saveWizard();
    } catch { update("无法写入本标签页，请检查存储空间或跳过刷新。");return; }
    armed=true;feedback="";
    update("已预约，请刷新本标签页一次。");minimize();
    function tick() {
      if(!armed || destroyed) return;
      try {if(!win.sessionStorage.getItem(ARM)) {armed=false;return;}} catch {cancelArm();update("预约已失效。");return;}
      if(Date.now()>=reservation.until) {
        cancelArm();feedback="预约超时 · 展开重试";update(feedback);return;
      }
      refreshPill();armTimer=win.setTimeout(tick,1000);
    }
    tick();
  }
  function boot() {
    try {
      const value=JSON.parse(win.sessionStorage.getItem(ARM)||"null");
      const until=typeof value==="number" ? value : value?.until;
      if (until) {
        win.sessionStorage.removeItem(ARM);
        if (until>Date.now() && until<=Date.now()+600000) {
          if(value.wizard?.workload && (value.wizard.mode==="comparison" || value.wizard.index===0))
            wizard=value.wizard;
          begin("reload",45,value?.workload||{},currentCohort()?.control??!!value?.control);
          return;
        }
      }
      const savedWizard=JSON.parse(win.sessionStorage.getItem(WIZARD)||"null");
      if(savedWizard?.mode==="comparison" && savedWizard.workload &&
         Date.now()-(savedWizard.updatedAt||Date.now())<6*60*60*1000) wizard=savedWizard;
      else if(savedWizard) win.sessionStorage.removeItem(WIZARD);
    } catch { /* disabled storage must not block the extension */ }
  }
  function restoreInputs(workload,control) {
    if(!root || !workload) return;
    for(const [field,key] of Object.entries({device:"deviceId",workload:"taskId",scale:"resourceScale",cache:"cache",target:"targetFloors"}))
      if(workload[key]!=null) $(field).value=workload[key];
    $("control").checked=control;
  }
  function cohortPreflight(cohort,scene) {
    if(!cohort) return true;
    if(cohort.control) {
      if(scene!=="reload" && hasTle()) {
        update("纯酒馆 ST 组运行期间检测到 TLE 残留，请关闭 Bootstrap、Loader 和 Core 后重试。");
        return false;
      }
      return true;
    }
    const snapshot=versionSnapshot(live());
    const channel=String(snapshot.channel||"").toLowerCase();
    if(!hasTle()) {update("请先手动启用 "+cohort.label+"，再开始本组。");return false;}
    if(channel!==cohort.expectedChannel) {
      update("目标是 "+cohort.label+"，当前 Loader 通道为 "+(snapshot.channel||"未知")+"。请先手动切换通道。");
      return false;
    }
    if(snapshot.health!=="ready" || !snapshot.version) {
      update("TLE Core 尚未 Ready 或版本未知，请等待当前 Core 就绪后重试。");return false;
    }
    if(cohort.expectedCoreVersion && snapshot.version!==cohort.expectedCoreVersion) {
      update("本组已锁定 Core "+cohort.expectedCoreVersion+"，当前为 "+snapshot.version+"。请恢复原版本，或退出后新建对照。");
      return false;
    }
    if(!cohort.expectedCoreVersion) {
      (wizard.coreLocks??={})[cohort.id]=snapshot.version;
      saveWizard();
    }
    return true;
  }
  function startStage() {
    if(!wizard || wizard.awaitingCohort || armed || session) return;
    wizard.done=false;
    const scene=stage(), cohort=currentCohort();
    if(cohort && !cohortPreflight(cohort,scene)) return;
    saveWizard();
    if(scene==="reload") {arm();return;}
    begin(scene,isBehavior(scene)?300:scene==="generation"?300:scene==="idle"?60:scene==="scroll"?30:90,
      wizard.workload,cohort?.control??wizard.control);
  }
  const validCode=value=>/^[\w.:-]{1,40}$/.test(value||"");
  const deviceKey="freesia.tle.device-id.v1";
  function anonymousDeviceCode() {
    let existing;
    try {existing=win.localStorage?.getItem(deviceKey);} catch {}
    if(validCode(existing)) return existing;
    const suffix=win.crypto?.randomUUID?.().slice(0,8) || Math.random().toString(36).slice(2,10);
    const code="device-"+suffix;
    try {win.localStorage?.setItem(deviceKey,code);} catch {}
    return code;
  }
  function prepareComparisonInputs() {
    if(!root) return;
    const device=$("device"), task=$("workload"), cache=$("cache");
    device.value=String(device.value||"").trim() || anonymousDeviceCode();
    task.value=String(task.value||"").trim() || "tle-"+Date.now().toString(36);
    if(!cache.value) cache.value="warm";
  }
  function invalidField(key,message) {
    update(message);
    const field=$(key);
    field.setAttribute?.("aria-invalid","true");
    field.focus?.();
    return false;
  }
  function startComparison() {
    if(busy()) {update("测速归因正在采样，请先停止，再开始三组对照。");return;}
    if(armed || session) {update("已有采样正在运行，已切回采样胶囊。");minimize();return;}
    if(wizard?.mode==="comparison") {
      if(wizard.awaitingCohort || wizard.done) {
        update("已恢复上次三组向导；请选择「"+$("next").textContent+"」或「重试本项」，也可退出后重新开始。");
      } else {
        startStage();
      }
      return;
    }
    if(wizard) {update("标准检测向导尚未结束，请先退出向导。");return;}
    prepareComparisonInputs();
    const workload=readWorkload();
    if(!validCode(workload.deviceId)) return invalidField("device","设备代号只允许英文字母、数字、点、下划线、冒号和连字符（1–40 位）。");
    if(!validCode(workload.taskId)) return invalidField("workload","任务代号只允许英文字母、数字、点、下划线、冒号和连字符（1–40 位）。");
    if(!["cold","warm","repeat"].includes(workload.cache)) return invalidField("cache","请选择缓存条件（冷启动、热缓存或重复打开），不能将未知缓存纳入严格对照。");
    const env=contextState(win,context,settings,version,workload);
    if(typeof env.boosts?.vlist!=="boolean") {update("当前无法读取虚拟化开关状态，暂不能建立严格对照。");return;}
    for(const key of ["device","workload","cache"]) $(key).removeAttribute?.("aria-invalid");
    wizard={mode:"comparison",index:0,cohortIndex:0,workload,batch:"compare-"+Date.now(),
      skipped:[],completed:[],coreLocks:{},awaitingCohort:false,done:false};
    feedback="";
    saveWizard();
    startStage();
  }
  function advance(skip=false) {
    if(!wizard) return;
    if(wizard.awaitingCohort && !skip) {
      if(!cohortPreflight(currentCohort(),stageList()[wizard.index])) return;
      wizard.awaitingCohort=false;
      saveWizard();
      startStage();
      return;
    }
    if(skip) {
      if(armed) cancelArm();
      const skipped=(currentCohort()?.id?currentCohort().id+":":"")+stage();
      if(!wizard.skipped.includes(skipped)) wizard.skipped.push(skipped);
      if(session) finish("skipped");
    }
    if(!wizard.done && !skip) {startStage();return;}
    const stages=stageList();
    if(wizard.index+1<stages.length) {
      wizard.index++;wizard.done=false;saveWizard();
      if(wizard.mode==="behavior"){$("behaviorType").value="";feedback=prefix()+"下一项："+SCENES[stage()]+" · 展开确认测试类型和条件后开始";update(feedback);return;}
      startStage();return;
    }
    if(wizard.mode==="comparison") {
      const current=currentCohort();
      if(current && !wizard.completed.includes(current.id)) wizard.completed.push(current.id);
      if(wizard.cohortIndex+1<comparisonCohorts.length) {
        wizard.cohortIndex++;wizard.index=0;wizard.done=false;wizard.awaitingCohort=true;
        saveWizard();
        const next=currentCohort();
        feedback=current.label+"采集结束。请手动切换到 "+next.label+
          "，确认通道/版本后，点击「我已切换环境，开始下一组」。不会自动修改 Loader 或 Core。";
        update(feedback);
        return;
      }
      const skipped=wizard.skipped.length;
      wizard=null;saveWizard();
      feedback="三组对照采集完成 · 跳过 "+skipped+" 项 · 展开查看匹配结果并导出";
      update(feedback);
      return;
    }
    const skipped=wizard.skipped.length;
    wizard=null;saveWizard();
    feedback="引导检测结束 · 跳过 "+skipped+" 项 · 展开导出";
    update(feedback);
  }
  function exitWizard() {
    if(armed) cancelArm();
    if(session) finish("manual");
    wizard=null;saveWizard();feedback="";update("已退出向导，已采集的报告保留。");
  }
  function retry() {
    if(wizard) {startStage();return;}
    if(!lastRun) return;
    const {scene,seconds,control,workload,goal,behaviorType}=lastRun;
    restoreInputs(workload,control);
    if(scene==="reload") arm();
    else begin(scene,seconds,workload,control,goal,behaviorType);
  }
  function attachSampler(s) {
    const sampler=s.core?.performanceSampler;
    s.samplerStatus="not-connected";
    if (!sampler?.start || !sampler.stop || !sampler.snapshot) return;
    try {
      if (sampler.snapshot()?.active!==false) { s.samplerStatus="busy";s.issues.push("external-sampler"); return; }
      const beforeStart=now();
      const started=sampler.start();
      s.coreClock={offsetMs:beforeStart-s.start,uncertaintyMs:now()-beforeStart};
      if (started?.active && started.startedAt) {
        s.sampler=sampler;
        s.startedAt=started.startedAt;
        s.samplerStatus="available";
      }
    } catch { s.samplerStatus="failed";s.issues.push("sampler-lost"); }
  }
  function releaseSampler(s) {
    if (!s.sampler) return null;
    try {
      const snap=s.sampler.snapshot();
      if (snap?.active && snap.startedAt===s.startedAt) return s.sampler.stop();
    } catch {}
    s.issues.push("sampler-lost");
    s.samplerStatus="failed";
    return null;
  }
  function finish(reason="timer") {
    const s=session;
    if (!s) return;
    session=null;
    win.clearTimeout(s.timer);
    win.clearTimeout(s.poll);
    win.clearTimeout(s.tick);
    win.clearTimeout(s.complete);
    try {s.unsubscribe?.();} catch {s.issues.push("probe-failed");}
    win.removeEventListener("pagehide",s.exit);
    const end=now();
    let lifecycle=null;
    try {s.guide?.dispose?.();} catch {s.issues.push("probe-failed");}
    try {lifecycle=s.lifecycleStop?.()??null;} catch {s.issues.push("probe-failed");}
    const measured=s.freeze?.(end);
    const raw=releaseSampler(s);
    if (reason==="discard" || destroyed) {
      if (!destroyed) update("采样已中止。");
      return;
    }
    lastRun={scene:s.scene,seconds:s.seconds,workload:s.workload,control:s.control,goal:s.goal,behaviorType:s.behaviorType};
    if(wizard) {wizard.done=true;saveWizard();}
    if (!measured) { feedback="已停止 · 展开重试";update(feedback);return; }
    try {
      const {page,events}=measured;
      if(lifecycle) page.lifecycle=lifecycle;
      const reportAt=now();
      const {scene,issues}=s, startup=isStartup(scene);
      const current=win[CORE];
      const after=versionSnapshot(live());
      const envAfter=contextState(win,context,settings,version,s.workload);
      const runtime=runtimeReport(raw);
      if(s.comparisonCohort && !s.comparisonCohort.control && !s.comparisonCohort.expectedCoreVersion &&
          verifyComparisonCohort(s.comparisonCohort,after,hasTle()).verification==="verified" && wizard) {
        (wizard.coreLocks??={})[s.comparisonCohort.id]=after.version;
        s.comparisonCohort=currentCohort();saveWizard();
      }
      const comparisonCheck=s.comparisonCohort?
        verifyComparisonCohort(s.comparisonCohort,after,hasTle()):null;
      if(comparisonCheck && comparisonCheck.verification!=="verified" && !issues.includes("comparison-mismatch"))
        issues.push("comparison-mismatch");
      // Heavy host diagnostics must run only after all measurement windows have closed.
      let trace=null;
      if (startup && current && current===s.observed && current.state?.ready===true) {
        try { trace=startupReport(current.diagnostics?.collectReport?.()?.startupPerformance); } catch {}
      }
      if (s.control) {
        if (hasTle() || current!==s.core) issues.push("tle-present");
      } else if (after.health!=="ready") issues.push(after.health==="pending-optional" && reason==="timeout" ? "optional-timeout" : after.health);
      if (startup && trace && after.health==="ready") {
        const enabled=after.packages.filter(p=>p.enabled===true);
        const initEnds=enabled.map(p=>trace.stages.filter(t=>t.name==="runtime.package.init" && t.packageId===p.id && t.status==="success")
          .map(t=>t.startOffsetMs+t.durationMs));
        if(enabled.length && initEnds.every(x=>x.length) && Number.isFinite(trace.totalToCoreReadyMs))
          trace.allEnabledPackagesReadyMs=round(Math.max(trace.totalToCoreReadyMs,...initEnds.flat()));
      }
      if (page.hidden) issues.push("hidden");
      if (reason==="manual") issues.push("short");
      if (reason==="timeout") issues.push("timeout");
      if (!page.longtask && !page.longFrame) issues.push("no-probe");
      if(page.failures || Object.values(page.capabilities||{}).some(x=>x.status==="failed")) issues.push("probe-failed");
      if (startup && !s.control && (!trace || trace.coreVersion!==after.version || trace.startSource!=="loader.diagnostics.startedAt" ||
          trace.loaderCompletionStatus!=="success" || trace.totalToCoreReadyMs==null ||
          trace.loaderStartupTotalMs==null || trace.possiblyTruncated)) issues.push("incomplete");
      if (!startup && (s.core!==current || JSON.stringify(s.before)!==JSON.stringify(after) ||
          JSON.stringify(s.env.boosts)!==JSON.stringify(envAfter.boosts))) issues.push("host-change");
      for(const k of sceneChecks(scene,events)) if(!issues.includes(k)) issues.push(k);
      if(reason==="skipped") issues.push("skipped");
      const duration=round(end-s.start);
      const origin=s.loaderEpoch-win.performance.timeOrigin-s.start;
      const startupWindow=s.hostReady!=null?{start:0,end:s.hostReady}:
        trace?.totalToCoreReadyMs!=null && Number.isFinite(origin) && origin<duration && origin+trace.totalToCoreReadyMs>0
          ?{start:Math.max(0,origin),end:Math.min(duration,origin+trace.totalToCoreReadyMs)}:null;
      const guide=s.guide.finish(events,duration,reason,startupWindow);
      if(wizard?.mode==="behavior" && guide.count<guide.goal && !wizard.skipped.includes(stage())) wizard.skipped.push(stage());
      if(wizard) saveWizard();
      if(guide.behavior){
        for(const row of guide.behavior.steps){
          const start=row.triggerOffsetMs,end=Number.isFinite(start)&&Number.isFinite(row.secondFrameMs)?start+row.secondFrameMs:null;
          if(end===null)continue;
          for(const [field,out] of [["longtask","longTaskOverlapMs"],["longFrame","longFrameOverlapMs"]]){
            const details=page[field]?.details;
            row[out]=Array.isArray(details)?round(details.reduce((sum,x)=>sum+Math.max(0,Math.min(end,x.offsetMs+x.durationMs)-Math.max(start,x.offsetMs)),0)):null;
          }
        }
      }
      if(wizard) guide.wizard=wizard.mode==="comparison"?
        {batch:wizard.batch,index:wizard.index,cohortIndex:wizard.cohortIndex,cohort:currentCohort()?.id,skipped:[...wizard.skipped]}:
        {batch:wizard.batch,index:wizard.index,skipped:[...wizard.skipped]};
      if(!guide.effectiveMs && !startup && !issues.length) issues.push("no-window");
      if(s.control && startup && s.hostReady==null && !issues.includes("no-host-ready")) issues.push("no-host-ready");
      page.overhead.guideUiMs=s.uiMs;
      page.overhead.totalMs+=s.uiMs;
      page.overhead.ratio=duration>0?page.overhead.totalMs/duration:null;
      page.overhead.scope="Turbo probe + guide refresh; excludes preflight, Core, browser internals and report processing";
      page.samplingMs=round(page.overhead.totalMs);
      const run={id:new Date(s.epoch).toISOString(),scene,control:s.control,requestedSeconds:s.seconds,
        durationMs:round(end-s.start),environment:startup ? envAfter : s.env,
        before:s.before, after, endFloors:envAfter.floors,endMounted:envAfter.mounted,
        page, events, guide, hostReadyMs:s.hostReady??null, startup:trace, runtime, issues,coreSampler:{status:s.samplerStatus || "not-connected"},
        browserStartEpochMs:round(win.performance.timeOrigin+s.start),
        coreObservedMs:s.observedMs??null, samplerStartedAt:s.startedAt??null,coreClock:s.coreClock??null,
        loaderStartEpochMs:Number.isFinite(s.loaderEpoch) ? s.loaderEpoch : null,
        comparison:s.comparisonCohort?{plan:"three-way-v1",cohort:s.comparisonCohort.id,
          expectedCoreVersion:s.comparisonCohort.expectedCoreVersion,expectedChannel:s.comparisonCohort.expectedChannel,
          observedCoreVersion:after.version,observedChannel:after.channel,
          verification:comparisonCheck?.verification||"mismatch"}:null,
      };
      run.schemaVersion=2;
      run.generationConsistency=generationConsistency(events.counts,runtime?.generation,events.excludedStarts);
      if (run.generationConsistency.status==="mismatch") issues.push("generation-mismatch");
      if (events.generation?.dropped || page.interaction?.overflowEvents) issues.push("detail-overflow");
      run.quality=quality(run);
      run.timeline=buildTimeline(run);
      run.sections=reportSections(run);
      const summary=summarize(run);
      run.quality.formalComparison=summary.comparisonEligible;
      run.reportProcessingMs=now()-reportAt;
      history().push({summary,detail:run});
      rows=rows.slice(-30);
      persist();
      const result={complete:"完整",partial:"部分有效",invalid:"无效"}[run.quality.status];
      const ending={timeout:"超时",manual:"主动停止",skipped:"跳过"}[reason]||"完成";
      const next=wizard?stageList()[wizard.index+1]:null;
      const nextCohort=wizard?.mode==="comparison"&&!next?comparisonCohorts[wizard.cohortIndex+1]:null;
      feedback=prefix()+SCENES[scene]+ending+" · "+result+(issues.length?" · "+labels(issues.slice(0,1)):"")+
        (next?" · 下一项 "+SCENES[next]:nextCohort?" · 本组完成，下一组 "+nextCohort.label:
          wizard?.mode==="comparison"?" · 三组对照完成":"")+" · 展开看报告";
      update(feedback+(issues.length?"。"+labels(issues):""));
    } catch {feedback="报告生成失败 · 展开重试";update(feedback);}
  }
  function waitForCore(s) {
    if (session!==s) return;
    const core=win[CORE];
    if(s.scene==="enable") {
      if(!core || core.state?.destroyed) s.guide.setPrompt("请手动重新启用 TLE");
      else if(core!==s.core) s.guide.setPrompt("检测到新实例，等待 Core Ready");
    }
    if (core && (s.scene==="reload" || core!==s.core) && core.state?.ready===true && !core.state.destroyed) {
      if (s.observed!==core) {
        s.guide.setPrompt("Core 已就绪，等待 Loader 完成");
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
      if (s.loaderDone && now()-s.seen>=1200) {
        const health=versionSnapshot(live()).health;
        if (health==="pending-optional") {
          if(!s.waitingOptional) {s.waitingOptional=true;s.guide.setPrompt("Core 已就绪，等待已启用的可选功能包完成");}
        } else { finish("complete"); return; }
      }
    }
    s.poll=win.setTimeout(()=>waitForCore(s),100);
  }
  function readWorkload() {
    return root ? {deviceId:$("device")?.value,taskId:$("workload")?.value,
      targetFloors:Math.max(1,Math.min(1000000,Math.floor(Number($("target").value)||1800))),
      resourceScale:$("scale")?.value,cache:$("cache")?.value} : {};
  }
  function begin(scene,seconds,restoredWorkload,restoredControl,restoredGoal,restoredBehaviorType) {
    if (destroyed || session || armed || !Object.hasOwn(SCENES,scene)) return;
    if(scene==="floor-hide"){update("已取消虚拟化关闭的楼层隐藏专项；请保持虚拟化开启。");return;}
    if (busy()) { update("请先结束「测速归因」里的计时，避免两次采样互相干扰。"); return; }
    const startup=isStartup(scene);
    const control=restoredControl??(canControl(scene) && !!root && $("control").checked===true);
    if (control && hasTle()) {
      if(scene==="reload") minimize();
      feedback="检测到 TLE · 展开检查对照设置";
      update("当前仍有 TLE 实例或界面，请先关闭 TLE，或取消勾选关闭对照。");return;
    }
    seconds=Math.min(1800,Math.max(5,Number(seconds)||30));
    const workload=restoredWorkload||readWorkload();
    const selectedBehavior=isBehavior(scene)?behaviorSelection(scene,restoredBehaviorType??$("behaviorType")?.value):null;
    if(isBehavior(scene)) {
      if(!selectedBehavior){update("请先明确选择检测功能：整个预设与预设条目方案是不同操作。");$("behaviorType")?.focus?.();return;}
      if(versionSnapshot(live()).health!=="ready"){update("请先启用 TLE 并等待全部已启用功能包就绪。");return;}
      const pre=floorPreflight(scene,virtual?.()?.enabled,context()?.chat?.length,workload.targetFloors);
      if(pre==="virtualization"){update("本项要求虚拟化开启；请先启用后开始本项。");return;}
      if(pre==="workload"){update("请先打开实际 "+workload.targetFloors+" 楼的专用测试聊天。若上一组真实生成增加了楼层，请手动准备相同初始楼层数的测试副本或恢复测试聊天规模，再开始本项。");return;}
      seconds=Math.max(seconds,90);
    }
    const goal=restoredGoal || (!wizard && (scene==="chat" || panels.has(scene)) ? Number($("goal").value)||1 : 1);
    const cohort=wizard?.mode==="comparison"?currentCohort():null;
    const s=session={scene,control,seconds,workload,goal,comparisonCohort:cohort,
      issues:[],exit:()=>finish("discard"),core:win[CORE],epoch:Date.now(),uiMs:0,
      behaviorType:selectedBehavior,
      lifecycleDeep:scene==="feature-lifecycle" || (!wizard && !startup && (isBehavior(scene)||["daily","longevity"].includes(scene)) && $("lifecycle")?.checked===true)};
    feedback="";
    win.addEventListener("pagehide",s.exit,{once:true});
    const elapsed=()=>now()-s.start;
    const deadline=phase=>{
      win.clearTimeout(s.timer);
      const limit=seconds*1000;
      s.expires=now()+limit;
      s.timer=win.setTimeout(()=>finish(phase==="timed" || (phase==="active" && scene==="scroll")?"timer":"timeout"),limit);
    };
    const complete=(delay=0)=>{
      win.clearTimeout(s.complete);
      s.complete=win.setTimeout(()=>{if(session===s) finish("complete");},delay);
    };
    function tick() {
      if(session!==s) return;
      const t=now();
      if(!s.guide?.uiUpdateBlocked?.()) refreshPill();
      s.uiMs+=now()-t;
      s.tick=win.setTimeout(tick,500);
    }
    const start=()=>{
      if (session!==s) return;
      try {
        if (!startup) {
          s.core=win[CORE];s.before=versionSnapshot(live());
          s.env=contextState(win,context,settings,version,s.workload);
        }
        const initial=startup?{kind:"unknown",total:null}:chatSnapshot(win,context(),virtual,0,"initial");
        s.start=now();
        const guideOptions={scene,initial,target:workload.targetFloors||1800,goal,control,elapsed,issues:s.issues,
          deadline:phase=>{win.clearTimeout(s.complete);deadline(phase);},complete};
        s.guide=isBehavior(scene)?createBehaviorGuide({...guideOptions,win,context,own,virtual,type:s.behaviorType,
          rounds:wizard?.mode==="behavior"?3:Math.max(1,Math.min(5,Number($("goal")?.value)||3)),checkpoint:()=>s.lifecycleStop?.checkpoint?.()??null}):createGuide(guideOptions);
        s.guide.mount?.();
        s.freeze=startProbe({win,context,own,start:s.start,daily:!startup,guide:s.guide,virtual});
        if (!startup && !control) attachSampler(s);
        if(s.lifecycleDeep) s.lifecycleStop=startLifecycleProbe(win,context()?.eventSource);
        if (control && hasTle()) s.issues.push("tle-present");
        deadline(timed.has(scene)?"timed":"wait");
        if (startup && control) {
          const {eventSource:bus,event_types:types}=context()||{},off=bus?.off||bus?.removeListener;
          const ready=()=>{s.hostReady=elapsed();complete();};
          if(bus?.on && off && types?.APP_READY) {
            bus.on(types.APP_READY,ready);
            s.unsubscribe=()=>off.call(bus,types.APP_READY,ready);
          } else {s.issues.push("no-host-ready");complete();}
        } else if (startup) waitForCore(s);
        tick();
      } catch {finish("discard");update("当前环境无法开启采样，已清理监听。");}
    };
    update(hints[scene]);minimize();
    if (startup) start();
    else s.timer=win.setTimeout(start,350);
  }
  function instructions() {
    const id=stage()||$("scene").value;
    if(wizard?.mode==="behavior"&&stage()) $("scene").value=stage();
    const multi=panels.has(id)||id==="chat"||(isBehavior(id)&&!isFloorBehavior(id));
    $("behaviorType").hidden=!isBehavior(id)||isFloorBehavior(id);
    if(isBehavior(id)&&!isFloorBehavior(id)){
      const field=$("behaviorType");const value=behaviorSelection(id,field.value);
      for(const opt of field.options||[]){opt.disabled=opt.value!==""&&!behaviorSelection(id,opt.value);opt.hidden=opt.disabled;}
      field.value=value??"";
    }
    $("confirmStep").hidden=!session||!isBehavior(session.scene);
    $("goal").hidden=!multi||isBehavior(id);
    const target=readWorkload().targetFloors;
    const mode=timed.has(id)?"定时采样，交互只计已观测操作":id==="scroll"?"确认 "+target+" 楼后，首次滚动开始计时":
      (id==="roundtrip"?"目标 "+target+" 楼，":"")+"按事件完成，所选时长为各步等待上限";
    if(wizard?.mode==="comparison" && wizard.awaitingCohort) {
      const cohort=currentCohort();
      const action=cohort?.id==="pure-st"?"关闭 Bootstrap、Loader 和 TLE Core，保持加速侠运行":
        cohort?.id==="stable-current"?"手动切换 Stable 通道，确认当前 Core 就绪（本组自动锁定版本）":
        "手动切换 Test 通道，并更新到当前最新 Test Core";
      $("instruction").textContent=prefix()+"上一组已结束。现在请"+action+
        "。保持同一聊天、设备、任务代号、缓存和虚拟化设置；完成后点击「我已切换环境，开始下一组」。不会自动改动更新通道。";
    } else if(wizard?.mode==="comparison") {
      const cohort=currentCohort();
      const boundary=cohort?.control?
        "预约刷新前，请手动关闭 Bootstrap、Loader 和 TLE Core；刷新后若仍检测到残留会拒绝采样。本组只等待酒馆 APP_READY，不要求也不检查 Core Ready。":
        "本组确认目标 Loader 通道及 Core Ready，锁定实际 Core 版本；版本变化的样本会被排除。";
      $("instruction").textContent=prefix()+hints[id]+"。"+boundary+
        "。三组共用相同场景：刷新、静置、"+target+" 楼开关回合、滚动、真实生成。按胶囊提示操作。";
    } else {
      $("instruction").textContent=wizard ? prefix()+hints[id]+"。点继续进入下一项，展开可重试或退出。" :
        (hints[id]||"")+"。"+mode+"。点胶囊停止，展开可重试。";
    }
    if(isBehavior(id)&&wizard?.mode==="behavior"&&!session&&!armed&&!wizard.done){$("instruction").textContent=prefix()+hints[id]+"。选择所测功能后点击「开始本项」。整个预设和预设条目方案分别测试。楼层组要求相同初始楼层数的专用聊天。";}
    $("control").disabled=!!session || !!wizard || armed || !canControl(id);
    $("lifecycle").disabled=!!session || !!wizard || armed || !(isBehavior(id)||["daily","longevity"].includes(id));
  }
  function render() {
    const running=!!session;
    const locked=running||armed||!!wizard;
    const records=history(), latest=records.at(-1)?.detail;
    instructions();
    for(const key of ["goal","target","standard","behavior","behaviorType","scene","length","device","workload","scale","cache","start","enable"]) $(key).disabled=locked;
    $("behaviorType").disabled=running||armed||(!!wizard&&(wizard.mode!=="behavior"||!!wizard.done));
    $("compare").disabled=false;
    $("compare").textContent=running||armed?"查看当前采样":wizard?.mode==="comparison"?"恢复三组对照":"开始三组对照";
    $("next").hidden=!wizard || running || armed;
    $("next").textContent=wizard?.awaitingCohort?"我已切换环境，开始下一组":
      wizard?.done?(stageList()[wizard.index+1]?"下一项":wizard.mode==="comparison"?
        (wizard.cohortIndex+1<comparisonCohorts.length?"完成本组":"完成三组对照"):"结束向导"):"开始本项";
    $("retry").hidden=running || armed || !(wizard?wizard.done:lastRun);
    $("skip").hidden=!wizard || !!wizard.done || !!wizard.awaitingCohort;
    $("exit").hidden=!wizard;
    $("reload").disabled=running || (!!wizard && !armed);
    $("reload").textContent=armed?"取消预约":"记录下次刷新";
    $("stop").hidden=!running;
    $("download").disabled=running || !records.length;
    $("import").disabled=locked;
    $("clear").disabled=locked || !records.length;
    $("status").textContent=((running||armed)?pillLabel():status)+(saved?"":" 存储空间不足，请在刷新前导出。");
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
      line(main,"样本质量 · "+({complete:"完整",partial:"部分有效",invalid:"无效"}[latest.quality?.status]||"旧版")+" · 实际 "+ms(latest.durationMs));
      if (latest.issues.length) line(main,"提示 · "+labels(latest.issues));
      for (const d of latest.generationConsistency?.differences?.filter(x=>x.delta) || []) line(main,d.event+" · Host "+d.host+" / Core "+d.core+(d.excluded?" · 已识别预演/非对话开始 "+d.excluded:""));
      const reasons=records.at(-1).summary.comparisonReasons;
      if(reasons?.length) line(main,"未纳入严格对照 · "+labels(reasons));
      const env=latest.environment;
      if(latest.guide) {
        const g=latest.guide,c=e.chat;
        line(main,"有效窗口 "+ms(g.effectiveMs)+" · 窗口外 "+ms(g.outsideMs)+" · 有效次数 "+g.count);
        if(c) {
          const sample=c.transitions.find(x=>x.stable?.total===c.maxConfirmed)?.stable || c.initial;
          const v=sample.virtualization||{};
          line(main,"整轮最大已确认 "+(c.maxConfirmed??"未知")+" 楼 · 挂载 "+(sample.mounted??"未知")+" 条 · 虚拟化开关 / 引擎 "+[v.enabled,v.active].map(x=>x==null?"未知":x?"开":"关").join(" / "));
          for(const x of c.transitions) line(main,({open:"打开",close:"关闭",switch:"切换"}[x.operation]||"切聊")+" · "+(x.stable?.kind==="home"?"主页":(x.stable?.total??"未知")+" 楼")+" · 通知 "+ms(x.eventMs)+" · 第二帧 "+ms(x.secondFrameMs)+" · 最后变动 "+ms(x.settleMs));
        }
      }
      if(scene==="characters" || scene==="worldbooks") {
        const stats=e.resource;
        const retained=e.timeline?.details?.filter(x=>x.kind===scene+"-scroll").length||0;
        if(stats) {
          line(main,"列表滚动 "+stats.scrollCount+" 次 · 输入 "+stats.inputCount+" 次 · 选项变更 "+stats.changeCount+" 次 · 控件点击 "+stats.clickCount+" 次");
          if(!latest.guide?.windows?.some(w=>w.kind==="panel-open")) line(main,"仅测到列表操作，未测到面板展开耗时。");
        } else if(retained) line(main,"旧报告保留了 "+retained+" 条列表滚动记录。原始计时窗口缺失，请单项复测。");
      }
      if(latest.sections?.windows?.length) {
        const phases=block("有效窗口 · 长任务与模块");
        line(phases,"按保留明细计算重叠时间。长任务和长帧可以重叠，未验证的脚本不计入模块。");
        const span=x=>x?ms(x.overlapMs)+(x.truncated?"（明细有截断）":""):"不可用";
        for(const w of latest.sections.windows) {
          const title=({open:"打开",close:"关闭",switch:"切换",startup:"启动","panel-open":"面板展开","panel-action":"面板操作","resource-scroll":"资源滚动","resource-input":"列表筛选","resource-change":"切换选项","resource-click":"列表控件"})[w.kind]||SCENES[w.kind]||w.kind;
          line(phases,title+" · "+ms(w.durationMs)+" · 长任务 "+span(w.longtask)+" · 长帧 "+span(w.longFrame));
          for(const x of w.coreScripts?.verified||[]) line(phases,x.moduleId+" · "+ms(x.overlapMs));
        }
      }
      line(main,(env.platform||"未知宿主")+" · ST "+(env.stVersion||"未知")+" · TT "+(env.ttVersion||"未接入")+" · "+env.browser+" · 起点 Context "+(env.floors??"未知"));
      const coverage=r?.attribution?.coverage;
      line(main,"脚本归因覆盖率 "+(coverage?.percent==null?"不可用":coverage.percent+"%")+" · 未归因脚本 "+ms(coverage?.unknownMs));
      line(main,"探针开销 "+ms(p.overhead?.totalMs)+" · "+(p.overhead?.ratio==null?"未知":(p.overhead.ratio*100).toFixed(3)+"%")+"；Core 内部开销另列");
      if(e.generation?.sessions && (scene==="generation" || e.generation.started)) line(main,"生成 · 完成 "+e.generation.completed+" / 主动停止 "+e.generation.stopped+" / 未结束 "+e.generation.sessions.filter(x=>x.status==="sample-ended").length);
      if(p.interaction) line(main,"交互 "+(p.interaction.count??"容量溢出，数量未知")+" 次 · 事件 "+p.interaction.eventCount+" 条");
      if(latest.hostReadyMs!=null) line(main,"探针启动至酒馆 APP_READY "+ms(latest.hostReadyMs));
      if(latest.guide?.activeMaxFrameGapMs!=null) line(main,"活动期间最长帧间隔 "+ms(latest.guide.activeMaxFrameGapMs));
      if (t) {
        line(main,"Loader → Core 入口 "+ms(t.loaderToCoreEntryMs)+" · Core 就绪累计 "+ms(t.totalToCoreReadyMs));
        line(main,"恢复 "+ms(t.restoreMs)+" · 让出等待 "+ms(t.yieldWaitMs)+" · 后台检查 "+ms(t.backgroundMs));
        line(main,"初始化靠前 · "+t.packages.slice(0,4).map(x=>x.packageId+" "+ms(x.initMs)).join(" / "));
      }
      const summary=v=>v ? v.count+" 次，最长 "+ms(v.maxMs) : "不可用";
      line(main,"整轮长任务 "+summary(p.longtask)+" · 长帧 "+summary(p.longFrame));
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
        if(latest.guide?.behavior) {
          const behavior=latest.guide.behavior,b=block("功能行为逐步记录 · "+behavior.type,true);
          line(b,"确认方式："+behavior.verification+"；第二帧不等于功能完成；确认时间含人工等待。");
          for(const x of behavior.steps||[]) {
            const timing=Number.isFinite(x.secondFrameMs)?" · 后续两帧 "+ms(x.secondFrameMs)+" · 人工确认上限 "+ms(x.confirmationMs):Number.isFinite(x.generationDurationMs)?" · AI 生成 "+ms(x.generationDurationMs)+" · 生成结束→确认上限 "+ms(x.confirmationMs):"";
            line(b,x.kind+(x.round?" · 第 "+x.round+" 轮":"")+timing);
            if(x.triggerSource)line(b,"操作入口："+({"prompt-plan-manager":"预设方案管理弹窗","prompt-plan-station":"信息站预设方案快切","prompt-plan-legacy":"旧会话侠下拉框"}[x.triggerSource]||x.triggerSource));
            if(typeof x.after?.roleChanged==="boolean")line(b,"角色状态："+(x.after.roleChanged?"已切换到另一角色":"已恢复原角色 A"));
            if(x.after?.hidden!=null)line(b,"楼层 "+x.after.total+" · 隐藏 "+x.after.hidden+" · 挂载 "+(x.after.mounted??"—"));
            if(x.scrollCount)line(b,"滚动 "+x.scrollCount+" 次 · 最大帧间隔 "+ms(x.maxFrameGapMs)+" · 超 50ms "+x.frameGapsOver50+" 次");
            if(x.longTaskOverlapMs!=null||x.longFrameOverlapMs!=null)line(b,"两帧窗口内长任务重叠 "+ms(x.longTaskOverlapMs)+" · 长帧重叠 "+ms(x.longFrameOverlapMs)+"（非模块独占耗时）");
            if(x.after?.lifecycle)line(b,"窗口内未匹配监听 "+x.after.lifecycle.listenerOpen+" · Observer 目标 "+x.after.lifecycle.observedTargets+" · Interval "+x.after.lifecycle.intervalOpen+"（非历史总量）");
            if(x.before?.domNodes!=null&&x.after?.domNodes!=null)line(b,"DOM 净增 "+(x.after.domNodes-x.before.domNodes)+" · 样式表净增 "+(x.after.styleSheets-x.before.styleSheets));
          }
        }
        if(latest.page?.lifecycle) {
          const p=latest.page.lifecycle,b=block("生命周期深度归因 · 仅采样窗口");
          line(b,"历史实例、回调耗时、其他 realm 未覆盖；未匹配注册不等于泄漏。once/AbortSignal 及批量清理等隐式生命周期不能精确匹配。");
          for(const x of p.api||[]) line(b,x.kind+" · "+x.status);
          for(const x of p.details||[]) line(b,x.kind+" · "+(x.extensionId||x.sourceId)+" · 监听新增 "+x.listenerAdds+" · 移除 "+x.listenerRemoves+" · 当前未匹配 "+x.explicitOpen+" · 不确定 "+x.listenerUncertain+" · Observer "+x.created+" / 目标 "+x.activeTargets+" · observe "+x.observeCalls+" · disconnect "+x.disconnectCalls+" · 调度 "+x.scheduled+" · 取消 "+x.cancelCalls+" · 匹配取消 "+x.matchedCancels+" · 未匹配 Interval "+x.openAtStop);
          line(b,"归因计时开销 "+ms(p.hookMs)+" · 超出记录上限 "+p.overflow+" · 未提取来源 "+p.sourceOverflow);
        }
        if (r) {
          const caps=block("Observer 与调度器能力");
          for (const key of ["operations","observers","scheduler","observerLifecycle"]) {
            const cap=r.capabilities?.[key];
            line(caps,key+" · "+(cap?.status==="available" ? (cap.calls+" 次，仅覆盖已埋点回调") : "未接入"));
          }
          const b=block("TLE 回调与长帧归属");
          for (const [title,rank] of [["同步操作",r.synchronous],["观察器",r.observers],["长帧中已验证的模块",r.attribution.verifiedModules]]) {
            line(b,title+(rank.length?"":" · 未观察到或未接入（见能力状态）"));
            for (const x of rank.slice(0,6)) line(b,(x.moduleId||x.label)+" · "+x.calls+" 次 · "+ms(x.totalDurationMs));
          }
        }
      }
    }
    const archive=block("全部采样记录 · "+records.length);
    for(const record of records.slice().reverse()) {
      const d=win.document.createElement("details"),head=win.document.createElement("summary");
      head.textContent=record.summary.id+" · "+SCENES[record.summary.scene]+" · "+(record.summary.quality||"旧版");
      d.append(head);archive.append(d);
      if(!record.detail) {line(d,"明细已按容量淘汰；摘要保留，请及时导出。");continue;}
      for (const reason of record.summary.comparisonReasons || []) line(d,"对照条件不足 · "+labels([reason]));
      const pre=win.document.createElement("pre");pre.style.whiteSpace="pre-wrap";
      // Populate large detail text only when explicitly expanded, outside sampling.
      d.ontoggle=()=>{if(d.open&&!pre.textContent) pre.textContent=JSON.stringify(record.detail,null,2);};d.append(pre);
    }
    if(records.some(r=>r.summary.comparisonPlan==="three-way-v1")) {
      const cohortComparisons=compareCohorts(records.map(x=>x.summary));
      const tri=block("三组对照结果 · "+cohortComparisons.length+" 个匹配场景");
      line(tri,"仅纳入环境核验通过、设备与负载条件一致的样本。每组样本数单独显示；单次数据只作观察。纯 ST 的 APP_READY 与 TLE 的 Core Ready 起止边界不同，分别展示，不计算跨边界差值。");
      const cohortLabels={"pure-st":"纯酒馆 ST","stable-current":"Stable","test-latest":"Test 最新 Core"};
      const metricLabels={longTaskMsPerSec:"每秒长任务",maxLongTaskMs:"最长长任务",longFrameMsPerSec:"每秒长帧",
        maxLongFrameMs:"最长长帧",blockingMsPerSec:"每秒阻塞",maxFrameGapMs:"最大帧间隔",
        roundtripFrameMs:"长聊天开关回合",scrollSpanMs:"长聊天滚动",generationActiveMs:"真实生成耗时",firstStreamMs:"首个流式事件"};
      for(const comparison of cohortComparisons) {
        line(tri,SCENES[comparison.scene]+" · "+(comparison.complete?"三组齐全":"缺少 "+comparison.missing.map(x=>cohortLabels[x]).join("、")));
        for(const id of ["pure-st","stable-current","test-latest"]) {
          const cohort=comparison.cohorts[id];if(!cohort) continue;
          line(tri,cohortLabels[id]+" · "+cohort.n+" 轮 · "+(cohort.version||"Core 未提供"));
          if(comparison.scene==="reload") {
            line(tri,"酒馆 APP_READY "+ms(cohort.metrics.hostReadyMs?.median)+" · TLE Core Ready "+ms(cohort.metrics.coreReadyMs?.median));
            continue;
          }
          for(const [key,label] of Object.entries(metricLabels))
            if(Number.isFinite(cohort.metrics[key]?.median)) line(tri,label+" · "+ms(cohort.metrics[key].median));
        }
        const deltaLabels={"stable-vs-pure-st":"Stable vs 纯 ST","test-vs-pure-st":"Test vs 纯 ST","test-vs-stable":"Test vs Stable"};
        for(const [id,pair] of Object.entries(comparison.deltas)) {
          line(tri,(deltaLabels[id]||id)+" · 中位数差值");
          for(const [key,value] of Object.entries(pair.metrics))
            line(tri,(metricLabels[key]||key)+" · "+ms(value.before)+" → "+ms(value.after)+" · "+(value.percent===null?"差值 "+ms(value.delta):"变化 "+value.percent+"%"));
        }
      }
  
    }
    const groups=compareGroups(records.map(x=>x.summary));
    const box=block("分组对照 · "+groups.length+" 组");
    line(box,"同场景、设备代号、任务代号、宿主版本与负载分组。单次结果仅供观察。缺少可比条件时保留明细。P95 至少需 20 个有效值。");
    for (const g of groups.reverse()) {
      const m=g.stats;
      line(box,SCENES[g.scene]+" · "+(g.version||"版本未知")+" · "+g.ids.length+" 轮 · "+g.conditions[1]+" 秒 · "+(g.conditions[2]?.floors??"—")+" 楼");
      if (m.coreReadyMs) line(box,"就绪 "+ms(m.coreReadyMs.median)+" · 恢复 "+ms(m.restoreMs?.median));
      if (m.panelMedianMs) line(box,"展开 "+ms(m.panelMedianMs.median));
      line(box,"每秒长任务 "+ms(m.longTaskMsPerSec?.median)+" · 最长帧 "+ms(m.maxLongFrameMs?.median));
      for(const [name,v] of Object.entries(m)) line(box,name+" · 中位数 "+v.median+" · 最大 "+v.max+" · P95 "+(v.p95??"不足 20 次"));
    }
    for(const dimension of ["version","settings","modules","virtualization","control"]) {
      const comparisons=compareVariants(records.map(x=>x.summary),dimension);
      if(!comparisons.length) continue;
      const compared=block(({version:"版本",settings:"设置",modules:"模块",virtualization:"虚拟化",control:"酒馆 / TLE"})[dimension]+"变更对照");
      for(const pair of comparisons) {
        if(pair.descriptiveOnly) line(compared,"含单次样本，仅展示差值，不能判断优化效果。");
        line(compared,pair.beforeIds.join(", ")+" → "+pair.afterIds.join(", "));
        for(const [metric,v] of Object.entries(pair.metrics)) line(compared,metric+" · "+v.before+" → "+v.after+" · 变化 "+(v.percent===null?"—":v.percent+"%"));
      }
    }
  }
  function mount(node) {
    root=node;
    root.innerHTML=`
      <style>
        .lt-lab {min-width:0;overflow-wrap:anywhere}
        .lt-lab input:not([type=checkbox]) {min-width:0;flex:1;width:45%}
        .lt-lab select {max-width:100%;min-width:0;flex:1 1 88px}
        .lt-lab select[data-lab=scene] {flex-basis:132px}
        .lt-lab [data-lab=results]:empty {display:none}
        .lt-lab .lt-row {margin-block:5px}
        .lt-lab button.lt-btn {white-space:nowrap}
        .lt-lab select[hidden], .lt-lab button[hidden] {display:none}
        .lt-lab summary {cursor:pointer;font-weight:600;padding:5px 0}
        .lt-lab details div {padding:2px 0}
        .lt-lab [data-lab=results] {max-height:38vh;overflow:auto;line-height:1.55;font-variant-numeric:tabular-nums}
      </style>
      <div class="lt-row"><span class="lt-section-label">TLE 专项诊断</span><span data-lab="count"></span></div>
      <div class="lt-sub-status">三组对照：纯酒馆 ST → Stable 当前 Core → Test 最新 Core。纯酒馆只等待 APP_READY，不要求 Core Ready；TLE 两组等待 Core Ready。手动切换环境，不会自动修改 Loader。</div>
      <div class="lt-row">
        <button class="lt-btn primary" data-lab="compare" type="button">开始三组对照</button>
        <button class="lt-btn" data-lab="standard" type="button">开始标准检测</button>
        <button class="lt-btn" data-lab="behavior" type="button">开始功能行为专项</button>
        <button class="lt-btn primary" data-lab="next" type="button">下一项</button>
        <button class="lt-btn" data-lab="retry" type="button">重试本项</button>
        <button class="lt-btn" data-lab="skip" type="button">跳过本项</button>
        <button class="lt-btn" data-lab="exit" type="button">退出向导</button>
        <label>目标楼层 <input class="lt-input" data-lab="target" type="number" min="1" max="1000000" value="1800"></label>
      </div>
      <div class="lt-sub-status" role="status" aria-live="polite" data-lab="status"></div>
      <div class="lt-sub-status" data-lab="instruction"></div>
      <div class="lt-row">
        <select data-lab="scene" aria-label="使用场景"></select>
        <select data-lab="behaviorType" aria-label="测试功能类型" hidden>
          <option value="">请选择检测功能</option><option value="prompt-plan">预设条目方案</option><option value="preset">整个预设</option><option value="model">模型</option><option value="connection">连接配置</option><option value="reasoning">推理格式</option><option value="world-info">全局世界书</option><option value="theme">UI 主题</option><option value="character">角色</option><option value="persona">User 身份</option><option value="role-plan">角色配套</option><option value="role-binding">角色绑定</option><option value="theme-binding">主题绑定</option><option value="disguise">伪装侠</option>
        </select>
        <select data-lab="length" aria-label="采样时长">
          <option value="15">15 秒</option><option value="30" selected>30 秒</option>
          <option value="60">1 分钟</option><option value="180">3 分钟</option><option value="600">10 分钟</option><option value="1800">30 分钟</option>
        </select>
        <select data-lab="goal" aria-label="有效次数"><option value="1">1 次</option><option value="3">3 次</option><option value="5">5 次</option></select>
        <button class="lt-btn primary" data-lab="start" type="button">开始采样</button>
        <button class="lt-btn primary" data-lab="confirmStep" type="button" hidden>确认步骤</button>
        <button class="lt-btn danger" data-lab="stop" type="button">停止</button>
      </div>
      <div class="lt-row">
        <input class="lt-input" data-lab="device" aria-label="设备代号" placeholder="设备代号，如 pc-a" maxlength="40">
        <input class="lt-input" data-lab="workload" aria-label="测试任务代号" placeholder="任务代号，不填聊天正文" maxlength="40">
      </div>
      <div class="lt-row">
        <select data-lab="scale" aria-label="资源测试规模"><option value="">资源规模未知</option><option value="100">100 条</option><option value="500">500 条</option><option value="1000">1000 条</option></select>
        <select data-lab="cache" aria-label="缓存条件"><option value="unknown">缓存条件未知</option><option value="cold">冷启动</option><option value="warm" selected>热缓存</option><option value="repeat">重复打开</option></select>
      </div>
      <label style="display:flex;align-items:center;gap:5px"><input data-lab="control" type="checkbox">单组纯酒馆模式：已完全关闭 TLE</label>
      <label style="display:flex;align-items:center;gap:5px"><input data-lab="lifecycle" type="checkbox">生命周期深度归因（功能行为专项 / 日常综合 / 长时间运行）</label>
      <div class="lt-sub-status">临时记录监听器、Observer 和调度器注册/取消；不包裹回调、不盘点历史实例、不参与常规对照，停止后恢复。按胶囊提示操作；不会自动改动方案、聊天或虚拟化。楼层测试请使用专用聊天。</div>
      <div class="lt-sub-status">设备及任务代号自动生成，可修改；默认热缓存（如实际不同，请先修改）。三组保持相同缓存及虚拟化设置。TLE 专属面板仅在标准检测中采样。</div>
      <div class="lt-row">
        <button class="lt-btn" data-lab="reload" type="button">记录下次刷新</button>
        <button class="lt-btn" data-lab="enable" type="button">记录重新启用</button>
      </div>
      <div data-lab="results"></div>
      <div class="lt-row">
        <button class="lt-btn primary" data-lab="download" type="button">导出专项 JSON</button>
        <label class="lt-btn">导入 JSON<input data-lab="import" type="file" accept="application/json,.json" style="max-width:150px"></label>
        <button class="lt-btn" data-lab="clear" type="button">清空专项记录</button>
      </div>`;
    for (const [id,label] of Object.entries(SCENES)) {
      if (!isStartup(id) && id!=="floor-hide") $("scene").add(new win.Option(label,id));
    }
    restoreInputs(wizard?.workload||session?.workload||lastRun?.workload,
      currentCohort()?.control??wizard?.control??session?.control??lastRun?.control??false);
    if(!wizard && !session && !armed) prepareComparisonInputs();
    if(wizard?.mode==="comparison" && !session && !armed) status="已恢复上次三组向导。可继续、重试或退出；已有报告不会删除。";
    else if(!wizard && !session && !armed) status="参数已准备；确认缓存条件后点击「开始三组对照」。";
    $("compare").onclick=()=>{
      try {startComparison();}
      catch(error) {
        const message="三组对照启动异常："+(error?.message||String(error));
        try {update(message);} catch { $("status").textContent=message; }
        win.console?.error?.("[Freesia Turbo] comparison start",error);
      }
    };
    $("standard").onclick=()=>{
      if(busy() || armed || session || wizard) {update("请先结束当前采样。");return;}
      if($("control").checked && hasTle()) {update("请先手动关闭 TLE。");return;}
      wizard={mode:"standard",index:0,control:!!$("control").checked,workload:readWorkload(),batch:"batch-"+Date.now(),skipped:[]};
      startStage();
    };
    $("behavior").onclick=()=>{
      if(busy()||armed||session||wizard){update("请先结束当前采样。");return;}
      if(versionSnapshot(live()).health!=="ready"){update("请先等待 TLE 就绪。");return;}
      wizard={mode:"behavior",index:0,control:false,workload:readWorkload(),batch:"behavior-"+Date.now(),skipped:[]};
      $("scene").value=stage();
      $("behaviorType").value="prompt-plan";
      feedback=prefix()+"当前选择：预设条目方案；可更换检测功能后开始";update(feedback);
    };
    $("confirmStep").onclick=()=>confirmStep();
    $("next").onclick=()=>advance();
    $("skip").onclick=()=>advance(true);
    $("exit").onclick=exitWizard;
    $("retry").onclick=retry;
    for(const key of ["device","workload","cache"]) $(key).oninput=()=>$(key).removeAttribute?.("aria-invalid");
    $("target").onchange=instructions;
    $("scene").onchange=()=>{
      if (!canControl($("scene").value)) $("control").checked=false;
      instructions();
    };
    $("start").onclick=()=>begin($("scene").value,Number($("length").value));
    $("reload").onclick=arm;
    $("enable").onclick=()=>begin("enable",45);
    $("stop").onclick=()=>finish("manual");
    $("download").onclick=download;
    $("import").onchange=async()=>{
      const file=$("import").files?.[0];if(!file || session) return;
      try {
        if(file.size>10000000) throw Error("too-large");
        const imported=readReportBundle(await file.text());
        if(destroyed || session) return;
        const merged=new Map(history().map(r=>[r.summary.id,r]));
        for(const record of imported) merged.set(record.summary.id,record);
        rows=[...merged.values()].slice(-30);persist();update("已导入 "+imported.length+" 份报告。旧版样本保留为部分有效。");
      } catch {update("无法读取报告：仅支持 Schema 1 / 2，文件上限 10 MB。");}
      finally {if(root) $("import").value="";}
    };
    $("clear").onclick=()=>{
      if (!win.confirm("清空此标签页的所有 TLE 专项记录？")) return;
      rows=[];lastRun=null;feedback="";
      persist();
      update("已清空专项记录。");
    };
    render();
  }
  function confirmStep(){
    if(!session||!isBehavior(session.scene)||!session.guide?.confirm)return false;
    try {session.guide.confirm();refreshPill();}catch {session.issues.push("probe-failed");session.guide.setPrompt("状态检查失败，请停止重试。");refreshPill();}return true;
  }
  return {
    confirming:()=>!!session&&isBehavior(session.scene),confirmStep,behaviorPending:()=>wizard?.mode==="behavior",
    boot,mount,active:()=>!!session || armed,stop:()=>armed?arm():finish("manual"),
    label:pillLabel,advance:()=>advance(),pending:()=>!!wizard,
    dismiss:()=>{if(!wizard && !session && !armed) feedback="";},
    destroy(){
      destroyed=true;win.clearTimeout(armTimer);finish("discard");root=null;
      for(const [url,timer] of downloads) {win.clearTimeout(timer);win.URL.revokeObjectURL(url);}downloads.clear();
    },
  };
}
