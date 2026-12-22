import { analyzeSource } from "./static-analysis.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ result: analyzeSource(...data) });
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};
