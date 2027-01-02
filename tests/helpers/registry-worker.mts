import { readFileSync } from "node:fs";
import { ModelRegistry } from "../../src/registry/model-registry.js";

const storeDir = process.argv[2];
const modelPath = process.argv[3];
if (storeDir === undefined || modelPath === undefined) {
  console.error("usage: registry-worker.mts <storeDir> <modelPath>");
  process.exit(2);
}
const registry = new ModelRegistry({ rootDir: process.cwd(), storeDir });
const model = JSON.parse(readFileSync(modelPath, "utf8")) as unknown;
const result = registry.register({ model, provenance: "offline-import", importedFrom: modelPath });
console.log(JSON.stringify({ status: result.status, id: result.status === "registered" || result.status === "duplicate" ? result.id : null }));
