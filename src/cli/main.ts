import { main } from "./run.js";
import { runExtract } from "./extract.js";

const argv = process.argv.slice(2);
process.exitCode = argv[0] === "extract" ? await runExtract(argv.slice(1)) : main(argv);
