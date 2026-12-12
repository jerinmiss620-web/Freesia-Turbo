import {readFile,writeFile} from 'node:fs/promises';
const dir=new URL('../evidence/',import.meta.url);
const records=[];
for(const file of ['st-idle.json','st-generation.json']) {
  const bundle=JSON.parse(await readFile(new URL(file,dir),'utf8'));
  const scene=file==='st-idle.json'?'idle':'generation';
  const run=bundle.reports.findLast(r=>r.scene===scene);
  if(!run) throw Error('Missing '+scene);
  records.push({file,run});
}
await writeFile(new URL('attribution-coverage.json',dir),JSON.stringify({evidence:'ST-real-host',realHost:true,
  samples:records.map(({file,run:r})=>({file,scene:r.scene,core:r.after.version,loader:r.after.loader,
    quality:r.quality,coverage:r.runtime?.attribution?.coverage??null,
    verifiedModules:r.runtime?.attribution?.verifiedModules??[],sources:r.runtime?.attribution?.sources??[]})),
  limitations:['Coverage is exposed script duration, not CPU utilization.','Zero exposed script duration yields null percent.','No TT device tested.']},null,2)+'\n');
await writeFile(new URL('st-sampler-overhead.json',dir),JSON.stringify({evidence:'ST-real-host',realHost:true,
  targetRatio:0.005,samples:records.map(({file,run:r})=>({file,durationMs:r.durationMs,probe:r.page.overhead,
    reportProcessingMs:r.reportProcessingMs,withinProbeTarget:r.page.overhead.ratio<=0.005,
    core:r.runtime?.attribution ? Object.fromEntries(['longTaskObserverProcessingMs','longFrameObserverProcessingMs'].map(k=>[k,r.runtime.attribution[k]])):null})),
  limitations:['Probe timing excludes Core internal instrumentation, JSON export and UI rendering.','Real-host scenarios are not the synthetic stress workload.']},null,2)+'\n');
console.log(JSON.stringify(records.map(({file,run:r})=>({file,scene:r.scene,durationMs:r.durationMs,
  quality:r.quality.status,issues:r.issues,completed:r.events.generation.completed,
  host:r.events.counts,consistency:r.generationConsistency.status,overhead:r.page.overhead,
  coverage:r.runtime?.attribution?.coverage})),null,2));
