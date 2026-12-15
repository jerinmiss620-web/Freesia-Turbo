import test from "node:test";
import assert from "node:assert/strict";
import {environmentSnapshot} from "../modules/tle-environment.js";
import {summarize,compareGroups,compareVariants,compareCohorts} from "../modules/tle-report.js";
import {readReportBundle} from "../modules/tle-schema.js";

function run() {
  return {id:"fixture-1",scene:"idle",requestedSeconds:60,durationMs:60000,endFloors:100,
    environment:{platform:"ST / web",stVersion:"1.13.0",browser:"Chrome/158.0",hostVersionStatus:"available",floors:100,boosts:{avatar:false},
      workload:{deviceId:"pc-a",taskId:"idle-a"}},after:{version:"0.3.463",packages:[{id:"a",version:"1.0.0"}]},before:{version:"0.3.463"},
    page:{longtask:{totalMs:100,maxMs:100,details:[]}},events:{actions:[],counts:{}},issues:[]};
}
test("ST version fallback and TT version absence are independently reported",()=>{
  const win={navigator:{userAgent:"Chrome/145.1 Edg/145.2",hardwareConcurrency:8},document:{getElementById:id=>id==="version_display"?{textContent:"SillyTavern 1.13.0"}:{childElementCount:3}}};
  const a=environmentSnapshot(win,{chat:[],characters:new Array(100)},{avatar:true,apiKey:"SECRET"},"1.3.17");
  assert.equal(a.stVersion,"1.13.0");assert.equal(a.browser,"Edg/145.2");assert.equal(a.characterCount,100);
  assert.equal(a.worldbookCount,null);assert.ok(!JSON.stringify(a).includes("SECRET"));
  const b=environmentSnapshot({...win,__TAURI_INTERNALS__:{}},{chat:[]},{},"1.3.17");
  assert.equal(b.ttVersion,null);assert.equal(b.hostVersionStatus,"not-connected");
});
test("version/settings/module comparisons only relax their declared dimension",()=>{
  const a=run(),b=structuredClone(a);b.id="fixture-2";b.after.version=b.before.version="0.3.464";b.page.longtask.totalMs=50;
  assert.equal(compareVariants([summarize(a),summarize(b)],"version").length,1);
  b.environment.workload.deviceId="pc-b";
  assert.equal(compareVariants([summarize(a),summarize(b)],"version").length,0);
  b.environment.workload.deviceId="pc-a";b.environment.floors=500;
  assert.equal(compareVariants([summarize(a),summarize(b)],"version").length,0);
  const c=structuredClone(a);c.id="fixture-3";c.environment.boosts.avatar=true;
  assert.equal(compareVariants([summarize(a),summarize(c)],"settings").length,1);
  assert.equal(compareVariants([summarize(a),summarize(c)],"version").length,0);
  const d=structuredClone(a);d.id="fixture-4";d.after.packages[0].version="2.0.0";
  assert.equal(compareVariants([summarize(a),summarize(d)],"modules").length,1);
  delete a.environment.workload;
  assert.equal(compareGroups([summarize(a)]).length,0);
});
test("legacy JSON remains readable but cannot silently become a formal comparison",()=>{
  const a=run();a.events.payload="SECRET";a.private="SECRET";
  const rows=readReportBundle(JSON.stringify({format:"Freesia Turbo / TLE",schemaVersion:1,reports:[a]}));
  assert.equal(rows[0].detail.quality.status,"partial");
  assert.equal(rows[0].summary.comparisonEligible,false);
  assert.ok(!JSON.stringify(rows).includes("SECRET"));
  assert.equal(rows[0].detail.page.longtask.totalMs,100);
});
test("schema 2 roundtrip preserves comparison conditions and rejects unknown schema",()=>{
  const a=run();
  a.comparison={plan:"three-way-v1",cohort:"stable-0475",expectedCoreVersion:"0.3.475",expectedChannel:"stable",
    observedCoreVersion:"0.3.475",observedChannel:"stable",verification:"verified"};
  const rows=readReportBundle(JSON.stringify({format:"Freesia Turbo / TLE",schemaVersion:2,reports:[a]}));
  assert.deepEqual(rows[0].detail.comparison,a.comparison);
  assert.deepEqual(rows[0].summary,summarize({...a,quality:{status:"complete"}}));
  assert.throws(()=>readReportBundle('{"format":"Freesia Turbo / TLE","schemaVersion":3,"reports":[]}'));
});

test("report DOM growth does not split identical workload groups",()=>{
  const a=run(),b=structuredClone(a);b.id="fixture-2";
  a.environment.mountedDom=1000;b.environment.mountedDom=1400;
  const groups=compareGroups([summarize(a),summarize(b)]);
  assert.equal(groups.length,1);assert.equal(groups[0].stats.maxLongTaskMs.n,2);
});

test("three-way report compares matched pure ST, Stable 0.3.475 and latest Test cohorts",()=>{
  const pure=run();
  pure.control=true;pure.after={health:"no-core"};
  pure.comparison={plan:"three-way-v1",cohort:"pure-st",verification:"verified"};
  const stable=structuredClone(pure);
  stable.id="stable";stable.control=false;
  stable.after={health:"ready",version:"0.3.475",loader:"2.0.5",channel:"stable",packages:[{id:"a",version:"1.0.0"}]};
  stable.page.longtask.totalMs=50;
  stable.comparison={plan:"three-way-v1",cohort:"stable-0475",expectedCoreVersion:"0.3.475",expectedChannel:"stable",
    observedCoreVersion:"0.3.475",observedChannel:"stable",verification:"verified"};
  const testRun=structuredClone(stable);
  testRun.id="test";testRun.after.version="0.3.479";testRun.after.channel="test";
  testRun.page.longtask.totalMs=25;
  testRun.comparison={plan:"three-way-v1",cohort:"test-latest",expectedChannel:"test",
    observedCoreVersion:"0.3.479",observedChannel:"test",verification:"verified"};
  const [group]=compareCohorts([pure,stable,testRun].map(summarize));
  assert.ok(group.complete);
  assert.equal(group.cohorts["pure-st"].n,1);
  assert.equal(group.cohorts["stable-current"].version,"0.3.475");
  assert.equal(group.cohorts["test-latest"].version,"0.3.479");
  assert.equal(group.deltas["stable-vs-pure-st"].metrics.longTaskMsPerSec.after,0.8);
  assert.equal(group.deltas["test-vs-pure-st"].metrics.longTaskMsPerSec.after,0.4);
  assert.equal(group.deltas["test-vs-stable"].metrics.longTaskMsPerSec.delta,-0.4);
});

test("startup APP_READY and Core Ready are shown separately, never differenced",()=>{
  const pure=run();pure.scene="reload";pure.control=true;pure.hostReadyMs=120;
  pure.after={health:"no-core"};
  pure.comparison={plan:"three-way-v1",cohort:"pure-st",verification:"verified"};
  const stable=structuredClone(pure);stable.id="stable";stable.control=false;
  stable.after={health:"ready",version:"0.3.475",loader:"2.0.5",channel:"stable",packages:[{id:"a",version:"1.0.0"}]};
  stable.startup={totalToCoreReadyMs:1800,stages:[]};
  stable.comparison={plan:"three-way-v1",cohort:"stable-0475",verification:"verified"};
  const [group]=compareCohorts([pure,stable].map(summarize));
  assert.deepEqual(group.deltas["stable-vs-pure-st"].metrics,{});
});

test("different Stable versions never share a median",()=>{
 const pure=run();pure.control=true;pure.after={health:"no-core"};
 pure.comparison={plan:"three-way-v1",cohort:"pure-st",verification:"verified"};
 const stable=structuredClone(pure);stable.id="stable-485";stable.control=false;
 stable.after={health:"ready",version:"0.3.485",loader:"2.0.8",channel:"stable",packages:[{id:"a",version:"1.0.0"}]};
 stable.comparison={plan:"three-way-v1",cohort:"stable-current",verification:"verified"};
 const newer=structuredClone(stable);newer.id="stable-486";newer.after.version="0.3.486";
 const groups=compareCohorts([pure,stable,newer].map(summarize));
 assert.equal(groups.length,2);
 assert.deepEqual(groups.map(g=>g.cohorts["stable-current"].version).sort(),["0.3.485","0.3.486"]);
 assert.ok(groups.every(g=>g.cohorts["stable-current"].n===1));
});
