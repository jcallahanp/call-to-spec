// Bundles src/app.ts and copies the samples (transcripts + precomputed runs from ../samples/runs) into dist/.
// `node build.mjs` writes dist/; `node build.mjs --serve` also serves it at http://127.0.0.1:4173.
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
mkdirSync("dist/samples", { recursive: true });
cpSync("public", "dist", { recursive: true });
const samples = [
  { id: "larkspur-1", title: "Larkspur Home Goods · call 1", calls: ["staged-call-01.txt"], run: "samples/runs/larkspur-1" },
  { id: "larkspur-1-2", title: "Larkspur Home Goods · calls 1+2 merged", calls: ["staged-call-01.txt", "staged-call-02.txt"], run: "samples/runs/larkspur-1-2" },
  { id: "bramble-1", title: "Bramble Health Clinics · call 1 (held out)", calls: ["staged-call-03.txt"], run: "samples/runs/bramble-1" },
];
const index = [];
for (const s of samples) {
  const dir = root + s.run;
  if (!existsSync(dir + "/requirements.json")) throw new Error(`missing sample run: ${s.run}`);
  writeFileSync(`dist/samples/${s.id}.json`, JSON.stringify({
    title: s.title,
    transcripts: s.calls.map((c) => readFileSync(root + "samples/" + c, "utf8")),
    record: JSON.parse(readFileSync(dir + "/requirements.json", "utf8")),
    checks: JSON.parse(readFileSync(dir + "/checks.json", "utf8")),
  }));
  index.push({ id: s.id, title: s.title });
}
writeFileSync("dist/samples/index.json", JSON.stringify(index));
const opts = { entryPoints: ["src/app.ts"], bundle: true, minify: true, format: "esm", outfile: "dist/app.js", target: "es2022" };
if (process.argv.includes("--serve")) {
  const ctx = await esbuild.context(opts); await ctx.serve({ servedir: "dist", host: "127.0.0.1", port: 4173 });
  console.log("serving dist/ at http://127.0.0.1:4173 (Ctrl+C to stop)");
} else { await esbuild.build(opts); console.log("built dist/"); }
