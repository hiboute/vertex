#!/usr/bin/env node
/**
 * Run the Studio test set (bench.js) from a shell, as the person whose
 * DSH_HOME holds the results, with the console env the harness has:
 *
 *   node studio/bench.mjs [--cases packshot,edit_couch] [--variants after] [--stop]
 *
 * Starts the studio when it is off (as a job with autoStart does), prints one
 * line per job, and with --stop stops the studio at the end so the Sparks go
 * back to the language model. The Studio page's Test set tab shows the run.
 */
import { createStudioConsole } from './console.js';
import { createStudio } from './state.js';
import { CASES, VARIANTS, runBench } from './bench.js';

const args = process.argv.slice(2);
const opt = (name) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : null;
};
if (args.includes('--help')) {
	console.log(`Cases: ${CASES.map((c) => c.id).join(', ')}\nVariants: ${VARIANTS.join(', ')}`);
	process.exit(0);
}
const consoleClient = createStudioConsole();
const studio = createStudio(consoleClient);
const report = await runBench({
	console: consoleClient,
	studio,
	cases: opt('cases')?.split(',') ?? null,
	variants: opt('variants')?.split(',') ?? VARIANTS,
	log: (line) => console.log(line),
});
const all = report.cases.flatMap((c) => Object.values(c.variants));
const failed = all.filter((v) => v.checks.some((x) => !x.ok)).length;
console.log(`Run ${report.run}: ${all.length - failed} of ${all.length} pass every check.`);
if (args.includes('--stop')) {
	const { status, data } = await studio.stop();
	console.log(`Studio stop: ${status} ${JSON.stringify(data).slice(0, 200)}`);
}
process.exit(0);
