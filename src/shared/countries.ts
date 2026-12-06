/**
 * Countries: what a country list's options name, and which dial code is whose.
 *
 * A dial-code list often shows plain country names ("Israel"), a country list may
 * carry ISO codes as its values ("IL", "ISR"), flags, or the names in the page's
 * language ("ישראל"). The profile keeps one country and one international number;
 * this is what joins them to whatever a list shows.
 *
 * Names are not kept here: `Intl.DisplayNames` says them in any language, so
 * nothing needs maintaining but the codes. A handful of other names that lists
 * write (the ISO long forms, "USA", "Holland") are aliases.
 *
 * Fail closed: a word that could be two countries ("Korea", "Congo") is none.
 */

/** ISO 3166-1 alpha-2, alpha-3 and the E.164 country code, one country per entry. */
const TABLE = `
AF AFG 93|AX ALA 358|AL ALB 355|DZ DZA 213|AS ASM 1|AD AND 376|AO AGO 244|AI AIA 1|AQ ATA 672|AG ATG 1
AR ARG 54|AM ARM 374|AW ABW 297|AU AUS 61|AT AUT 43|AZ AZE 994|BS BHS 1|BH BHR 973|BD BGD 880|BB BRB 1
BY BLR 375|BE BEL 32|BZ BLZ 501|BJ BEN 229|BM BMU 1|BT BTN 975|BO BOL 591|BQ BES 599|BA BIH 387|BW BWA 267
BR BRA 55|IO IOT 246|VG VGB 1|BN BRN 673|BG BGR 359|BF BFA 226|BI BDI 257|KH KHM 855|CM CMR 237|CA CAN 1
CV CPV 238|KY CYM 1|CF CAF 236|TD TCD 235|CL CHL 56|CN CHN 86|CX CXR 61|CC CCK 61|CO COL 57|KM COM 269
CG COG 242|CD COD 243|CK COK 682|CR CRI 506|CI CIV 225|HR HRV 385|CU CUB 53|CW CUW 599|CY CYP 357|CZ CZE 420
DK DNK 45|DJ DJI 253|DM DMA 1|DO DOM 1|EC ECU 593|EG EGY 20|SV SLV 503|GQ GNQ 240|ER ERI 291|EE EST 372
SZ SWZ 268|ET ETH 251|FK FLK 500|FO FRO 298|FJ FJI 679|FI FIN 358|FR FRA 33|GF GUF 594|PF PYF 689|GA GAB 241
GM GMB 220|GE GEO 995|DE DEU 49|GH GHA 233|GI GIB 350|GR GRC 30|GL GRL 299|GD GRD 1|GP GLP 590|GU GUM 1
GT GTM 502|GG GGY 44|GN GIN 224|GW GNB 245|GY GUY 592|HT HTI 509|HN HND 504|HK HKG 852|HU HUN 36|IS ISL 354
IN IND 91|ID IDN 62|IR IRN 98|IQ IRQ 964|IE IRL 353|IM IMN 44|IL ISR 972|IT ITA 39|JM JAM 1|JP JPN 81
JE JEY 44|JO JOR 962|KZ KAZ 7|KE KEN 254|KI KIR 686|XK XKX 383|KW KWT 965|KG KGZ 996|LA LAO 856|LV LVA 371
LB LBN 961|LS LSO 266|LR LBR 231|LY LBY 218|LI LIE 423|LT LTU 370|LU LUX 352|MO MAC 853|MG MDG 261|MW MWI 265
MY MYS 60|MV MDV 960|ML MLI 223|MT MLT 356|MH MHL 692|MQ MTQ 596|MR MRT 222|MU MUS 230|YT MYT 262|MX MEX 52
FM FSM 691|MD MDA 373|MC MCO 377|MN MNG 976|ME MNE 382|MS MSR 1|MA MAR 212|MZ MOZ 258|MM MMR 95|NA NAM 264
NR NRU 674|NP NPL 977|NL NLD 31|NC NCL 687|NZ NZL 64|NI NIC 505|NE NER 227|NG NGA 234|NU NIU 683|NF NFK 672
KP PRK 850|MK MKD 389|MP MNP 1|NO NOR 47|OM OMN 968|PK PAK 92|PW PLW 680|PS PSE 970|PA PAN 507|PG PNG 675
PY PRY 595|PE PER 51|PH PHL 63|PN PCN 64|PL POL 48|PT PRT 351|PR PRI 1|QA QAT 974|RE REU 262|RO ROU 40
RU RUS 7|RW RWA 250|BL BLM 590|SH SHN 290|KN KNA 1|LC LCA 1|MF MAF 590|PM SPM 508|VC VCT 1|WS WSM 685
SM SMR 378|ST STP 239|SA SAU 966|SN SEN 221|RS SRB 381|SC SYC 248|SL SLE 232|SG SGP 65|SX SXM 1|SK SVK 421
SI SVN 386|SB SLB 677|SO SOM 252|ZA ZAF 27|GS SGS 500|KR KOR 82|SS SSD 211|ES ESP 34|LK LKA 94|SD SDN 249
SR SUR 597|SJ SJM 47|SE SWE 46|CH CHE 41|SY SYR 963|TW TWN 886|TJ TJK 992|TZ TZA 255|TH THA 66|TL TLS 670
TG TGO 228|TK TKL 690|TO TON 676|TT TTO 1|TN TUN 216|TR TUR 90|TM TKM 993|TC TCA 1|TV TUV 688|UG UGA 256
UA UKR 380|AE ARE 971|GB GBR 44|US USA 1|UY URY 598|UZ UZB 998|VU VUT 678|VA VAT 39|VE VEN 58|VN VNM 84
VI VIR 1|WF WLF 681|EH ESH 212|YE YEM 967|ZM ZMB 260|ZW ZWE 263`;

interface Country { iso2: string; iso3: string; dial: string }

const COUNTRIES: Country[] = TABLE.trim().split(/[|\n]/).map((row) => {
  const [iso2, iso3, dial] = row.trim().split(' ');
  return { iso2, iso3, dial };
});
const BY_ISO2 = new Map(COUNTRIES.map((c) => [c.iso2, c]));
const BY_ISO3 = new Map(COUNTRIES.map((c) => [c.iso3, c]));
const DIALS = new Set(COUNTRIES.map((c) => c.dial));

/**
 * Other names lists write, folded (`fold`). The ISO long forms for the countries
 * whose short name a comma turns around, and the common English variants.
 */
const ALIASES: Record<string, string> = {
  'usa': 'US', 'u s a': 'US', 'u s': 'US', 'united states of america': 'US', 'america': 'US',
  'uk': 'GB', 'u k': 'GB', 'great britain': 'GB', 'britain': 'GB', 'england': 'GB', 'scotland': 'GB', 'wales': 'GB',
  'northern ireland': 'GB', 'united kingdom of great britain and northern ireland': 'GB',
  'south korea': 'KR', 'korea south': 'KR', 'korea republic of': 'KR', 'republic of korea': 'KR',
  'north korea': 'KP', 'korea north': 'KP', 'korea democratic peoples republic of': 'KP',
  'russian federation': 'RU', 'russia': 'RU',
  'czech republic': 'CZ', 'czechia': 'CZ',
  'turkey': 'TR', 'turkiye': 'TR',
  'holland': 'NL', 'the netherlands': 'NL', 'netherlands': 'NL',
  'uae': 'AE', 'u a e': 'AE', 'emirates': 'AE',
  'viet nam': 'VN', 'vietnam': 'VN', 'ivory coast': 'CI', 'cote divoire': 'CI', 'burma': 'MM',
  'macedonia': 'MK', 'north macedonia': 'MK', 'macedonia the former yugoslav republic of': 'MK',
  'swaziland': 'SZ', 'eswatini': 'SZ', 'cape verde': 'CV', 'cabo verde': 'CV', 'east timor': 'TL',
  'vatican': 'VA', 'vatican city': 'VA', 'holy see': 'VA', 'holy see vatican city state': 'VA',
  'palestine': 'PS', 'palestine state of': 'PS', 'palestinian territories': 'PS',
  'taiwan province of china': 'TW', 'taiwan republic of china': 'TW',
  'iran islamic republic of': 'IR', 'moldova republic of': 'MD', 'tanzania united republic of': 'TZ',
  'venezuela bolivarian republic of': 'VE', 'bolivia plurinational state of': 'BO',
  'syrian arab republic': 'SY', 'lao peoples democratic republic': 'LA', 'brunei darussalam': 'BN',
  'micronesia federated states of': 'FM', 'congo the democratic republic of the': 'CD',
  'democratic republic of the congo': 'CD', 'dr congo': 'CD', 'drc': 'CD', 'republic of the congo': 'CG',
  'congo republic': 'CG', 'congo brazzaville': 'CG', 'congo kinshasa': 'CD', 'bosnia': 'BA',
  'bosnia and herzegovina': 'BA', 'hong kong sar china': 'HK', 'macao sar china': 'MO', 'macau': 'MO',
  'saint kitts and nevis': 'KN', 'st kitts and nevis': 'KN', 'saint lucia': 'LC', 'st lucia': 'LC',
  'saint vincent and the grenadines': 'VC', 'st vincent and the grenadines': 'VC',
  'trinidad and tobago': 'TT', 'antigua and barbuda': 'AG', 'sao tome and principe': 'ST',
};

/** Words that name more than one country on their own: never a match. */
const AMBIGUOUS = new Set(['korea', 'congo', 'guinea', 'virgin islands', 'samoa', 'sudan']);

/** Lower case, no diacritics, apostrophes dropped, every other mark a space. */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** A flag emoji's two regional-indicator letters, as an ISO code. */
function flagCode(text: string): string | undefined {
  const m = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/u.exec(text);
  if (!m) return undefined;
  const letter = (c: string) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65);
  return letter(m[1]) + letter(m[2]);
}

const nameCache = new Map<string, Map<string, string>>();

/** Every country's name in one language, folded → ISO2. */
function namesIn(locale: string): Map<string, string> {
  const cached = nameCache.get(locale);
  if (cached) return cached;
  const out = new Map<string, string>();
  try {
    const names = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
    for (const c of COUNTRIES) {
      const name = names.of(c.iso2);
      if (name) out.set(fold(name), c.iso2);
    }
  } catch {
    // An unknown locale: no names in it.
  }
  nameCache.set(locale, out);
  return out;
}

/** The languages to read names in: English, then whatever the caller adds. */
function locales(extra: readonly string[]): string[] {
  return [...new Set(['en', ...extra.filter(Boolean)])];
}

/** The languages of the page and the browser, where there is one. */
export function pageLocales(doc: Document | undefined = globalThis.document): string[] {
  const out: string[] = [];
  const lang = doc?.documentElement?.lang;
  if (lang) out.push(lang);
  const nav = (globalThis as { navigator?: Navigator }).navigator;
  if (nav?.language) out.push(nav.language);
  return out;
}

/**
 * The ISO code of the country `text` names — a name (English, or a language in
 * `langs`), an alias, a two- or three-letter code, or a flag — past any dial code,
 * digits and brackets beside it. Undefined when it names none, or could be two.
 */
export function countryOf(text: string, langs: readonly string[] = pageLocales()): string | undefined {
  if (!text) return undefined;
  const words = fold(text.replace(/\+?\d[\d\s\-()]*/g, ' '));
  const flag = flagCode(text);
  if (!words) return flag && BY_ISO2.has(flag) ? flag : undefined;
  if (AMBIGUOUS.has(words)) return undefined;
  const upper = words.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && BY_ISO2.has(upper)) return upper;
  if (/^[A-Z]{3}$/.test(upper) && BY_ISO3.has(upper)) return BY_ISO3.get(upper)!.iso2;
  if (ALIASES[words]) return ALIASES[words];
  for (const locale of locales(langs)) {
    const iso = namesIn(locale).get(words);
    if (iso) return iso;
  }
  return flag && BY_ISO2.has(flag) ? flag : undefined;
}

/** A country's names, English first, then each of `langs`. */
export function countryNames(iso2: string, langs: readonly string[] = pageLocales()): string[] {
  const out: string[] = [];
  for (const locale of locales(langs)) {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }).of(iso2);
      if (name && !out.includes(name)) out.push(name);
    } catch {
      // An unknown locale.
    }
  }
  return out;
}

/** A country's dial code, digits only. */
export function dialOf(iso2: string): string | undefined {
  return BY_ISO2.get(iso2.toUpperCase())?.dial;
}

/** The countries a dial code belongs to — one, or several (+1, +44, +7). */
export function isosForDial(code: string): string[] {
  const d = code.replace(/\D+/g, '');
  return COUNTRIES.filter((c) => c.dial === d).map((c) => c.iso2);
}

/**
 * The country code at the start of a run of international digits, and the rest.
 * E.164 codes are prefix-free, so the first known one is the only one.
 */
export function splitDialCode(digits: string): { code: string; rest: string } | undefined {
  const d = digits.replace(/\D+/g, '');
  for (let n = 1; n <= 3; n++) {
    const code = d.slice(0, n);
    if (DIALS.has(code) && d.length > n) return { code, rest: d.slice(n) };
  }
  return undefined;
}
