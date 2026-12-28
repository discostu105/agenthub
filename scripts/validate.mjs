import { catalogErrors, loadEntries } from './lib.mjs';
import { loadSearchList } from './datensaetze.mjs';
import { hintErrors, loadPitfalls, readHints } from './datenhinweise.mjs';
import { datasetIds, loadTopics, topicErrors } from './laenderthemen.mjs';
import { loadOsm, osmErrors } from './osm.mjs';
import { kindErrors, loadKinds } from './osm-orte.mjs';
import { guideErrors, loadGuides } from './wegweiser.mjs';
import { loadRecipes, recipeErrors } from './recipes.mjs';

const loaded = loadEntries();
const recipes = loadRecipes();
const problems = [
  ...catalogErrors(loaded),
  ...osmErrors(loadOsm().osm, new Set(loaded.map((l) => l.entry?.id))),
  ...recipeErrors(recipes, new Set(loaded.map((l) => l.entry?.id))),
  ...hintErrors(readHints()),
  ...topicErrors(loadTopics()),
  ...kindErrors(loadKinds()),
  ...guideErrors(loadGuides()),
];
// The portal may drop a dataset any day. That must not stop the daily run, but somebody should look at it.
const listed = new Set(loadSearchList().datasets.map((d) => d.id));
for (const id of Object.keys(loadPitfalls())) if (!listed.has(id)) console.warn(`datenhinweise.yaml: Datensatz ${id} gibt es nicht mehr.`);
for (const id of datasetIds(loadTopics())) if (!listed.has(id)) console.warn(`laenderthemen.yaml: Datensatz ${id} gibt es nicht mehr.`);
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} Problem(e) in ${loaded.length} Einträgen.`);
  process.exit(1);
}
console.log(`${loaded.length} Einträge gültig, ${Object.keys(recipes).length} APIs mit Aufrufanleitung.`);
