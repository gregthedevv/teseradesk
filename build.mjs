// Builds public/privy.js (the Privy sign-in bundle) from src/privy.js. Run by `npm run build`, and by Vercel on deploy.
import { build } from "esbuild";
import { statSync } from "node:fs";

const stubbed = new Set();
// Privy lists some packages as optional (Solana and others). They are not installed, so any import that cannot
// be found is replaced by a stub that only fails if that feature is actually used.
const optional = {
  name: "optional-packages",
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, async (args) => {
      if (args.pluginData && args.pluginData.checked) return null;
      if (args.kind === "entry-point") return null;
      const r = await b.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: { checked: true } });
      if (!r.errors.length) return r;
      stubbed.add(args.path);
      return { path: args.path, namespace: "missing" };
    });
    b.onLoad({ filter: /.*/, namespace: "missing" }, (args) => ({
      loader: "js",
      contents: `module.exports = new Proxy({}, { get: (t, k) => k === "__esModule" ? false : function () { throw new Error(${JSON.stringify("Not available on this site: " + args.path)}); } });`
    }));
  }
};

const out = "public/privy.js";
await build({
  entryPoints: ["src/privy.js"],
  outfile: out,
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  legalComments: "none",
  logLevel: "warning",
  logLimit: 20,
  inject: ["src/shim.js"],
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  plugins: [optional]
});
console.log("built " + out + ": " + (statSync(out).size / 1024 / 1024).toFixed(2) + " MB");
if (stubbed.size) console.log("stubbed (not installed): " + [...stubbed].sort().join(", "));
