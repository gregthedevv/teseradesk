// Some wallet libraries expect Node's Buffer and process to exist. Browsers have neither.
import { Buffer as B } from "buffer";
export const Buffer = B;
export const process = { env: {}, browser: true, version: "", versions: {}, argv: [], platform: "browser",
  nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)), cwd: () => "/" };
