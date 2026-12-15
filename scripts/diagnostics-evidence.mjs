// Deterministic diagnostic fixtures, explicitly NOT ST/TT real-host samples.
import {mkdir,writeFile} from "node:fs/promises";
import {host} from "../tests/helpers/host.mjs";
import {attributionReport} from "../modules/tle-analysis.js";
const output=new URL("../evidence/",import.meta.url);
await mkdir(output,{recursive:true});
for(const scene of ["idle","generation"]) {
  const h=host();h.load();h.start(scene);
  if(scene==="generation") {
    h.ctx.eventSource.emit("gen");
    for(let i=0;i<50;i++){h.tick(20);h.ctx.eventSource.emit("stream");}
    h.observers[0].queue.push({startTime:400,duration:120});
    h.ctx.eventSource.emit("end");h.tick(14000);
  } else h.tick(15000);
  h.clean();
  const result=await h.exported();
  result.evidence={type:"synthetic-contract-fixture",realHost:false,clock:"deterministic",note:"Not a SillyTavern/TauriTavern acceptance sample"};
  await writeFile(new URL(scene+"-synthetic.json",output),JSON.stringify(result,null,2)+"\n");
}
const attribution=attributionReport({scriptDurationMs:1000,framesProcessed:12,framesWithScriptEvidence:10,
  sources:[{sourceId:"s1",totalDurationMs:600},{sourceId:"s2",totalDurationMs:250,owner:"extension",evidence:"same-origin-extension-path"},{sourceId:"s3",totalDurationMs:150}],
  functions:[{sourceId:"s1",moduleId:"fixture.module",moduleVersion:"1.0.0",evidence:"verified-loader-registration",totalDurationMs:600}]});
await writeFile(new URL("attribution-coverage-synthetic.json",output),JSON.stringify({evidence:"synthetic-contract-fixture",realHost:false,
  coverage:attribution.coverage,unobservedFrames:2,realHostCoverage:null},null,2)+"\n");
console.log("Wrote explicitly synthetic idle/generation samples and attribution coverage fixture.");
