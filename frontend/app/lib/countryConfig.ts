// ============================================================
// Printis Country & Currency Configuration (Production Launch)
// Physical shipping & 3D printing currently active in: PL, DE, CZ, IT
// Currencies restricted to: EUR, PLN, CZK
// All other countries: Digital 3D Files only (with interest notification)
// ============================================================

export interface CountryInfo {
  code: string;
  name: string;
  flag: string;
  physicalSupported: boolean;
  defaultCurrency: 'EUR' | 'PLN' | 'CZK';
  phonePrefix: string;
  sampleCity: string;
  sampleZip: string;
  sampleStreet: string;
  deliveryDaysFromPL?: string;
}

export interface CurrencyOption {
  code: 'EUR' | 'PLN' | 'CZK';
  symbol: string;
  label: string;
}

export const SUPPORTED_CURRENCIES: CurrencyOption[] = [
  { code: 'EUR', symbol: '€', label: '🇪🇺 Euro (€)' },
  { code: 'PLN', symbol: 'zł', label: '🇵🇱 Polish Zloty (PLN)' },
  { code: 'CZK', symbol: 'Kč', label: '🇨🇿 Czech Koruna (Kč)' },
];

export const ALLOWED_CURRENCY_CODES: readonly string[] = ['EUR', 'PLN', 'CZK'];

export const SUPPORTED_PHYSICAL_COUNTRY_CODES: readonly string[] = ['PL', 'DE', 'CZ', 'IT'];

export const SUPPORTED_PHYSICAL_COUNTRIES: CountryInfo[] = [
  {
    code: 'PL',
    name: 'Poland',
    flag: '🇵🇱',
    physicalSupported: true,
    defaultCurrency: 'PLN',
    phonePrefix: '+48',
    sampleCity: 'Warszawa',
    sampleZip: '00-590',
    sampleStreet: 'Marszalkowska 10',
    deliveryDaysFromPL: '1-2',
  },
  {
    code: 'DE',
    name: 'Germany',
    flag: '🇩🇪',
    physicalSupported: true,
    defaultCurrency: 'EUR',
    phonePrefix: '+49',
    sampleCity: 'Berlin',
    sampleZip: '10117',
    sampleStreet: 'Friedrichstrasse 100',
    deliveryDaysFromPL: '2-4',
  },
  {
    code: 'CZ',
    name: 'Czech Republic',
    flag: '🇨🇿',
    physicalSupported: true,
    defaultCurrency: 'CZK',
    phonePrefix: '+420',
    sampleCity: 'Praha',
    sampleZip: '11000',
    sampleStreet: 'Vaclavske namesti 1',
    deliveryDaysFromPL: '2-3',
  },
  {
    code: 'IT',
    name: 'Italy',
    flag: '🇮🇹',
    physicalSupported: true,
    defaultCurrency: 'EUR',
    phonePrefix: '+39',
    sampleCity: 'Milano',
    sampleZip: '20121',
    sampleStreet: 'Via Roma 10',
    deliveryDaysFromPL: '3-5',
  },
];

export const DIGITAL_ONLY_COUNTRIES: CountryInfo[] = [
  { code: 'AT', name: 'Austria', flag: '🇦🇹', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+43', sampleCity: 'Wien', sampleZip: '1010', sampleStreet: 'Stephansplatz 1' },
  { code: 'SK', name: 'Slovakia', flag: '🇸🇰', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+421', sampleCity: 'Bratislava', sampleZip: '81101', sampleStreet: 'Hlavne namestie 1' },
  { code: 'FR', name: 'France', flag: '🇫🇷', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+33', sampleCity: 'Paris', sampleZip: '75001', sampleStreet: 'Rue de Rivoli 1' },
  { code: 'ES', name: 'Spain', flag: '🇪🇸', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+34', sampleCity: 'Madrid', sampleZip: '28001', sampleStreet: 'Calle Mayor 1' },
  { code: 'NL', name: 'Netherlands', flag: '🇳🇱', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+31', sampleCity: 'Amsterdam', sampleZip: '1012', sampleStreet: 'Damrak 1' },
  { code: 'BE', name: 'Belgium', flag: '🇧🇪', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+32', sampleCity: 'Brussels', sampleZip: '1000', sampleStreet: 'Grand Place 1' },
  { code: 'HU', name: 'Hungary', flag: '🇭🇺', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+36', sampleCity: 'Budapest', sampleZip: '1051', sampleStreet: 'Vaci utca 1' },
  { code: 'RO', name: 'Romania', flag: '🇷🇴', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+40', sampleCity: 'Bucharest', sampleZip: '010011', sampleStreet: 'Calea Victoriei 1' },
  { code: 'SE', name: 'Sweden', flag: '🇸🇪', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+46', sampleCity: 'Stockholm', sampleZip: '11122', sampleStreet: 'Drottninggatan 1' },
  { code: 'FI', name: 'Finland', flag: '🇫🇮', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+358', sampleCity: 'Helsinki', sampleZip: '00100', sampleStreet: 'Mannerheimintie 1' },
  { code: 'DK', name: 'Denmark', flag: '🇩🇰', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+45', sampleCity: 'Copenhagen', sampleZip: '1050', sampleStreet: 'Stroget 1' },
  { code: 'NO', name: 'Norway', flag: '🇳🇴', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+47', sampleCity: 'Oslo', sampleZip: '0150', sampleStreet: 'Karl Johans gate 1' },
  { code: 'CH', name: 'Switzerland', flag: '🇨🇭', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+41', sampleCity: 'Zurich', sampleZip: '8001', sampleStreet: 'Bahnhofstrasse 1' },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+44', sampleCity: 'London', sampleZip: 'SW1A 1AA', sampleStreet: 'Downing Street 10' },
  { code: 'IE', name: 'Ireland', flag: '🇮🇪', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+353', sampleCity: 'Dublin', sampleZip: 'D01', sampleStreet: 'OConnell Street 1' },
  { code: 'PT', name: 'Portugal', flag: '🇵🇹', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+351', sampleCity: 'Lisbon', sampleZip: '1100', sampleStreet: 'Rua Augusta 1' },
  { code: 'HR', name: 'Croatia', flag: '🇭🇷', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+385', sampleCity: 'Zagreb', sampleZip: '10000', sampleStreet: 'Ilica 1' },
  { code: 'SI', name: 'Slovenia', flag: '🇸🇮', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+386', sampleCity: 'Ljubljana', sampleZip: '1000', sampleStreet: 'Slovenska cesta 1' },
  { code: 'LT', name: 'Lithuania', flag: '🇱🇹', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+370', sampleCity: 'Vilnius', sampleZip: '01100', sampleStreet: 'Gedimino pr 1' },
  { code: 'LV', name: 'Latvia', flag: '🇱🇻', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+371', sampleCity: 'Riga', sampleZip: '1050', sampleStreet: 'Brivibas iela 1' },
  { code: 'EE', name: 'Estonia', flag: '🇪🇪', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+372', sampleCity: 'Tallinn', sampleZip: '10111', sampleStreet: 'Viru 1' },
  { code: 'GR', name: 'Greece', flag: '🇬🇷', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+30', sampleCity: 'Athens', sampleZip: '10557', sampleStreet: 'Ermou 1' },
  { code: 'BG', name: 'Bulgaria', flag: '🇧🇬', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+359', sampleCity: 'Sofia', sampleZip: '1000', sampleStreet: 'Vitosha Blvd 1' },
  { code: 'UA', name: 'Ukraine', flag: '🇺🇦', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+380', sampleCity: 'Kyiv', sampleZip: '01001', sampleStreet: 'Khreshchatyk 1' },
  { code: 'US', name: 'United States', flag: '🇺🇸', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+1', sampleCity: 'New York', sampleZip: '10001', sampleStreet: '5th Ave 1' },
  { code: 'CA', name: 'Canada', flag: '🇨🇦', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+1', sampleCity: 'Toronto', sampleZip: 'M5V', sampleStreet: 'King St 1' },
  { code: 'AU', name: 'Australia', flag: '🇦🇺', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+61', sampleCity: 'Sydney', sampleZip: '2000', sampleStreet: 'George St 1' },
  { code: 'OTHER', name: 'Other Country', flag: '🌍', physicalSupported: false, defaultCurrency: 'EUR', phonePrefix: '+', sampleCity: 'City', sampleZip: '00000', sampleStreet: 'Main Street 1' },
];

export const ALL_COUNTRIES: CountryInfo[] = [
  ...SUPPORTED_PHYSICAL_COUNTRIES,
  ...DIGITAL_ONLY_COUNTRIES,
];

const ALIAS_MAP: Record<string, string> = {
  poland: 'PL', polska: 'PL', pl: 'PL',
  germany: 'DE', deutschland: 'DE', niemcy: 'DE', de: 'DE',
  'czech republic': 'CZ', czechia: 'CZ', cesko: 'CZ', czechy: 'CZ', cz: 'CZ',
  italy: 'IT', italia: 'IT', wlochy: 'IT', 'włochy': 'IT', it: 'IT',
  austria: 'AT', osterreich: 'AT', 'österreich': 'AT', at: 'AT',
  slovakia: 'SK', slovensko: 'SK', sk: 'SK',
  france: 'FR', fr: 'FR',
  spain: 'ES', espana: 'ES', 'españa': 'ES', es: 'ES',
  netherlands: 'NL', nederland: 'NL', holland: 'NL', nl: 'NL',
  belgium: 'BE', belgie: 'BE', be: 'BE',
  hungary: 'HU', magyarorszag: 'HU', hu: 'HU',
  romania: 'RO', ro: 'RO',
  sweden: 'SE', sverige: 'SE', se: 'SE',
  finland: 'FI', suomi: 'FI', fi: 'FI',
  denmark: 'DK', dk: 'DK',
  norway: 'NO', no: 'NO',
  switzerland: 'CH', ch: 'CH',
  'united kingdom': 'GB', uk: 'GB', 'great britain': 'GB', gb: 'GB',
  ireland: 'IE', ie: 'IE',
  portugal: 'PT', pt: 'PT',
  croatia: 'HR', hr: 'HR',
  slovenia: 'SI', si: 'SI',
  lithuania: 'LT', lt: 'LT',
  latvia: 'LV', lv: 'LV',
  estonia: 'EE', ee: 'EE',
  greece: 'GR', gr: 'GR',
  bulgaria: 'BG', bg: 'BG',
  ukraine: 'UA', ua: 'UA',
  'united states': 'US', usa: 'US', us: 'US',
  canada: 'CA', ca: 'CA',
  australia: 'AU', au: 'AU',
  other: 'OTHER', 'other country': 'OTHER',
};

/** Normalize any country name or ISO code to uppercase 2-letter code (or 'OTHER') */
export function normalizeCountryCode(input?: string | null): string {
  if (!input) return 'PL';
  const clean = input.trim().toLowerCase();
  if (ALIAS_MAP[clean]) return ALIAS_MAP[clean];
  const byName = ALL_COUNTRIES.find(c => c.name.toLowerCase() === clean);
  if (byName) return byName.code;
  const upper = input.trim().toUpperCase();
  if (upper.length === 2) return upper;
  return 'OTHER';
}

export function getCountryInfo(input?: string | null): CountryInfo {
  const code = normalizeCountryCode(input);
  return ALL_COUNTRIES.find(c => c.code === code) || {
    code,
    name: input?.trim() || code,
    flag: '🌍',
    physicalSupported: false,
    defaultCurrency: 'EUR',
    phonePrefix: '+',
    sampleCity: 'City',
    sampleZip: '00000',
    sampleStreet: 'Main Street 1',
  };
}

/** True if user's country supports physical 3D items & 3D printing (PL, DE, CZ, IT) */
export function isPhysicalShippingSupported(countryInput?: string | null): boolean {
  const code = normalizeCountryCode(countryInput);
  return SUPPORTED_PHYSICAL_COUNTRY_CODES.includes(code);
}

/**
 * True if Furgonetka courier network supports shipping between fromCountry and toCountry.
 * Both countries must be in {PL, DE, CZ, IT} AND at least one side must be Poland (PL)
 * because Furgonetka.pl requires PL as either pickup or delivery country.
 */
export function isFurgonetkaRouteSupported(
  fromCountry?: string | null,
  toCountry?: string | null
): boolean {
  const from = normalizeCountryCode(fromCountry);
  const to = normalizeCountryCode(toCountry);
  if (!SUPPORTED_PHYSICAL_COUNTRY_CODES.includes(from)) return false;
  if (!SUPPORTED_PHYSICAL_COUNTRY_CODES.includes(to)) return false;
  return from === 'PL' || to === 'PL';
}

export function isAllowedCurrency(code?: string | null): code is 'EUR' | 'PLN' | 'CZK' {
  return !!code && ALLOWED_CURRENCY_CODES.includes(code.toUpperCase());
}

export function getDefaultCurrencyForCountry(countryInput?: string | null): 'EUR' | 'PLN' | 'CZK' {
  return getCountryInfo(countryInput).defaultCurrency;
}

/** Fire-and-forget client helper to notify Printis support when a user from an unsupported country shows interest */
export async function notifyCountryInterest(params: {
  countryCode: string;
  countryName?: string;
  userEmail?: string;
  userName?: string;
  userId?: string;
  context: string;
}): Promise<boolean> {
  try {
    const code = normalizeCountryCode(params.countryCode);
    if (isPhysicalShippingSupported(code)) return false;

    // Client-side deduplication per session so we don't spam the inbox on repeated clicks
    if (typeof window !== 'undefined') {
      const dedupeKey = `printis_country_interest_${code}_${params.context}`;
      if (sessionStorage.getItem(dedupeKey)) return true;
      sessionStorage.setItem(dedupeKey, '1');
    }

    const info = getCountryInfo(code);
    const res = await fetch('/api/country-interest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        countryCode: info.code,
        countryName: params.countryName || info.name,
        userEmail: params.userEmail || '',
        userName: params.userName || '',
        userId: params.userId || '',
        context: params.context,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
