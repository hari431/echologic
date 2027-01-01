import { main } from "./run.js";
import { runExtract } from "./extract.js";
import { runVerify } from "./verify.js";

const argv = process.argv.slice(2);
if (argv[0] === "extract") process.exitCode = await runExtract(argv.slice(1));
else if (argv[0] === "verify") process.exitCode = runVerify(argv.slice(1));
else process.exitCode = main(argv);
