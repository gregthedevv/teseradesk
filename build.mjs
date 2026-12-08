// Builds public/privy/ (the Privy sign-in bundle) from src/privy.js. Run by `npm run build`, and by Vercel on deploy.
import { build } from "esbuild";
import { rmSync, readdirSync } from "node:fs";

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

// The bundle is split: public/privy/privy.js is what every signed-in page needs, and the rest (wallet connectors and
// other parts Privy only uses sometimes) are separate files the browser fetches when they are needed.
const dir = "public/privy";
rmSync(dir, { recursive: true, force: true });
const result = await build({
  entryPoints: { privy: "src/privy.js" },
  outdir: dir,
  entryNames: "[name]",
  chunkNames: "chunk-[hash]",
  bundle: true,
  splitting: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2020"],
  legalComments: "none",
  logLevel: "warning",
  logLimit: 20,
  metafile: true,
  inject: ["src/shim.js"],
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  plugins: [optional]
});
// what the browser must fetch before sign-in works: the entry file and everything it imports directly
const outs = result.metafile.outputs, first = new Set();
(function walk(file) { if (first.has(file)) return; first.add(file); (outs[file].imports || []).forEach((i) => { if (i.kind === "import-statement" && outs[i.path]) walk(i.path); }); })(dir + "/privy.js");
const mb = (n) => (n / 1024 / 1024).toFixed(2) + " MB";
const sum = (list) => list.reduce((n, f) => n + outs[f].bytes, 0);
console.log("built " + readdirSync(dir).length + " files, " + mb(sum(Object.keys(outs))) + " in all");
console.log("needed up front: " + first.size + " files, " + mb(sum([...first])) + "; fetched later on demand: " + mb(sum(Object.keys(outs).filter((f) => !first.has(f)))));
if (stubbed.size) console.log("stubbed (not installed): " + [...stubbed].sort().join(", "));
