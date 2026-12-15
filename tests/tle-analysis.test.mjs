import test from "node:test";
import assert from "node:assert/strict";
import {attributionReport,activityReport,buildTimeline} from "../modules/tle-analysis.js";
import {runtimeReport} from "../modules/tle-report.js";

const verified={sourceId:"s1",moduleId:"session.floor",moduleVersion:"1.0.0",evidence:"verified-loader-registration"};
test("verified functions populate source mapping without double counting source and functions",()=>{
  const a=attributionReport({scriptDurationMs:100,sources:[{sourceId:"s1",totalDurationMs:80,calls:3}],
    functions:[{...verified,totalDurationMs:80,calls:3},{sourceId:"s2",totalDurationMs:20}],
    frames:[{offsetMs:10,durationMs:100,scripts:[{sourceId:"s1",durationMs:80,forcedStyleAndLayoutDurationMs:11}]}]});
  assert.equal(a.verifiedModules[0].totalDurationMs,80);
  assert.equal(a.sources[0].moduleId,"session.floor");
  assert.equal(a.longFrames.details[0].scripts[0].moduleId,"session.floor");
  assert.equal(a.longFrames.details[0].scripts[0].forcedLayoutMs,11);
  assert.equal(a.coverage.percent,80);assert.equal(a.coverage.unknownMs,20);
  const b=attributionReport({functions:[{...verified,totalDurationMs:80,calls:3}]});
  assert.equal(b.verifiedModules[0].calls,3);
});
test("conflicting source identities remain unknown and malicious source text is discarded",()=>{
  const a=attributionReport({sources:[{...verified,source:"https://example.test/?api_key=SECRET"}],
    functions:[{...verified,moduleId:"different.module"}]});
  assert.equal(a.verifiedModules.length,0);assert.equal(a.identities[0].owner,"unknown");
  assert.ok(!JSON.stringify(a).includes("SECRET"));
});
test("capabilities distinguish unconnected from observed zero with partial instrumentation",()=>{
  assert.equal(activityReport({},"observers").calls,null);
  const zero=activityReport({observers:[]},"observers");
  assert.equal(zero.calls,0);assert.equal(zero.activity,"zero-observed");
  assert.equal(zero.coverage,"partial-module-instrumentation");
  const r=runtimeReport({sampleDurationMs:10,operations:[{label:"operation.a",calls:2,totalDurationMs:12},{label:"operation.b",calls:3,totalDurationMs:15}]});
  assert.equal(r.capabilities.operations.calls,5);
  assert.equal(r.capabilities.scheduler.status,"not-connected");
  assert.equal(r.operations[0].p95Ms,null);
});
test("timeline joins concurrent module evidence and generations on monotonic offsets",()=>{
  const t=buildTimeline({page:{longtask:{details:[{offsetMs:50,durationMs:500}]},longFrame:{details:[{offsetMs:100,durationMs:300}]}},
    events:{actions:[],generation:{sessions:[{id:1,startMs:10,activeMs:600}]}},coreClock:{offsetMs:20},
    runtime:{longTasks:[{offsetMs:40,durationMs:500,activity:[{label:"a",overlapDurationMs:100},{label:"b",overlapDurationMs:100}]}]}});
  assert.equal(t.retainedBusyUnionMs,510);
  assert.equal(t.rows.find(x=>x.kind==="core-longtask").offsetMs,60);
  assert.ok(t.correlations.some(x=>x.related.length>=2));
});
