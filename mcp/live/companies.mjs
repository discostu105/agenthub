// Companies with an LEI, from GLEIF.
import { MINUTE, clampInt, list, load, viennaDay } from './shared.mjs';

const CREDIT = { source: 'GLEIF, Global LEI Index', license: 'CC0 1.0' };
const LEI = 'https://api.gleif.org/api/v1/lei-records';

// Codes of the ISO 20275 list for legal forms in Austria.
const LEGAL_FORMS = {
  AXSB: 'Gesellschaft mit beschränkter Haftung',
  EQOV: 'Aktiengesellschaft',
  ONF1: 'Kommanditgesellschaft',
  JTAV: 'Offene Gesellschaft',
  BCSV: 'Flexible Kapitalgesellschaft',
  ECWU: 'Einzelunternehmer',
  G3R6: 'Einzelkaufmann',
  '5WWO': 'Privatstiftung',
  DX6Z: 'Verein',
  JJYT: 'Körperschaft öffentlichen Rechts',
  NIJH: 'Erwerbs- und Wirtschaftsgenossenschaft',
  O65B: 'Europäische Gesellschaft (SE)',
  UI81: 'Gesellschaft des bürgerlichen Rechts',
};

// "FN 066209 t" becomes both spellings found in the data: 66209t and 066209t.
export function registerNumbers(input) {
  const m = /^(?:fn)?0*(\d{1,6})([a-z])$/.exec(
    String(input)
      .toLowerCase()
      .replace(/[\s.-]/g, ''),
  );
  return m ? [...new Set([m[1] + m[2], m[1].padStart(6, '0') + m[2]])] : null;
}

async function companyLookup(args, ctx) {
  const number = String(args?.register_number ?? '').trim();
  const name = String(args?.name ?? '')
    .trim()
    .slice(0, 100);
  const limit = clampInt(args?.limit, 1, 20, 5);
  const ask = (filter, value) =>
    load(`${LEI}?${new URLSearchParams({ 'filter[entity.legalAddress.country]': 'AT', [filter]: value, 'page[size]': String(limit) })}`, {
      ...ctx,
      ttl: 60 * MINUTE,
      what: 'GLEIF',
    });
  let body;
  if (number) {
    const spellings = registerNumbers(number);
    if (!spellings) throw new Error('register_number must be up to six digits and a letter, e.g. "FN 66209t".');
    body = await ask('filter[entity.registeredAs]', spellings.join(','));
  } else {
    if (name.length < 2) throw new Error('name or register_number is required.');
    body = await ask('filter[entity.legalName]', name);
    // The full text also covers former and trading names.
    if (!list(body.data).length) body = await ask('filter[fulltext]', name);
  }
  const companies = list(body.data).map(({ attributes: { lei, entity, registration } }) => {
    const { addressLines, postalCode, city } = entity.legalAddress ?? {};
    const form = entity.legalForm ?? {};
    return {
      name: entity.legalName?.name,
      legal_form: LEGAL_FORMS[form.id] ?? form.other ?? undefined,
      register_number: entity.registeredAs ?? undefined,
      lei,
      status: entity.status,
      address: [...list(addressLines), [postalCode, city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      founded: entity.creationDate ? viennaDay(new Date(entity.creationDate)) : undefined,
      checked: registration?.lastUpdateDate?.slice(0, 10),
    };
  });
  return {
    total: body.meta?.pagination?.total ?? companies.length,
    companies,
    hint: companies.length
      ? undefined
      : 'No company with an LEI matches. Many Austrian companies have none; the full register is the Firmenbuch (catalog entry firmenbuch-hvd, needs a key).',
    ...CREDIT,
  };
}

export default {
  entry: 'gleif-lei',
  tools: [
    {
      name: 'company_lookup',
      description:
        'Look up an Austrian company by name or company register number (Firmenbuchnummer): legal form, address, register number, LEI, status. Covers only companies with an LEI (about 50,000, mostly those active on financial markets), so no hit does not mean that the company does not exist. No owners, managers or accounts.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Company name or part of it, e.g. "voestalpine".' },
          register_number: { type: 'string', description: 'Firmenbuchnummer, e.g. "FN 66209t". Takes precedence over name.' },
          limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
        },
      },
      run: companyLookup,
    },
  ],
};
