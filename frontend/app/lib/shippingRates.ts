// ============================================================
// Printis Shipping Calculator — Furgonetka-Verified Rate Matrix
// Active countries: PL, DE, CZ, IT (routes must start or end in PL)
// Prices calibrated directly against Furgonetka API gross rates
// with built-in +3% / min +1 PLN safety buffer so Printis never loses money.
// ============================================================

import { isFurgonetkaRouteSupported, normalizeCountryCode } from './countryConfig';
import { applyShippingSafetyMarginPln, convertShippingPlnToEur } from './feeCalculator';

export interface ShippingOption {
  id: string;
  carrier: string;
  service: string;
  icon: string;
  pricePln: number;
  priceEur: number;
  deliveryDays: string;
  description: string;
  serviceId?: number | null;
  isPickup?: boolean;
}

export interface ParcelDimensions {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightGrams: number;
}

/**
 * Parse dimension string from DB (e.g. "Width: 120 mm, Height: 80 mm, Depth: 50 mm")
 * Returns [longest, medium, shortest] in mm
 */
export function parseDimensionString(dimStr: string | null | undefined): [number, number, number] | null {
  if (!dimStr) return null;
  const nums: number[] = [];
  const matches = dimStr.matchAll(/[\d.]+(?:\s*mm)?/g);
  for (const m of matches) {
    const n = parseFloat(m[0]);
    if (!isNaN(n)) nums.push(n);
  }
  if (nums.length < 3) return null;
  nums.sort((a, b) => b - a);
  return [nums[0], nums[1], nums[2]];
}

/**
 * Add 5cm buffer to each dimension (convert mm→cm, add 5, return in cm)
 */
export function calculateParcel(
  dimsMm: [number, number, number] | null,
  weightGrams: number
): ParcelDimensions {
  const BUFFER_CM = 5;
  if (!dimsMm) {
    return { lengthCm: 20, widthCm: 15, heightCm: 10, weightGrams };
  }
  return {
    lengthCm: Math.ceil(dimsMm[0] / 10) + BUFFER_CM,
    widthCm: Math.ceil(dimsMm[1] / 10) + BUFFER_CM,
    heightCm: Math.ceil(dimsMm[2] / 10) + BUFFER_CM,
    weightGrams,
  };
}

function getChargeableWeightGrams(parcel: ParcelDimensions): number {
  const volumetricKg = (parcel.lengthCm * parcel.widthCm * parcel.heightCm) / 5000;
  const actualKg = parcel.weightGrams / 1000;
  return Math.max(volumetricKg, actualKg) * 1000;
}

interface WeightTier {
  upTo1kg: number;
  upTo5kg: number;
  upTo10kg: number;
  upTo20kg: number;
  upTo31kg: number;
}

// ─── FALLBACK RATE TABLES (RAW GROSS PLN — CALIBRATED FROM FURGONETKA API) ───
// Safety buffer (+3%, min +1 PLN) is applied on top via applyShippingSafetyMarginPln()

// 1. DOMESTIC PL -> PL (real production gross PLN equivalents)
const PL_DOMESTIC_INPOST_LOCKER: WeightTier = { upTo1kg: 16.99, upTo5kg: 18.99, upTo10kg: 20.99, upTo20kg: 25.99, upTo31kg: 32.00 };
const PL_DOMESTIC_INPOST_COURIER: WeightTier = { upTo1kg: 19.99, upTo5kg: 20.99, upTo10kg: 22.99, upTo20kg: 27.99, upTo31kg: 36.00 };
const PL_DOMESTIC_ORLEN: WeightTier          = { upTo1kg: 12.99, upTo5kg: 14.99, upTo10kg: 17.99, upTo20kg: 21.99, upTo31kg: 26.00 };
const PL_DOMESTIC_DPD: WeightTier            = { upTo1kg: 19.99, upTo5kg: 21.99, upTo10kg: 25.99, upTo20kg: 31.99, upTo31kg: 42.00 };
const PL_DOMESTIC_DHL: WeightTier            = { upTo1kg: 23.99, upTo5kg: 25.99, upTo10kg: 28.99, upTo20kg: 33.99, upTo31kg: 45.00 };
const PL_DOMESTIC_GLS: WeightTier            = { upTo1kg: 24.99, upTo5kg: 26.99, upTo10kg: 28.99, upTo20kg: 33.99, upTo31kg: 44.00 };

// 2. EXPORT FROM POLAND: PL -> DE / CZ / IT (calibrated to Furgonetka API gross PLN)
const EXPORT_INPOST_LOCKER: Record<string, WeightTier> = {
  // Note: InPost International does NOT support Germany (DE)
  CZ: { upTo1kg: 30.90, upTo5kg: 35.90, upTo10kg: 42.90, upTo20kg: 59.90, upTo31kg: 79.00 },
  IT: { upTo1kg: 50.90, upTo5kg: 56.90, upTo10kg: 64.90, upTo20kg: 84.90, upTo31kg: 109.00 },
};

const EXPORT_DPD: Record<string, WeightTier> = {
  DE: { upTo1kg: 68.00, upTo5kg: 82.00, upTo10kg: 85.00, upTo20kg: 99.00, upTo31kg: 125.00 },
  CZ: { upTo1kg: 57.00, upTo5kg: 72.00, upTo10kg: 75.00, upTo20kg: 92.00, upTo31kg: 115.00 },
  IT: { upTo1kg: 134.00, upTo5kg: 136.00, upTo10kg: 140.00, upTo20kg: 155.00, upTo31kg: 185.00 },
};

const EXPORT_GLS: Record<string, WeightTier> = {
  DE: { upTo1kg: 60.00, upTo5kg: 73.00, upTo10kg: 78.00, upTo20kg: 116.00, upTo31kg: 145.00 },
  CZ: { upTo1kg: 62.00, upTo5kg: 65.00, upTo10kg: 68.00, upTo20kg: 94.00, upTo31kg: 120.00 },
  IT: { upTo1kg: 90.00, upTo5kg: 114.00, upTo10kg: 125.00, upTo20kg: 229.00, upTo31kg: 275.00 },
};

const EXPORT_FEDEX: Record<string, WeightTier> = {
  DE: { upTo1kg: 72.00, upTo5kg: 75.00, upTo10kg: 129.00, upTo20kg: 189.00, upTo31kg: 235.00 },
  CZ: { upTo1kg: 72.00, upTo5kg: 75.00, upTo10kg: 129.00, upTo20kg: 189.00, upTo31kg: 235.00 },
  IT: { upTo1kg: 131.00, upTo5kg: 135.00, upTo10kg: 140.00, upTo20kg: 160.00, upTo31kg: 210.00 },
};

// 3. IMPORT TO POLAND: DE / CZ / IT -> PL (Furgonetka API supports DPD & GLS door-to-door only)
const IMPORT_DPD: Record<string, WeightTier> = {
  DE: { upTo1kg: 100.00, upTo5kg: 102.00, upTo10kg: 105.00, upTo20kg: 112.00, upTo31kg: 140.00 },
  CZ: { upTo1kg: 89.00, upTo5kg: 92.00, upTo10kg: 95.00, upTo20kg: 99.00, upTo31kg: 125.00 },
  IT: { upTo1kg: 231.00, upTo5kg: 235.00, upTo10kg: 240.00, upTo20kg: 252.00, upTo31kg: 295.00 },
};

const IMPORT_GLS: Record<string, WeightTier> = {
  DE: { upTo1kg: 109.00, upTo5kg: 122.00, upTo10kg: 126.00, upTo20kg: 165.00, upTo31kg: 205.00 },
  CZ: { upTo1kg: 111.00, upTo5kg: 114.00, upTo10kg: 117.00, upTo20kg: 143.00, upTo31kg: 180.00 },
  IT: { upTo1kg: 139.00, upTo5kg: 163.00, upTo10kg: 174.00, upTo20kg: 278.00, upTo31kg: 330.00 },
};

function getWeightPrice(tier: WeightTier, weightGrams: number): number | null {
  const kg = weightGrams / 1000;
  if (kg <= 1) return tier.upTo1kg;
  if (kg <= 5) return tier.upTo5kg;
  if (kg <= 10) return tier.upTo10kg;
  if (kg <= 20) return tier.upTo20kg;
  if (kg <= 31) return tier.upTo31kg;
  return null;
}

function makeOption(
  rawPln: number,
  plnToEurRate: number,
  meta: Omit<ShippingOption, 'pricePln' | 'priceEur'>
): ShippingOption {
  const pricePln = applyShippingSafetyMarginPln(rawPln);
  const priceEur = convertShippingPlnToEur(pricePln, plnToEurRate);
  return { ...meta, pricePln, priceEur };
}

/**
 * Fallback static shipping calculator (used when Furgonetka live API is unreachable).
 * Strictly enforces active countries (PL, DE, CZ, IT) and Furgonetka's PL-anchor rule.
 */
export function getShippingOptions(
  fromCodeRaw: string,
  toCodeRaw: string,
  parcel: ParcelDimensions,
  plnToEurRate: number = 4.25
): ShippingOption[] {
  const fromCode = normalizeCountryCode(fromCodeRaw);
  const toCode = normalizeCountryCode(toCodeRaw);

  if (!isFurgonetkaRouteSupported(fromCode, toCode)) {
    return [];
  }

  const chargeableGrams = getChargeableWeightGrams(parcel);
  const options: ShippingOption[] = [];

  // ── 1. DOMESTIC (PL → PL) ────────────────────────────────────────────────
  if (fromCode === 'PL' && toCode === 'PL') {
    if (chargeableGrams <= 25000) {
      const inpostLocker = getWeightPrice(PL_DOMESTIC_INPOST_LOCKER, chargeableGrams);
      if (inpostLocker !== null) {
        options.push(makeOption(inpostLocker, plnToEurRate, {
          id: 'inpost_paczkomat',
          carrier: 'InPost',
          service: 'Paczkomat',
          icon: '🟢',
          deliveryDays: '1-2',
          description: 'Parcel locker pickup',
          isPickup: true,
        }));
      }
      const inpostCourier = getWeightPrice(PL_DOMESTIC_INPOST_COURIER, chargeableGrams);
      if (inpostCourier !== null) {
        options.push(makeOption(inpostCourier, plnToEurRate, {
          id: 'inpost_kurier',
          carrier: 'InPost',
          service: 'InPost Kurier',
          icon: '🟢',
          deliveryDays: '1-2',
          description: 'Door-to-door delivery',
          isPickup: false,
        }));
      }
    }

    if (chargeableGrams <= 20000) {
      const orlen = getWeightPrice(PL_DOMESTIC_ORLEN, chargeableGrams);
      if (orlen !== null) {
        options.push(makeOption(orlen, plnToEurRate, {
          id: 'orlen_paczka',
          carrier: 'Orlen',
          service: 'Orlen Paczka',
          icon: '🟠',
          deliveryDays: '1-3',
          description: 'Parcel locker / Pickup point',
          isPickup: true,
        }));
      }
    }

    const dpd = getWeightPrice(PL_DOMESTIC_DPD, chargeableGrams);
    if (dpd !== null) {
      options.push(makeOption(dpd, plnToEurRate, {
        id: 'dpd_domestic',
        carrier: 'DPD',
        service: 'DPD Classic',
        icon: '🔴',
        deliveryDays: '1-2',
        description: 'Door-to-door delivery',
        isPickup: false,
      }));
    }

    const dhl = getWeightPrice(PL_DOMESTIC_DHL, chargeableGrams);
    if (dhl !== null) {
      options.push(makeOption(dhl, plnToEurRate, {
        id: 'dhl_domestic',
        carrier: 'DHL',
        service: 'DHL Courier',
        icon: '📦',
        deliveryDays: '1-2',
        description: 'Door-to-door delivery',
        isPickup: false,
      }));
    }

    const gls = getWeightPrice(PL_DOMESTIC_GLS, chargeableGrams);
    if (gls !== null) {
      options.push(makeOption(gls, plnToEurRate, {
        id: 'gls_domestic',
        carrier: 'GLS',
        service: 'GLS Courier',
        icon: '🔵',
        deliveryDays: '1-2',
        description: 'Door-to-door delivery',
        isPickup: false,
      }));
    }
  }
  // ── 2. EXPORT FROM POLAND (PL → DE / CZ / IT) ───────────────────────────
  else if (fromCode === 'PL') {
    if (EXPORT_INPOST_LOCKER[toCode] && chargeableGrams <= 25000) {
      const inpost = getWeightPrice(EXPORT_INPOST_LOCKER[toCode], chargeableGrams);
      if (inpost !== null) {
        options.push(makeOption(inpost, plnToEurRate, {
          id: 'inpost_paczkomat',
          carrier: 'InPost',
          service: 'InPost International',
          icon: '🟢',
          deliveryDays: toCode === 'CZ' ? '2-3' : '3-5',
          description: 'Parcel locker / Pickup point',
          isPickup: true,
        }));
      }
    }

    if (EXPORT_GLS[toCode]) {
      const gls = getWeightPrice(EXPORT_GLS[toCode], chargeableGrams);
      if (gls !== null) {
        options.push(makeOption(gls, plnToEurRate, {
          id: 'gls_domestic',
          carrier: 'GLS',
          service: 'GLS EuroBusiness',
          icon: '🔵',
          deliveryDays: toCode === 'IT' ? '3-5' : '2-4',
          description: 'International door-to-door',
          isPickup: false,
        }));
      }
    }

    if (EXPORT_DPD[toCode]) {
      const dpd = getWeightPrice(EXPORT_DPD[toCode], chargeableGrams);
      if (dpd !== null) {
        options.push(makeOption(dpd, plnToEurRate, {
          id: 'dpd_international',
          carrier: 'DPD',
          service: 'DPD International',
          icon: '🔴',
          deliveryDays: toCode === 'IT' ? '3-5' : '2-4',
          description: 'International door-to-door',
          isPickup: false,
        }));
      }
    }

    if (EXPORT_FEDEX[toCode]) {
      const fedex = getWeightPrice(EXPORT_FEDEX[toCode], chargeableGrams);
      if (fedex !== null) {
        options.push(makeOption(fedex, plnToEurRate, {
          id: 'fedex_domestic',
          carrier: 'FedEx',
          service: 'FedEx International',
          icon: '🟣',
          deliveryDays: '2-4',
          description: 'International door-to-door',
          isPickup: false,
        }));
      }
    }
  }
  // ── 3. IMPORT TO POLAND (DE / CZ / IT → PL) ─────────────────────────────
  else if (toCode === 'PL') {
    if (IMPORT_DPD[fromCode]) {
      const dpd = getWeightPrice(IMPORT_DPD[fromCode], chargeableGrams);
      if (dpd !== null) {
        options.push(makeOption(dpd, plnToEurRate, {
          id: 'dpd_international',
          carrier: 'DPD',
          service: 'DPD International',
          icon: '🔴',
          deliveryDays: fromCode === 'IT' ? '3-5' : '2-4',
          description: 'International door-to-door',
          isPickup: false,
        }));
      }
    }

    if (IMPORT_GLS[fromCode]) {
      const gls = getWeightPrice(IMPORT_GLS[fromCode], chargeableGrams);
      if (gls !== null) {
        options.push(makeOption(gls, plnToEurRate, {
          id: 'gls_domestic',
          carrier: 'GLS',
          service: 'GLS International',
          icon: '🔵',
          deliveryDays: fromCode === 'IT' ? '3-5' : '2-4',
          description: 'International door-to-door',
          isPickup: false,
        }));
      }
    }
  }

  return options.sort((a, b) => a.pricePln - b.pricePln);
}

/**
 * Map a ShippingOption (or generic option object) to its seller delivery Courier ID
 */
export function getCourierIdForOption(option: { id?: string; carrier?: string; service?: string }): string {
  const carrier = (option.carrier || '').toLowerCase();
  const id = (option.id || '').toLowerCase();
  const service = (option.service || '').toLowerCase();

  if (carrier.includes('inpost') || id.startsWith('inpost') || service.includes('inpost') || service.includes('paczkomat')) return 'InPost';
  if (carrier.includes('dpd') || id.startsWith('dpd') || service.includes('dpd')) return 'DPD';
  if (carrier.includes('dhl') || carrier.includes('furgonetka') || id.startsWith('dhl') || service.includes('dhl') || service.includes('furgonetka')) return 'DHL';
  if (carrier.includes('orlen') || id.startsWith('orlen') || service.includes('orlen')) return 'Orlen';
  if (carrier.includes('poczta') || id.startsWith('poczta') || service.includes('poczta')) return 'Poczta';
  if (carrier.includes('ups') || id.startsWith('ups') || service.includes('ups')) return 'UPS';
  if (carrier.includes('fedex') || id.startsWith('fedex') || service.includes('fedex')) return 'FedEx';
  if (carrier.includes('gls') || id.startsWith('gls') || service.includes('gls')) return 'GLS';
  if (carrier.includes('geis') || id.startsWith('geis') || service.includes('geis')) return 'Geis';
  if (carrier.includes('ambro') || id.startsWith('ambro') || service.includes('ambro')) return 'Ambro';

  return '';
}

/**
 * Filter shipping options to remove options matching any courier in disabledCouriers
 */
export function filterOptionsByDisabledCouriers(
  options: ShippingOption[],
  disabledCouriers: string[]
): ShippingOption[] {
  if (!disabledCouriers || disabledCouriers.length === 0) return options;

  const disabledSet = new Set(disabledCouriers.map(c => c.toLowerCase()));

  const filtered = options.filter(option => {
    const courierId = getCourierIdForOption(option);
    if (courierId && disabledSet.has(courierId.toLowerCase())) {
      return false;
    }
    return true;
  });

  return filtered.length > 0 ? filtered : options;
}
