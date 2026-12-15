import {mountedMessages} from "./tle-chat.js";
import {identifier as code, number} from "./tle-metrics.js";

const version = v => typeof v === "string" ? v.match(/\b\d+\.\d+\.\d+(?:[-+][\w.-]+)?\b/)?.[0] ?? null : null;
export function environmentSnapshot(win,ctx,settings,turbo,workload={}) {
  const nav=win.navigator || {}, doc=win.document;
  const display=doc.getElementById("version_display")?.textContent || "";
  const tt=!!(win.__TAURITAVERN__ || win.__TAURI_INTERNALS__ || win.__TAURI__);
  const stVersion=version(ctx?.version) || version(win.SillyTavern?.version) || (!tt ? version(display) : null);
  const ttVersion=version(win.__TAURITAVERN__?.version) || (tt && /TauriTavern/i.test(display) ? version(display) : null);
  const userAgent=nav.userAgent || "";
  // Only booleans and bounded numeric settings; never export arbitrary settings objects.
  const boosts=Object.fromEntries(Object.entries(settings || {}).slice(0,100)
    .filter(([k,v])=>code(k) && (typeof v==="boolean" || Number.isFinite(v))));
  const count=v=>Array.isArray(v) ? v.length : null;
  return {turbo:code(turbo),stVersion,ttVersion,hostVersionStatus:(tt?ttVersion:stVersion)?"available":"not-connected",
    platform:tt?"TT":"ST / web",browser:userAgent.match(/Edg\/[\d.]+/)?.[0] || userAgent.match(/(?:Firefox|Chrome|Version)\/[\d.]+/)?.[0] || "unknown",
    os:userAgent.match(/Windows|Android|iPhone|iPad|Macintosh|Linux/)?.[0] || "unknown",
    devicePlatform:code(nav.userAgentData?.platform || nav.platform),cpuCores:number(nav.hardwareConcurrency),deviceMemoryGiB:number(nav.deviceMemory),
    screenWidth:number(win.screen?.width),screenHeight:number(win.screen?.height),width:number(win.innerWidth),height:number(win.innerHeight),dpr:number(win.devicePixelRatio),
    floors:count(ctx?.chat),mounted:mountedMessages(doc),
    mountedDom:doc.getElementsByTagName?.("*")?.length ?? null,
    characterCount:count(ctx?.characters),worldbookCount:count(ctx?.world_names),
    resourceCountStatus:{characters:Array.isArray(ctx?.characters)?"available":"not-connected",worldbooks:Array.isArray(ctx?.world_names)?"available":"not-connected"},
    boosts,workload:{deviceId:code(workload.deviceId),taskId:code(workload.taskId),
      targetFloors:Number.isSafeInteger(workload.targetFloors) ? workload.targetFloors : null,
      resourceScale:[100,500,1000].includes(Number(workload.resourceScale))?Number(workload.resourceScale):null,
      cache:["cold","warm","repeat"].includes(workload.cache)?workload.cache:"unknown",
      declaration:"user-supplied-test-identifiers-not-content"}};
}
