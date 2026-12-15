import test from "node:test";
import assert from "node:assert/strict";
import {selectLiveTleLoader} from "../modules/turbo-suite.js";

test("active Stable loader wins over a stale Test loader global",()=>{
  const testLoader={version:"2.0.5",diagnostics:{activeVersion:null,channel:"test",destroyed:false}};
  const stableLoader={version:"2.0.5",diagnostics:{activeVersion:"0.3.369",channel:"stable",destroyed:false}};
  const selected=selectLiveTleLoader({
    __TLE_REMOTE_LOADER_TEST_V1__:testLoader,
    __TLE_REMOTE_LOADER_STABLE_V1__:stableLoader
  });
  assert.equal(selected.loader,stableLoader);
  assert.equal(selected.ambiguous,false);
});

test("multiple active or indistinguishable loader globals are marked ambiguous",()=>{
  const testLoader={diagnostics:{activeVersion:"0.3.479",channel:"test",destroyed:false}};
  const stableLoader={diagnostics:{activeVersion:"0.3.369",channel:"stable",destroyed:false}};
  assert.deepEqual(selectLiveTleLoader({
    __TLE_REMOTE_LOADER_TEST_V1__:testLoader,
    __TLE_REMOTE_LOADER_STABLE_V1__:stableLoader
  }),{loader:null,ambiguous:true});
  assert.deepEqual(selectLiveTleLoader({
    __TLE_REMOTE_LOADER_TEST_V1__:{diagnostics:{channel:"test",destroyed:false}},
    __TLE_REMOTE_LOADER_STABLE_V1__:{diagnostics:{channel:"stable",destroyed:false}}
  }),{loader:null,ambiguous:true});
});
