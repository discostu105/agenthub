// Topics that every state publishes on its own, or does not: catalog/laenderthemen.yaml, served as api/v1/laenderthemen.json.
// A search for "Kindergarten Burgenland" gets the checked answer for the state first, even if that answer is "nothing found".
import { fold } from '../site/search.js';
import { STATES } from './orte.mjs';

const PAGE = 'https://agenthub.at/laender/';
const wordsOf = (text) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

// The topic with a word in the question. "search" holds beginnings of words, those with a space are looked for as a whole.
export function topicFor(query, topics = []) {
  const words = wordsOf(query);
  const text = words.join(' ');
  return topics.find((t) => t.search.some((s) => (s.includes(' ') ? text.includes(s) : words.some((w) => w.startsWith(s)))));
}

const LABEL = {
  data: 'published',
  partial: 'only partly published',
  none: 'nothing found on data.gv.at',
};

/** @param {string} query @param {{ land: string } | null} place @param {any[]} [topics] */
export function byState(query, place, topics) {
  const topic = topicFor(query, topics);
  if (!topic) return undefined;
  const own = place && topic.states[place.land];
  const listed = (status) => STATES.filter((s) => topic.states[s]?.status === status);
  return {
    topic: topic.title,
    checked: topic.checked,
    ...(own
      ? { state: place.land, status: LABEL[own.status], sources: own.sources, note: own.note }
      : { published: listed('data'), partly: listed('partial') }),
    // Whoever has a source for the state does not need the way around it.
    ...(own && own.status === 'data' ? {} : { nothing_found: own ? undefined : listed('none'), nationwide: topic.nationwide }),
    ...(own && own.status !== 'data' ? { published_elsewhere: listed('data') } : {}),
    all_states: `${PAGE}${topic.id}/`,
    all_states_json: 'https://agenthub.at/api/v1/laenderthemen.json',
  };
}
