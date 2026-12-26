// Exercise the exact browser Worker source through a Node worker_threads
// adapter. Never execute an untrusted test pattern on the test/main thread.
import { Worker } from "node:worker_threads";
import fs from "node:fs";
const source = fs.readFileSync(new URL("../../modules/regex-worker.js", import.meta.url), "utf8");
export function createDiagnosticRunner() {
  let worker, id = 0;
  function close() { if (worker) { void worker.terminate(); worker = null; } }
  function run(pattern, flags, input, budgetMs, collectSpans) {
    if (!worker) worker = new Worker(`const {parentPort}=require('node:worker_threads');global.self={postMessage:m=>parentPort.postMessage(m)};${source};parentPort.on('message',data=>self.onmessage({data}));`, { eval: true });
    const w = worker;
    const job = ++id;
    return new Promise(resolve => {
      let timer, boot = setTimeout(() => finish({ok:false, timeout:true, coldStartTimeout:true, budgetMs}, true), 1500);
      const effectiveBudget = input.length >= 50000 ? Math.max(budgetMs, 280) : budgetMs;
      function finish(result, kill = false) {
        clearTimeout(timer); clearTimeout(boot);
        w.off("message", message); w.off("error", error);
        if (kill) close();
        resolve(result);
      }
      function message(m) {
        if (m.id !== job) return;
        if (m.type === "started") {
          clearTimeout(boot);
          timer = setTimeout(() => finish({ok:false, timeout:true, budgetMs:effectiveBudget}, true), effectiveBudget);
        } else finish(m);
      }
      function error(err) { finish({ok:false, error:String(err)}, true); }
      w.on("message", message); w.on("error", error);
      w.postMessage({id:job, source:pattern, flags, input, collectSpans});
    });
  }
  return { run, close };
}
