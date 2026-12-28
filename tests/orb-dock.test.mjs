import test from "node:test";
import assert from "node:assert/strict";
import {normalizeOrbItems,orbDockCardMarkup} from "../modules/orb-dock.js";

test("orb dock saves only exact safe stable identities, deduplicates, caps configuration",()=>{
  const item=(id,tag="BUTTON",parentId="$body")=>({name:"  球 "+id+"  ",ref:{kind:"id",id,tag,parentId}});
  const list=normalizeOrbItems([item("orb-a"),item("orb-a"),item("bad","script"),{ref:{kind:"selector",selector:"body *"}},{ref:{kind:"child",parentId:"wrap",tag:"BUTTON",classes:["orb",":not(*)"]}},{name:"直系球",ref:{kind:"child",parentId:"wrap",tag:"BUTTON",classes:["orb","launch"]}},...Array.from({length:80},(_,i)=>item("orb-"+i))]);
  assert.equal(list.length,60);
  assert.deepEqual(list[0],{id:"id:orb-a",name:"球 orb-a",ref:{kind:"id",id:"orb-a",tag:"BUTTON",parentId:"$body"}});
  assert.equal(list[1].id,"child:wrap:BUTTON:orb.launch");
  assert.ok(!list.some(x=>x.id.includes("bad")||x.id.includes(":not")));
});
test("display organization card is explicitly off by default and management is unavailable until enabled",()=>{
  const off=orbDockCardMarkup(),on=orbDockCardMarkup({enabled:true});
  assert.match(off,/lt-orbdock-open" type="button" disabled/);
  assert.doesNotMatch(off,/lt-orbdock-chk" checked/);
  assert.match(on,/lt-orbdock-chk" checked/);
  assert.doesNotMatch(on,/lt-orbdock-open" type="button" disabled/);
});
