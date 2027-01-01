import { loadLocalEnv } from "../extract/env.js";

loadLocalEnv();

const argv = process.argv.slice(2);
if (argv[0] === "extract") {
  const { runExtract } = await import("./extract.js");
  process.exitCode = await runExtract(argv.slice(1));
} else if (argv[0] === "verify") {
  const { runVerify } = await import("./verify.js");
  process.exitCode = runVerify(argv.slice(1));
} else {
  const { main } = await import("./run.js");
  process.exitCode = main(argv);
}
