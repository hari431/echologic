import { DurableGenerationBudget } from "../../src/extract/durable-budget.ts";

const [usageLogPath, statePath, limitRaw, attemptsRaw] = process.argv.slice(2);
const budget = new DurableGenerationBudget({
  limit: Number(limitRaw),
  usageLogPath: usageLogPath,
  statePath: statePath,
});
let reserved = 0;
for (let index = 0; index < Number(attemptsRaw); index += 1) {
  if (await budget.tryReserve()) reserved += 1;
}
process.stdout.write(JSON.stringify({ reserved }));
