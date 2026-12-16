import {rounded,unionMs} from "./tle-metrics.js";

export const hints={
  reload:"请在本标签页刷新一次，等待启动完成",
  enable:"请先手动关闭 TLE，再重新启用，等待新 Core 就绪",
  idle:"静置，请勿点击、输入或滚动",
  daily:"照常切聊、翻页、滚动和打开常用面板",
  longevity:"照常聊天、滚动、切换面板，保持页面在前台",
  chat:"打开或切换到另一条非空聊天，等待稳定",
  roundtrip:"从主页打开目标聊天，稳定后按提示关闭",
  scroll:"打开目标聊天，连续上下滚动并回到底部",
  generation:"在聊天中手动发送消息，等待真实生成结束",
  navigation:"点击汉堡展开导航栏，已展开时先收起",
  hub:"点击导航栏的 Engine Hub 入口展开面板",
  session:"进入聊天，点击右上角会话侠展开",
  floor:"进入会话侠 → 楼层侠，切页并展开楼层操作",
  organizer:"点击整理侠入口展开，按提示切换资源分类",
  search:"点击导航栏的全局搜索入口展开",
  info:"展开导航栏，点击信息站项目并切换选项",
  picker:"点击信息站的模型等可选项目，打开快捷选择器",
  characters:"进入角色卡列表，连续滚动或输入搜索词",
  worldbooks:"进入世界书，切换书目、搜索或连续滚动",
  "quick-switch":"选择可逆快切 A/B（预设是切换整个预设；预设条目方案是切换条目组合），跟随胶囊反复切换并确认",
  "plan-apply":"选择可逆方案或绑定 A/B，跟随胶囊确认每次实际应用",
  "floor-hide":"虚拟化关闭：隐藏、滚动、真实生成、恢复",
  "floor-hide-virtual":"虚拟化开启：隐藏、滚动、真实生成、恢复",
  "feature-lifecycle":"反复应用、恢复并关闭面板，逐轮记录生命周期残留",
};
export const timed=new Set(["daily","idle","longevity","floor","info"]);
export const panels=new Set(["navigation","hub","session","organizer","search","picker","characters","worldbooks"]);
export const controls=new Set(["daily","idle","scroll","chat","roundtrip","generation","characters","worldbooks","longevity"]);
export const comparisonStages=Object.freeze(["reload","idle","roundtrip","scroll","generation"]);
export const standard=control=>control?[...comparisonStages]:[...comparisonStages,"hub","characters","worldbooks"];
export const comparisonCohorts=Object.freeze([
  {id:"pure-st",label:"纯酒馆 ST",control:true,expectedCoreVersion:null,expectedChannel:null},
  {id:"stable-current",label:"Stable 当前 Core",control:false,expectedCoreVersion:null,expectedChannel:"stable"},
  {id:"test-latest",label:"Test 最新 Core",control:false,expectedCoreVersion:null,expectedChannel:"test"},
]);
export function verifyComparisonCohort(cohort,snapshot,tlePresent) {
  if(!cohort || !snapshot) return {verification:"mismatch",reason:"missing-snapshot"};
  const channel=String(snapshot.channel||"").toLowerCase();
  if(cohort.id==="pure-st") {
    const ok=!tlePresent && snapshot.health==="no-core" && !snapshot.version;
    return {verification:ok?"verified":"mismatch",reason:ok?null:"tle-still-present"};
  }
  if(snapshot.health!=="ready" || !snapshot.version)
    return {verification:"mismatch",reason:"core-not-ready"};
  if(["stable-current","stable-0475","test-latest"].includes(cohort.id)) {
    const expectedChannel=cohort.expectedChannel || (cohort.id==="test-latest"?"test":"stable");
    const expectedVersion=cohort.expectedCoreVersion || (cohort.id==="stable-0475"?"0.3.475":null);
    const ok=channel===expectedChannel && (!expectedVersion || snapshot.version===expectedVersion);
    return {verification:ok?"verified":"mismatch",reason:ok?null:"channel-or-version-mismatch"};
  }
  return {verification:"mismatch",reason:"unknown-cohort"};
}
const resource=new Set(["characters","worldbooks","organizer"]);
const good=s=>s.total!==null && s.total>0;
export function createGuide({scene,initial,target,goal,elapsed,deadline,complete,issues,control}) {
  let prompt=hints[scene],count=0,opened=false,scrollStart=null,active=null;
  let last=initial,settling=false,validScroll=0,resourceOpen=false,scrollReady=false;
  const windows=[];
  const listScene=scene==="characters" || scene==="worldbooks";
  let firstScroll=null,lastOperation=-Infinity;
  // Signal collection is independent of optional native drawer timing. A lone
  // scroll on an already mounted list can be a programmatic position restore.
  function resourceOperation({kind,operation,offsetMs:t}) {
    if(!listScene || kind!==scene || count>=goal) return;
    if(t-lastOperation<350) {
      lastOperation=t;
      return;
    }
    let from=t;
    if(operation==="scroll" && !resourceOpen) {
      if(firstScroll===null || t-firstScroll>1000) {
        firstScroll=t;
        prompt="已检测到列表，请继续滚动或筛选";
        return;
      }
      from=firstScroll;
    }
    firstScroll=null;
    add("resource-"+operation,from,t+350);
    lastOperation=t;
    count++;
    resourceOpen=false;
    prompt=count>=goal?"已识别列表操作，正在结算":"请稍停，再次滚动或筛选";
    if(count>=goal) complete(350);
  }
  let frameMax=null,gaps=0,lastScrollAt=null;
  function frameGap(ms) {
    if((scene==="scroll" && scrollStart===null) || (scene==="generation" && active===null)) return;
    if(scene==="generation" || scene==="scroll") {
      frameMax=Math.max(frameMax??0,ms);
      if(ms>50) gaps++;
    }
  }
  const matching=s=>good(s) && s.total===target;
  const add=(kind,start,end)=>windows.push({kind,offsetMs:rounded(start),durationMs:rounded(Math.max(0,end-start))});
  const flag=k=>{if(!issues.includes(k)) issues.push(k);};
  const targetHint=()=>"请打开 "+target+" 楼聊天";
  function ready(s) {
    scrollReady=matching(s);
    prompt=scrollReady?s.total+" 楼已确认，请上下滚动并回底":targetHint()+(s.total===null?"":"，当前 "+s.total+" 楼");
  }
  if(scene==="scroll") ready(initial);
  if(scene==="roundtrip") prompt=initial.kind==="home"?"1/2 "+targetHint():"请先关闭聊天回到主页";
  if(scene==="enable") prompt="请手动关闭 TLE";
  if(scene==="reload") prompt=control?"等待酒馆 APP_READY":"刷新中，等待 Core Ready";
  function stable(row) {
    const s=row.stable;
    settling=false;
    last=s;
    if(scene==="scroll") {
      if(scrollStart!==null) flag("changed-target");
      ready(s);
      return;
    }
    if(scene!=="chat" && scene!=="roundtrip") return;
    const home=s.kind==="home";
    if(row.status!=="stable" || s.kind==="unknown") {
      flag("unstable-chat");
      prompt="未确认聊天规模，请返回主页重试";
      return;
    }
    if(scene==="roundtrip") {
      if(opened && !home) {
        opened=false;flag("changed-target");prompt="切换了聊天，本轮无效，请停止后重试";return;
      }
      if(!opened && (home || !matching(s) || row.before.kind!=="home")) {
        prompt=home?"1/2 "+targetHint():"当前 "+(s.total??"未知")+" 楼，请先回主页再打开 "+target+" 楼";
        return;
      }
    } else if(!good(s)) {prompt="请打开或切换到非空聊天";return;}
    if(row.triggerSource==="unobserved") flag("missing-trigger");
    if(row.quietSource!=="mutation-observer") flag("no-quiet-observer");
    const kind=home?"close":row.before.kind==="home"?"open":"switch";
    row.operation=kind;
    add(kind,row.offsetMs,row.offsetMs+row.durationMs);
    if(scene==="roundtrip" && !opened) {
      opened=true;prompt="2/2 已确认 "+s.total+" 楼，请关闭聊天回到主页";deadline("wait");return;
    }
    count++;
    prompt=home?"开关回合已完成":s.total+" 楼已稳定，请切换下一条聊天";
    if(count>=goal) complete();else deadline("wait");
  }
  function signal(type,value) {
    if(type==="resource") {resourceOperation(value);return;}
    if(type==="changing") {
      settling=true;
      if(["chat","roundtrip","scroll"].includes(scene)) prompt="等待聊天加载和界面稳定";
      if(scene==="scroll" && scrollStart!==null) flag("changed-target");
      return;
    }
    if(type==="stable") {stable(value);return;}
    if(scene==="generation" && type==="generation") {
      if(value.active) {
        active=value.active.startMs;
        prompt="生成中，请等待输出结束";
        deadline("active");
      } else if(active!==null) {
        active=null;
        count=value.completed+value.stopped;
        prompt=value.lastStatus==="stopped"?"生成已停止，正在结算":"生成结束，正在结算";
        complete(250);
      }
    }
    if(scene==="scroll" && type==="scroll" && scrollReady && !settling) {
      if(scrollStart===null) {scrollStart=elapsed();deadline("active");}
      lastScrollAt=elapsed();
      validScroll++;count=validScroll;
    }
    if(type==="click" && value.kind===scene && value.state==="pending") prompt="等待面板状态变化和稳定";
    if(type==="action" && value.kind===scene) {
      if(value.state==="event" && !value.interrupted && (scene==="info" || scene==="floor")) count++;
      if(!panels.has(scene) || (listScene && (value.state==="event" || count>=goal))) return;
      if(value.state==="timeout" || value.state==="pending" || ["timeout","interrupted","removed"].includes(value.panelEnd)) {
        prompt=listScene?hints[scene]:"未确认展开，请收起后重开";return;
      }
      if(value.state==="open") {
        add("panel-open",value.offsetMs,value.offsetMs+value.durationMs);
        if(resource.has(scene)) {
          resourceOpen=true;
          prompt=scene==="organizer"?"整理侠已展开，请切换资源分类":"列表已展开，请滚动或筛选";
        } else count++;
      } else if(value.state==="closed") {
        resourceOpen=false;firstScroll=null;prompt=hints[scene];return;
      } else if(value.state==="event" && resourceOpen && !value.interrupted) {
        add("panel-action",value.offsetMs,value.offsetMs+value.durationMs);
        count++;resourceOpen=false;
      }
      if(count>=goal) complete(100);
      else if(!resourceOpen) prompt="请收起后再次展开";
    }
  }
  return {scene,initial,signal,frameGap,setPrompt(v){prompt=v;},
    label(){
      const activity=active===null?"":" · 活动 "+Math.floor((elapsed()-active)/1000)+" 秒";
      const progress=timed.has(scene)?(["info","floor"].includes(scene)?" · 操作 "+count:""):
        scene==="scroll"?" · 滚动 "+count:" · 有效 "+count+"/"+goal;
      return prompt+activity+progress;
    },
    finish(events,duration,reason,startup) {
      if(scene==="generation") {
        for(const g of events.generation.sessions) add("generation",g.startMs,g.observedUntilMs);
        count=events.generation.completed+events.generation.stopped;
      }
      if(scene==="scroll") {
        if(scrollStart===null) flag(scrollReady?"no-signal":"wrong-workload");
        else {
          add("scroll",scrollStart,duration);
          if(!matching(events.chat.end)) flag("changed-target");
        }
      }
      if(scene==="enable" || scene==="reload") {
        if(startup) {count=1;add("startup",startup.start,startup.end);}
      }
      // Separate short interaction windows. Never include the operator's wait
      // between repetitions or manufacture an unobserved drawer-open time.
      if(listScene) for(let i=0;i<windows.length;i++) {
        const w=windows[i];
        if(w.kind.startsWith("resource-"))
          w.durationMs=rounded(Math.min(w.durationMs,Math.max(0,(windows[i+1]?.offsetMs??duration)-w.offsetMs)));
      }
      if(timed.has(scene)) {
        add(scene,0,duration);
        if(!["floor","info"].includes(scene) && reason==="timer") count=1;
      }
      if((panels.has(scene)||scene==="chat"||scene==="roundtrip") && count<goal)
        flag(!count && !opened?"no-signal":"insufficient-actions");
      if(scene==="roundtrip" && opened && !count) flag("insufficient-actions");
      if(events.chat?.dropped) flag("detail-overflow");
      if(events.chat?.unsettled && scene!=="idle") flag("unstable-chat");
      const effectiveMs=unionMs(windows);
      return {reason,count,goal,windows,effectiveMs,activeMaxFrameGapMs:rounded(frameMax),
        activeFrameGapsOver50:frameMax===null?null:gaps,
        scrollSpanMs:lastScrollAt===null?null:rounded(lastScrollAt-scrollStart),outsideMs:rounded(Math.max(0,duration-effectiveMs)),
        targetFloors:["scroll","roundtrip"].includes(scene)?target:null,
        confirmedFloors:scene==="scroll" && scrollStart!==null?target:events.chat?.maxConfirmed??last.total,
        mode:timed.has(scene)?"timed":scene==="scroll"?"timed-after-scroll":"event"};
    }};
}
