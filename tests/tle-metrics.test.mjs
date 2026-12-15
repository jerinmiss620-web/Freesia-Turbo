import test from "node:test";
import assert from "node:assert/strict";
import {TopK, Generations, Interactions, generationConsistency, unionMs, quality} from "../modules/tle-metrics.js";

test("Top-K keeps late worst duration, blocking, layout and endpoints under pressure",()=>{
  const t=new TopK();
  for(let i=0;i<10000;i++) t.add({offsetMs:i,durationMs:i===9000?900:1,blockingMs:i===9001?800:0,forcedLayoutMs:i===9002?700:0});
  const s=t.snapshot();
  assert.equal(s.count,10000);assert.equal(s.totalMs,10899);assert.ok(s.details.length<=64);
  for(const i of [0,9000,9001,9002,9999]) assert.ok(s.details.some(x=>x.offsetMs===i));
  assert.equal(s.dropped,10000-s.details.length);
});
test("generation duplicates, stop/end, consecutive and superseded sessions are distinct",()=>{
  const g=new Generations();
  g.event("GENERATION_STARTED",0);g.event("GENERATION_STARTED",0);
  g.event("STREAM_TOKEN_RECEIVED",10);g.event("STREAM_TOKEN_RECEIVED",30);
  g.event("GENERATION_STOPPED",40);g.event("GENERATION_ENDED",41);
  g.event("GENERATION_STARTED",50);g.event("GENERATION_ENDED",70);
  g.event("GENERATION_STARTED",80);g.event("GENERATION_STARTED",90);
  const r=g.finish(100);
  assert.equal(r.duplicateStarts,1);assert.equal(r.completed,1);assert.equal(r.stopped,1);
  assert.equal(r.interrupted,1);assert.equal(r.orphanEnds,0);
  assert.deepEqual(r.sessions.map(x=>x.status),["stopped","completed","superseded","sample-ended"]);
  assert.equal(r.sessions[0].maxStreamGapMs,20);assert.equal(r.sessions[0].streamHz,50);
});
test("generation bounds and unavailable consistency do not fabricate zero",()=>{
  const g=new Generations(8);
  for(let i=0;i<500;i++) {g.event("GENERATION_STARTED",i*2);g.event("GENERATION_ENDED",i*2+1);}
  const r=g.finish(1000);assert.equal(r.sessions.length,8);assert.equal(r.completed,500);assert.equal(r.dropped,492);
  assert.equal(generationConsistency({},null).status,"unavailable");
  assert.equal(generationConsistency({GENERATION_STARTED:2},{startedCount:1}).differences[0].delta,1);
});
test("interaction IDs remain deduplicated across batches; overflow is explicit",()=>{
  const a=new Interactions(2);
  const entry={interactionId:1,name:"click",startTime:0,duration:100,processingStart:10,processingEnd:30};
  a.add(entry,0);a.add({...entry,interactionId:2},0);a.add(entry,0);
  assert.equal(a.snapshot().count,2);assert.equal(a.snapshot().totalMs,200);
  a.add({...entry,interactionId:3},0);a.add({...entry,interactionId:0},0);
  const s=a.snapshot();assert.equal(s.count,null);assert.equal(s.overflowEvents,1);assert.equal(s.unidentifiedEvents,1);
});
test("overlapping durations use interval union and partial runs keep valid generations",()=>{
  assert.equal(unionMs([{offsetMs:0,durationMs:100},{offsetMs:50,durationMs:100}]),150);
  assert.equal(quality({durationMs:12,requestedSeconds:30,issues:["short"],events:{generation:{completed:2}}}).generation.completed,2);
});
