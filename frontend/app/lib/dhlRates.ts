// ============================================================
// Printis Shipping Countries & Weight Utilities
// Active physical shipping countries: PL, DE, CZ, IT
// ============================================================

import {
  SUPPORTED_PHYSICAL_COUNTRIES,
  ALL_COUNTRIES,
  normalizeCountryCode,
  isFurgonetkaRouteSupported,
} from './countryConfig';

export interface DhlCountry {
  name: string;
  code: string;
  deliveryDays: string;
  physicalSupported?: boolean;
  rates: {
    upTo5kg: number;
    upTo10kg: number;
    upTo20kg: number;
    upTo31kg: number;
  };
}

// Active physical shipping countries (PL, DE, CZ, IT)
export const DHL_COUNTRIES: DhlCountry[] = [
  { name: 'Poland',         code: 'PL', deliveryDays: '1-2', physicalSupported: true, rates: { upTo5kg: 21.00, upTo10kg: 26.00, upTo20kg: 32.00, upTo31kg: 45.00 } },
  { name: 'Germany',        code: 'DE', deliveryDays: '2-4', physicalSupported: true, rates: { upTo5kg: 82.00, upTo10kg: 86.00, upTo20kg: 100.00, upTo31kg: 128.00 } },
  { name: 'Czech Republic', code: 'CZ', deliveryDays: '2-3', physicalSupported: true, rates: { upTo5kg: 72.00, upTo10kg: 76.00, upTo20kg: 93.00, upTo31kg: 118.00 } },
  { name: 'Italy',          code: 'IT', deliveryDays: '3-5', physicalSupported: true, rates: { upTo5kg: 136.00, upTo10kg: 142.00, upTo20kg: 158.00, upTo31kg: 190.00 } },
];

export { SUPPORTED_PHYSICAL_COUNTRIES, ALL_COUNTRIES };

/** Convert country full name or ISO code to 2-letter ISO code */
export function countryNameToCode(name: string): string | null {
  if (!name) return null;
  const code = normalizeCountryCode(name);
  return code || null;
}

function getRateByWeight(
  rateTier: { upTo5kg: number; upTo10kg: number; upTo20kg: number; upTo31kg: number },
  weightGrams: number
): number | null {
  const kg = weightGrams / 1000;
  if (kg <= 5) return rateTier.upTo5kg;
  if (kg <= 10) return rateTier.upTo10kg;
  if (kg <= 20) return rateTier.upTo20kg;
  if (kg <= 31) return rateTier.upTo31kg;
  return null;
}

export function calculateShippingPln(
  fromCode: string,
  toCode: string,
  weightGrams: number
): number | null {
  if (weightGrams > 31000) return null;
  const from = normalizeCountryCode(fromCode);
  const to = normalizeCountryCode(toCode);
  if (!isFurgonetkaRouteSupported(from, to)) return null;

  const target = to === 'PL' && from !== 'PL' ? from : to;
  const country = DHL_COUNTRIES.find(c => c.code === target);
  if (!country) return null;
  return getRateByWeight(country.rates, weightGrams);
}

export function calculateDhlShippingPln(toCode: string, weightGrams: number): number | null {
  return calculateShippingPln('PL', toCode, weightGrams);
}

/**
 * Parse weight string from the offers table (stored as text).
 * Supports: "500", "500g", "500 g", "1.5kg", "1.5 kg"
 */
export function parseWeightToGrams(weightStr: string | null | undefined): number {
  if (!weightStr) return 500;
  const normalized = weightStr.trim().toLowerCase().replace(',', '.');
  const kgMatch = normalized.match(/^([\d.]+)\s*kg$/);
  if (kgMatch) return Math.max(1, Math.round(parseFloat(kgMatch[1]) * 1000));
  const gMatch = normalized.match(/^([\d.]+)\s*g?$/);
  if (gMatch) {
    const val = Math.round(parseFloat(gMatch[1]));
    return val > 0 ? Math.max(1, val) : 1;
  }
  return 500;
}
