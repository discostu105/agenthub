// How reliably the servers behind the datasets answer. Some fail every second time for weeks, and one look a day does not show it.
// Each server that many datasets lead to gets three small tests a day, at different datasets. catalog/dienste.json keeps two weeks.
// Only errors of the server count: a dataset that is gone (404) says nothing about the rest.
import { join } from 'node:path';
import { loadSearchList } from './datensaetze.mjs';
import { CATALOG, DAY, isMain, isPublicHttpsUrl, readJson, today, writeJson } from './lib.mjs';
import { fetchWithTimeout, mapLimit, sleep } from './net.mjs';

const FILE = join(CATALOG, 'dienste.json');
const DAYS = 14;
const TESTS = 3;
const PAUSE = 10000;
const MIN_DATASETS = 20;

// A map service has one address for all its layers, a file server only its name.
export function serviceOf(url) {
  try {
    const { origin, pathname, search } = new URL(url);
    return /[?&](?:service|request)=/i.test(search) ? origin + pathname : origin;
  } catch {
    return undefined;
  }
}

export function servicesOf(datasets) {
  const links = new Map();
  for (const { links: [first] = [] } of datasets) {
    const url = first?.[1];
    const service = url && isPublicHttpsUrl(url) && serviceOf(url);
    if (service) (links.get(service) ?? links.set(service, []).get(service)).push(url);
  }
  return new Map([...links].filter(([, urls]) => urls.length >= MIN_DATASETS).sort(([a], [b]) => a.localeCompare(b)));
}

// Adds the tests of a day and forgets what is older than two weeks.
export function remember(days = [], day, results) {
  const failed = results.filter((ok) => !ok).length;
  const from = new Date(Date.parse(day) - (DAYS - 1) * DAY).toISOString().slice(0, 10);
  const same = days.find((d) => d.day === day);
  return [
    ...days.filter((d) => d.day !== day && d.day >= from),
    { day, tests: (same?.tests ?? 0) + results.length, failed: (same?.failed ?? 0) + failed },
  ];
}

// null for a server that works. One failure may be chance, and what failed only long ago is repaired.
export function verdict(days = []) {
  const recent = days.slice(-5);
  const tests = recent.reduce((n, d) => n + d.tests, 0);
  const failed = recent.reduce((n, d) => n + d.failed, 0);
  if (failed < 2 || failed / tests < 0.25) return null;
  return { answered: tests - failed, tests, since: recent[0].day };
}

export const loadServices = () => readJson(FILE, {});

const sentence = (service, { answered, tests, since }) =>
  answered || tests < 9
    ? `${new URL(service).host} often fails: it answered ${answered} of ${tests} tests since ${since}. If you get an error, wait a few seconds and try again, up to five times, and keep a copy of what you got.`
    : `${new URL(service).host} did not answer any of ${tests} tests since ${since}. It may be down or closed to servers abroad.`;

// (urls) => a sentence for whoever wants to load one of them, or undefined.
export function reliability(services = loadServices()) {
  const texts = new Map(
    Object.entries(services).flatMap(([service, days]) => {
      const found = verdict(days);
      return found ? [[service, sentence(service, found)]] : [];
    }),
  );
  return (urls) => urls.map((url) => texts.get(serviceOf(url))).find(Boolean);
}

async function answers(url) {
  try {
    const res = await fetchWithTimeout(url, {}, 20000);
    await res.body?.cancel(); // The status is enough, some layers have hundreds of megabytes.
    return res.status < 500;
  } catch {
    return false;
  }
}

if (isMain(import.meta.url)) {
  const old = loadServices();
  const results = await mapLimit([...servicesOf(loadSearchList().datasets)], 12, async ([service, urls]) => {
    const got = [];
    for (let i = 0; i < TESTS; i++) {
      if (i) await sleep(PAUSE);
      got.push(await answers(urls[Math.floor(Math.random() * urls.length)]));
    }
    return [service, got];
  });
  // If hardly anything answers, the fault is here.
  if (results.filter(([, got]) => got.some(Boolean)).length < results.length / 2) {
    console.log('Die meisten Server antworten nicht, das liegt wohl an uns. Der alte Stand bleibt.');
    process.exit(1);
  }
  const next = Object.fromEntries(results.map(([service, got]) => [service, remember(old[service], today(), got)]));
  writeJson(FILE, next);
  for (const [service, days] of Object.entries(next))
    if (verdict(days)) console.log(`  unzuverlässig: ${sentence(service, verdict(days))}`);
  console.log(`${results.length} Server geprüft.`);
}
