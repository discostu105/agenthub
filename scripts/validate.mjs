import { loadEntries, catalogErrors } from './lib.mjs';

const loaded = loadEntries();
const problems = catalogErrors(loaded);
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} Problem(e) in ${loaded.length} Einträgen.`);
  process.exit(1);
}
console.log(`${loaded.length} Einträge gültig.`);
