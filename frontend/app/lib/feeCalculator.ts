// ============================================================
// Printis Centralized Fee & Currency Math
// Ensures Printis NEVER loses money on Stripe fees, FX conversion,
// small orders, wallet top-ups, or Furgonetka courier charges.
// ============================================================

export const FALLBACK_EUR_RATES: Record<string, number> = {
  EUR: 1,
  PLN: 4.25,
  CZK: 25.0,
};

// Fee structure (all percentage fees apply to feeBaseEur = itemsSubtotalEur + shippingEur)
export const PRINTIS_TAX_RATE = 0.01;             // 1.0% Printis platform tax
export const BUYER_PROTECTION_RATE = 0.025;       // 2.5% Buyer protection & escrow
export const STRIPE_FIXED_FEE_EUR = 0.35;         // €0.35 fixed Stripe/payment processing protection (covers €0.25 / 1 PLN Stripe fixed fee + safety)
export const FOREIGN_CURRENCY_FX_RATE = 0.02;     // 2.0% FX fee for non-EUR currencies (matches Stripe 2% FX conversion fee)
export const SHIPPING_SAFETY_MULTIPLIER = 1.03;   // +3% buffer on live Furgonetka PLN quotes to protect against FX drift & surcharges
export const SHIPPING_MIN_BUFFER_PLN = 1.0;       // Minimum +1.00 PLN safety buffer on shipping

export interface FeeBreakdown {
  feeBaseEur: number;
  printisTaxEur: number;
  buyerProtectionEur: number;
  fixedProcessingEur: number;
  currencyConversionEur: number;
  totalFeesEur: number;
  grandTotalEur: number;
  isForeignCurrency: boolean;
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * Apply safety margin to raw Furgonetka gross PLN price so Printis never goes negative
 * due to EUR/PLN/CZK exchange rate drift between checkout and courier label booking.
 */
export function applyShippingSafetyMarginPln(rawFurgonetkaGrossPln: number): number {
  if (!rawFurgonetkaGrossPln || rawFurgonetkaGrossPln <= 0) return 0;
  const buffered = Math.max(
    rawFurgonetkaGrossPln * SHIPPING_SAFETY_MULTIPLIER,
    rawFurgonetkaGrossPln + SHIPPING_MIN_BUFFER_PLN
  );
  // Round up to nearest 0.10 PLN so we never round down below courier cost
  return Math.ceil(buffered * 10) / 10;
}

/**
 * Convert a PLN shipping price to EUR with upward rounding (Math.ceil to cent)
 * so EUR -> PLN reconversion never falls short of the PLN courier invoice.
 */
export function convertShippingPlnToEur(pricePln: number, plnPerEur: number): number {
  const safeRate = plnPerEur > 0 ? plnPerEur : FALLBACK_EUR_RATES.PLN;
  return Math.ceil((pricePln / safeRate) * 100) / 100;
}

/**
 * Calculate exact Printis fee breakdown in EUR.
 * Used identically by Checkout UI, /api/stripe/checkout, and /api/balance/checkout.
 */
export function calculateOrderFees(params: {
  itemsSubtotalEur: number;
  shippingEur: number;
  currency: string;
  paymentMethod: 'stripe' | 'balance';
  isTopup?: boolean;
}): FeeBreakdown {
  const { itemsSubtotalEur, shippingEur, currency, paymentMethod, isTopup = false } = params;
  const upperCurrency = (currency || 'EUR').toUpperCase();
  const isForeignCurrency = upperCurrency !== 'EUR';

  const safeSubtotal = Math.max(0, Number(itemsSubtotalEur) || 0);
  const safeShipping = isTopup ? 0 : Math.max(0, Number(shippingEur) || 0);
  const feeBaseEur = round2(safeSubtotal + safeShipping);

  if (feeBaseEur <= 0) {
    return {
      feeBaseEur: 0,
      printisTaxEur: 0,
      buyerProtectionEur: 0,
      fixedProcessingEur: 0,
      currencyConversionEur: 0,
      totalFeesEur: 0,
      grandTotalEur: 0,
      isForeignCurrency,
    };
  }

  if (isTopup) {
    // Wallet top-up via Stripe: charge payment processing + FX so user receives exact net recharge
    // and Printis never loses money on Stripe fees.
    const buyerProtectionEur = round2(feeBaseEur * BUYER_PROTECTION_RATE + STRIPE_FIXED_FEE_EUR);
    const currencyConversionEur = isForeignCurrency ? round2(feeBaseEur * FOREIGN_CURRENCY_FX_RATE) : 0;
    const totalFeesEur = round2(buyerProtectionEur + currencyConversionEur);
    return {
      feeBaseEur,
      printisTaxEur: 0,
      buyerProtectionEur,
      fixedProcessingEur: STRIPE_FIXED_FEE_EUR,
      currencyConversionEur,
      totalFeesEur,
      grandTotalEur: round2(feeBaseEur + totalFeesEur),
      isForeignCurrency,
    };
  }

  // Standard order
  const printisTaxEur = round2(feeBaseEur * PRINTIS_TAX_RATE);
  const fixedProcessingEur = paymentMethod === 'stripe' ? STRIPE_FIXED_FEE_EUR : 0;
  const buyerProtectionEur = round2(feeBaseEur * BUYER_PROTECTION_RATE + fixedProcessingEur);
  // Balance is held internally in EUR, so no Stripe FX fee on balance checkout
  const currencyConversionEur =
    paymentMethod === 'stripe' && isForeignCurrency
      ? round2(feeBaseEur * FOREIGN_CURRENCY_FX_RATE)
      : 0;

  const totalFeesEur = round2(printisTaxEur + buyerProtectionEur + currencyConversionEur);
  const grandTotalEur = round2(feeBaseEur + totalFeesEur);

  return {
    feeBaseEur,
    printisTaxEur,
    buyerProtectionEur,
    fixedProcessingEur,
    currencyConversionEur,
    totalFeesEur,
    grandTotalEur,
    isForeignCurrency,
  };
}

// Server-side cached exchange rate fetcher (never trust client-supplied exchangeRate!)
let cachedRates: { rates: Record<string, number>; fetchedAt: number } | null = null;

export async function getServerExchangeRates(): Promise<Record<string, number>> {
  const now = Date.now();
  if (cachedRates && now - cachedRates.fetchedAt < 10 * 60 * 1000) {
    return cachedRates.rates;
  }

  try {
    const res = await fetch('https://api.exchangerate-api.com/v4/latest/EUR', {
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.rates && typeof json.rates.PLN === 'number' && typeof json.rates.CZK === 'number') {
        cachedRates = { rates: json.rates, fetchedAt: now };
        return json.rates;
      }
    }
  } catch (err) {
    console.warn('[FeeCalculator] Failed to fetch live EUR exchange rates, using fallback:', err);
  }

  return FALLBACK_EUR_RATES;
}

export async function getServerExchangeRate(currency: string): Promise<number> {
  const upper = (currency || 'EUR').toUpperCase();
  if (upper === 'EUR') return 1;
  const rates = await getServerExchangeRates();
  return rates[upper] || FALLBACK_EUR_RATES[upper] || 1;
}
