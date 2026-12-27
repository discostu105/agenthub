import { catalogErrors, loadEntries } from './lib.mjs';
import { loadOsm, osmErrors } from './osm.mjs';
import { loadRecipes, recipeErrors } from './recipes.mjs';

const loaded = loadEntries();
const recipes = loadRecipes();
const problems = [
  ...catalogErrors(loaded),
  ...osmErrors(loadOsm().osm, new Set(loaded.map((l) => l.entry?.id))),
  ...recipeErrors(recipes, new Set(loaded.map((l) => l.entry?.id))),
];
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} Problem(e) in ${loaded.length} Einträgen.`);
  process.exit(1);
}
console.log(`${loaded.length} Einträge gültig, ${Object.keys(recipes).length} APIs mit Aufrufanleitung.`);
