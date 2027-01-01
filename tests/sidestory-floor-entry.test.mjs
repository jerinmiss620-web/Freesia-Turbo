import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createSideStoryReader} from "../modules/sidestory-reader.js";

// Minimal DOM/observer test double for the real controller. Actual browser
// coverage lives in fixtures/sidestory-browser.html.
test("entry only mounts inside latest mes_text; reattaches locally without polling or subtree scans",async()=>{
  const observers=[],tasks=new Map();let nextTask=0;
  const mutations=[];
  class Element {
    constructor(cls="",id="",mesid=null){this.className=cls;this.id=id;this.mesid=mesid;this.children=[];this.attributes=new Map();this.dataset={};this.nodeType=1;this.parentElement=null;this.textContent="";this.hidden=false;this.title="";this.classList={contains:name=>this.className.split(" ").includes(name)};}
    get lastChild(){return this.children.at(-1)||null;}
    contains(node){return this===node||this.children.some(child=>child.contains(node));}
    append(node){node.remove();this.children.push(node);node.parentElement=this;mutations.push({target:this,addedNodes:[node],removedNodes:[]});}
    remove(){if(!this.parentElement)return;const parent=this.parentElement;parent.children.splice(parent.children.indexOf(this),1);this.parentElement=null;mutations.push({target:parent,addedNodes:[],removedNodes:[this]});}
    setAttribute(k,v){this.attributes.set(k,String(v));}
    getAttribute(k){return this.attributes.get(k)??null;}
    set innerHTML(markup){for(const match of markup.matchAll(/class="(ft-sr-entry-[^"]+)"/g)){const child=new Element(match[1]);this.append(child);}}
    querySelector(selector){
      const direct=selector.startsWith(":scope > "),query=selector.replace(":scope > ","");
      const matches=node=>query.startsWith("#")?node.id===query.slice(1):query.startsWith(".mes[mesid=")?node.classList.contains("mes")&&node.mesid===Number(query.match(/mesid="(\d+)"/)[1]):query.startsWith(".")&&node.classList.contains(query.slice(1));
      for(const child of this.children){if(matches(child))return child;if(!direct){const found=child.querySelector(query);if(found)return found;}}
      return null;
    }
  }
  class Observer {
    constructor(fn){this.fn=fn;this.targets=new Map();observers.push(this);}
    observe(node,options){assert.deepEqual(options,{childList:true});this.targets.set(node,options);}
    disconnect(){this.targets.clear();}
  }
  const host=new Element("","chat"),row=new Element("mes","",0),block=new Element("mes_block"),swipe=new Element("swipe_right");
  host.append(row);row.append(block);block.append(swipe);
  const ctx={chat:[{name:"角色",mes:"正文<sidestory>番外</sidestory>",swipe_id:0}],chatId:"fixture",eventSource:new EventEmitter()};
  const settingsStore={get:(_key,d)=>d,set(){}},isolation={snapshot:()=>({requested:true,active:true,tags:["sidestory"]})};
  const win={document:{getElementById:id=>id==="chat"?host:host.querySelector("#"+id),createElement:()=>new Element()},MutationObserver:Observer,addEventListener(){},removeEventListener(){},setTimeout(fn){tasks.set(++nextTask,fn);return nextTask;},clearTimeout(id){tasks.delete(id);}};
  async function settle(){
    for(let i=0;i<12;i++){
      await Promise.resolve();
      const records=mutations.splice(0);
      for(const ob of observers){const actual=records.filter(r=>ob.targets.has(r.target));if(actual.length)ob.fn(actual);}
      for(const [id,fn] of [...tasks]){tasks.delete(id);fn();}
      if(!mutations.length&&!tasks.size&&i>2)break;
    }
  }
  const reader=createSideStoryReader({win,context:()=>ctx,isolation,settingsStore});
  reader.syncStatus();await settle();
  assert.equal(host.querySelector("#ft-sidestory-floor-entry"),null,"must never fall back to mes_block");
  assert.equal(observers.length,1);
  const text=new Element("mes_text");block.append(text);await settle();
  const entry=text.querySelector("#ft-sidestory-floor-entry");
  assert.ok(entry);assert.equal(entry.parentElement,text);assert.equal(text.lastChild,entry);
  assert.equal(entry.querySelector(".ft-sr-entry-count").textContent,"1 篇");
  assert.deepEqual([...observers[0].targets.keys()],[host,row,block,text]);
  assert.equal(tasks.size,0);
  entry.remove();await settle();assert.equal(text.lastChild,entry,"native body repaint lost entry");
  text.append(new Element("native-tail"));await settle();assert.equal(text.lastChild,entry,"entry must follow actual body");
  text.remove();await settle();assert.equal(host.querySelector("#ft-sidestory-floor-entry"),null);
  const nextText=new Element("mes_text");block.append(nextText);await settle();
  const restored=nextText.querySelector("#ft-sidestory-floor-entry");assert.ok(restored);
  // A new latest row replaces all observed floor targets. Old floor activity cannot queue work.
  ctx.chat.push({name:"角色",mes:"正文<sidestory>新的番外</sidestory>",swipe_id:0});
  const nextRow=new Element("mes","",1),nextBlock=new Element("mes_block"),lastText=new Element("mes_text");
  nextRow.append(nextBlock);nextBlock.append(lastText);host.append(nextRow);await settle();
  assert.equal(lastText.querySelector("#ft-sidestory-floor-entry"),restored);
  assert.equal(nextText.querySelector("#ft-sidestory-floor-entry"),null);
  assert.deepEqual([...observers[0].targets.keys()],[host,nextRow,nextBlock,lastText]);
  nextText.append(new Element("ignored"));await settle();assert.equal(tasks.size,0);
  reader.destroy();await settle();assert.equal(host.querySelector("#ft-sidestory-floor-entry"),null);assert.equal(observers[0].targets.size,0);
});

test("yields lastChild when a third-party footer bar keeps re-pinning itself (no ping-pong loop)",async()=>{
  const observers=[],tasks=new Map(),mutations=[];let nextTask=0;
  class Element {
    constructor(cls="",id="",mesid=null){this.className=cls;this.id=id;this.mesid=mesid;this.children=[];this.attributes=new Map();this.dataset={};this.nodeType=1;this.parentElement=null;this.textContent="";this.hidden=false;this.title="";this.classList={contains:name=>this.className.split(" ").includes(name)};}
    get lastChild(){return this.children.at(-1)||null;}
    get lastElementChild(){return this.children.at(-1)||null;}
    contains(node){return this===node||this.children.some(child=>child.contains(node));}
    append(node){node.remove();this.children.push(node);node.parentElement=this;mutations.push({target:this,addedNodes:[node],removedNodes:[]});}
    appendChild(node){this.append(node);return node;}
    remove(){if(!this.parentElement)return;const parent=this.parentElement;parent.children.splice(parent.children.indexOf(this),1);this.parentElement=null;mutations.push({target:parent,addedNodes:[],removedNodes:[this]});}
    setAttribute(k,v){this.attributes.set(k,String(v));}
    getAttribute(k){return this.attributes.get(k)??null;}
    set innerHTML(markup){for(const match of markup.matchAll(/class="(ft-sr-entry-[^"]+)"/g)){const child=new Element(match[1]);this.append(child);}}
    querySelector(selector){
      const direct=selector.startsWith(":scope > "),query=selector.replace(":scope > ","");
      const matches=node=>query.startsWith("#")?node.id===query.slice(1):query.startsWith(".mes[mesid=")?node.classList.contains("mes")&&node.mesid===Number(query.match(/mesid="(\d+)"/)[1]):query.startsWith(".")&&node.classList.contains(query.slice(1));
      for(const child of this.children){if(matches(child))return child;if(!direct){const found=child.querySelector(query);if(found)return found;}}
      return null;
    }
  }
  class Observer {
    constructor(fn){this.fn=fn;this.targets=new Map();observers.push(this);}
    observe(node){this.targets.set(node,true);}
    disconnect(){this.targets.clear();}
  }
  const host=new Element("","chat"),row=new Element("mes","",0),block=new Element("mes_block"),text=new Element("mes_text");
  host.append(row);row.append(block);block.append(text);
  const backBar=new Element("he-back-bar");
  const ctx={chat:[{name:"角色",mes:"开场白正文",swipe_id:1}],chatId:"he-fixture",eventSource:new EventEmitter()};
  const settingsStore={get:(_key,d)=>d,set(){}},isolation={snapshot:()=>({requested:true,active:true,tags:["sidestory"]})};
  const win={document:{getElementById:id=>id==="chat"?host:host.querySelector("#"+id),createElement:()=>new Element()},MutationObserver:Observer,addEventListener(){},removeEventListener(){},setTimeout(fn){tasks.set(++nextTask,fn);return nextTask;},clearTimeout(id){tasks.delete(id);}};
  let backMoves=0;
  function thirdPartyEnsure(){
    if(backBar.parentElement===text&&text.lastElementChild!==backBar){
      backMoves++;
      text.appendChild(backBar);
    }
  }
  async function settle(limit=20){
    for(let i=0;i<limit;i++){
      await Promise.resolve();
      const records=mutations.splice(0);
      for(const ob of observers){const actual=records.filter(r=>ob.targets.has(r.target));if(actual.length)ob.fn(actual);}
      if(records.some(r=>r.target===text))thirdPartyEnsure();
      for(const [id,fn] of [...tasks]){tasks.delete(id);fn();}
      if(!mutations.length&&!tasks.size&&i>2)return i;
    }
    return limit;
  }
  const reader=createSideStoryReader({win,context:()=>ctx,isolation,settingsStore});
  reader.syncStatus();await settle();
  const entry=text.querySelector("#ft-sidestory-floor-entry");
  assert.ok(entry);
  // External footer bar starts appending and aggressively reclaiming lastElementChild.
  text.appendChild(backBar);
  const rounds=await settle(20);
  assert.ok(rounds<12,"must settle promptly instead of ping-ponging forever");
  assert.ok(backMoves<=3,"third-party script must stop bouncing after reader yields");
  assert.equal(entry.parentElement,text,"reader entry stays mounted and clickable");
  assert.equal(backBar.parentElement,text,"external footer stays mounted and clickable");
  assert.equal(text.lastChild,backBar,"reader yielded lastChild to external footer");
  assert.equal(tasks.size,0);
  // Once external footer is removed, reader cleanly resumes trailing position on next repaint.
  backBar.remove();
  text.append(new Element("native-tail"));await settle();
  assert.equal(text.lastChild,entry);
  reader.destroy();
});
