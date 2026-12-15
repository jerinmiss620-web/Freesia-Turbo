import test from "node:test";
import assert from "node:assert/strict";
import {host} from "./helpers/host.mjs";
import {readReportBundle} from "../modules/tle-schema.js";

function fire(h,type,...selectors) {
  h.listeners.get(type)({target:{closest:s=>selectors.includes(s),value:"private-user-input"}});
}

for(const [scene,root] of [["characters","#rm_print_characters_block"],["worldbooks","#WorldInfo"]]) {
  test(scene+" scroll without a native trigger has its own window, no fabricated open",async()=>{
    const h=host();const lab=h.load();h.controls.scale.value=100;h.start(scene);
    fire(h,"click","#top-settings-holder");h.frame();
    h.tick(6000);fire(h,"scroll",root);assert.ok(lab.active());
    h.tick(80);fire(h,"scroll",root);h.tick(351);h.clean();
    const r=h.last();
    assert.equal(r.quality.status,"complete");assert.equal(r.guide.count,1);
    assert.equal(r.events.resource.scrollCount,2);assert.equal(r.guide.effectiveMs,430);
    assert.deepEqual(r.guide.windows.map(x=>x.kind),["resource-scroll"]);
    const exported=await h.exported(),record=readReportBundle(JSON.stringify(exported))[0];
    assert.deepEqual(record.detail.events.resource,r.events.resource);
    assert.equal(record.summary.metrics.panelMedianMs,null);
    assert.equal(record.summary.group,exported.summaries[0].group);
  });
  test(scene+" navigation, wrong drawer and isolated scroll are insufficient",()=>{
    const h=host();h.load();h.start(scene);
    fire(h,"click","#top-settings-holder");h.frame();
    const other=scene==="characters"?"#WorldInfo":"#rm_print_characters_block";
    fire(h,"input",other);fire(h,"scroll",other);fire(h,"scroll",other);
    fire(h,"scroll",root);h.tick(15000);h.clean();
    assert.equal(h.last().quality.status,"invalid");
    assert.equal(h.last().guide.count,0);assert.ok(h.last().issues.includes("no-signal"));
  });
  test(scene+" valid operations survive a missed or interrupted native transition",()=>{
    const h=host();h.load();h.start(scene);
    fire(h,"click",scene==="characters"?"#rightNavDrawerIcon":"#WIDrawerIcon");
    fire(h,"input",root);fire(h,"change",root);h.frame();h.tick(400);h.clean();
    const r=h.last();assert.equal(r.quality.status,"complete");assert.equal(r.guide.count,1);
    assert.equal(r.events.resource.inputCount,1);assert.equal(r.events.resource.changeCount,1);
    assert.ok(!JSON.stringify(r).includes("private-user-input"));
  });
}
test("character search outside the list takes priority over the navigation container",()=>{
  const h=host();h.load();h.start("characters");
  fire(h,"input","#character_search_bar","#top-settings-holder");h.frame();h.tick(400);h.clean();
  assert.equal(h.last().events.actions[0].kind,"characters");
  assert.equal(h.last().guide.windows[0].kind,"resource-input");
  assert.equal(h.last().quality.status,"complete");
});
test("worldbook selection without a click or input completes on change",()=>{
  const h=host();h.load();h.start("worldbooks");
  fire(h,"change","#world_editor_select");h.tick(400);h.clean();
  assert.equal(h.last().quality.status,"complete");assert.equal(h.last().guide.windows[0].kind,"resource-change");
});
test("one burst is one operation, later operations exclude time spent waiting",()=>{
  const h=host();const lab=h.load();h.controls.goal.value=3;h.start("worldbooks");
  for(let i=0;i<60;i++){fire(h,"scroll","#world_popup_entries_list");h.tick(10);}
  h.tick(2000);assert.ok(lab.active());
  fire(h,"input","#world_info_search");h.tick(1000);
  fire(h,"change","#world_editor_select");h.tick(351);h.clean();
  const r=h.last();
  assert.equal(r.guide.count,3);assert.equal(r.guide.effectiveMs,1060);
  assert.equal(r.events.resource.scrollCount,60);
  assert.deepEqual(r.guide.windows.map(x=>x.kind),["resource-scroll","resource-input","resource-change"]);
});
