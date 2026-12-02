import { NextResponse } from 'next/server';
import { furgonetkaClient } from '@/app/lib/furgonetkaClient';
import { filterOptionsByDisabledCouriers } from '@/app/lib/shippingRates';
import {
  getCountryInfo,
  isFurgonetkaRouteSupported,
  normalizeCountryCode,
} from '@/app/lib/countryConfig';
import {
  applyShippingSafetyMarginPln,
  convertShippingPlnToEur,
  getServerExchangeRate,
} from '@/app/lib/feeCalculator';

// Verified carriers supported end-to-end by Printis + Furgonetka create-package
const ALLOWED_SERVICES = new Set([
  'inpost',
  'inpostkurier',
  'dpd',
  'dpd_pickup',
  'dpd_international',
  'gls',
  'dhl',
  'dhl_pop',
  'fedex',
  'ups',
  'orlen',
  'poczta',
]);

// Sample valid pickup points per country so Furgonetka returns live locker quotes
// even before the buyer opens the map widget
const SAMPLE_LOCKER_POINTS: Record<string, Record<string, string>> = {
  PL: { inpost: 'WAW01M', orlen: 'WS-913861-A8-13', dpd: 'PL64336', dhl: '4508342' },
  CZ: { inpost: 'CZ_CZ1002585P', dpd: 'CZ23327' },
  IT: { inpost: 'IT_MI177', dpd: 'IT16217' },
};

function formatPostcode(rawZip: string, countryCode: string): string {
  const info = getCountryInfo(countryCode);
  const digitsOnly = (rawZip || '').replace(/\D/g, '');
  if (countryCode === 'PL') {
    return digitsOnly.length === 5 ? `${digitsOnly.slice(0, 2)}-${digitsOnly.slice(2)}` : info.sampleZip;
  }
  if (countryCode === 'DE' || countryCode === 'IT' || countryCode === 'CZ') {
    return digitsOnly.length >= 5 ? digitsOnly.slice(0, 5) : info.sampleZip;
  }
  return (rawZip || '').trim() || info.sampleZip;
}

function extractGrossPricePln(s: any): number {
  return Number(
    s.pricing?.account_price_gross ??
    s.pricing?.price_gross_account ??
    s.pricing?.account_price ??
    s.pricing?.price_account ??
    s.pricing?.price_gross ??
    s.pricing?.price ??
    s.price?.gross ??
    s.price_gross ??
    s.price ??
    0
  );
}

function extractServicesList(result: any): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.services_prices)) return result.services_prices;
  if (Array.isArray(result?.offers)) return result.offers;
  if (Array.isArray(result?.services)) return result.services;
  return [];
}

export async function POST(req: Request) {
  try {
    const {
      widthCm, heightCm, lengthCm, weightGrams,
      fromCountry, toCountry, fromZip, fromCity, toZip, toCity,
      selectedPointCode, plnToEurRate, disabledCouriers
    } = await req.json();

    if (!widthCm || !heightCm || !lengthCm || !weightGrams) {
      return NextResponse.json({ success: false, error: 'Missing parcel dimensions' }, { status: 400 });
    }

    const originCountry = normalizeCountryCode(fromCountry || 'PL');
    const targetCountry = normalizeCountryCode(toCountry || 'PL');

    // Enforce PL, DE, CZ, IT + Furgonetka's PL-anchor rule
    if (!isFurgonetkaRouteSupported(originCountry, targetCountry)) {
      return NextResponse.json({
        success: false,
        routeUnsupported: true,
        fromCountry: originCountry,
        toCountry: targetCountry,
        error: `Courier shipping from ${originCountry} to ${targetCountry} is not yet supported.`,
        options: [],
      }, { status: 200 });
    }

    const originInfo = getCountryInfo(originCountry);
    const targetInfo = getCountryInfo(targetCountry);

    const formattedFromZip = formatPostcode(fromZip || '', originCountry);
    const formattedToZip = formatPostcode(toZip || '', targetCountry);

    const safeWeightKg = Math.min(31, Math.max(1, Math.ceil(weightGrams / 1000)));
    const safeWidth = Math.min(60, Math.max(15, Math.round(widthCm || 15)));
    const safeHeight = Math.min(60, Math.max(11, Math.round(heightCm || 11)));
    const safeDepth = Math.min(60, Math.max(5, Math.round(lengthCm || 5)));

    const basePickup = {
      name: 'Sender',
      street: originInfo.sampleStreet,
      postcode: formattedFromZip,
      city: (fromCity && fromCity.trim().length >= 2) ? fromCity.trim() : originInfo.sampleCity,
      country_code: originCountry,
      phone: `${originInfo.phonePrefix}${originCountry === 'IT' ? '3201234567' : originCountry === 'DE' ? '1701234567' : originCountry === 'CZ' ? '724567411' : '500600700'}`,
      email: 'sender@printis.store',
    };

    const baseReceiver = {
      name: 'Recipient',
      street: targetInfo.sampleStreet,
      postcode: formattedToZip,
      city: (toCity && toCity.trim().length >= 2) ? toCity.trim() : targetInfo.sampleCity,
      country_code: targetCountry,
      phone: `${targetInfo.phonePrefix}${targetCountry === 'IT' ? '3207654321' : targetCountry === 'DE' ? '1707654321' : targetCountry === 'CZ' ? '724987654' : '600700800'}`,
      email: 'recipient@printis.store',
    };

    const parcels = [
      {
        width: safeWidth,
        height: safeHeight,
        depth: safeDepth,
        weight: safeWeightKg,
        quantity: 1,
        type: 'package',
      },
    ];

    // Use server-verified EUR/PLN rate (never trust arbitrary client rate alone)
    const serverPlnRate = await getServerExchangeRate('PLN');
    const plnToEur =
      typeof plnToEurRate === 'number' && plnToEurRate >= 3.5 && plnToEurRate <= 5.5
        ? Math.min(plnToEurRate, serverPlnRate) // conservative lower rate = safer EUR price
        : serverPlnRate;

    const isDomesticPL = originCountry === 'PL' && targetCountry === 'PL';
    const isExportFromPL = originCountry === 'PL' && targetCountry !== 'PL';

    // 1. Fetch Door-to-Door live quotes
    const doorPromise = furgonetkaClient.calculateShipping({
      pickup: basePickup,
      receiver: baseReceiver,
      parcels,
    }).catch((e) => {
      console.warn('[Furgonetka Calculate] Door quote error:', e?.message || e);
      return null;
    });

    // 2. Fetch InPost Locker live quote (for PL->PL, PL->CZ, PL->IT)
    const sampleInpostTarget = SAMPLE_LOCKER_POINTS[targetCountry]?.inpost;
    const inpostLockerPromise = (originCountry === 'PL' && sampleInpostTarget)
      ? furgonetkaClient.calculateShipping({
          pickup: { ...basePickup, point: process.env.FURGONETKA_PICKUP_POINT || 'WAW01M' },
          receiver: { ...baseReceiver, point: selectedPointCode || sampleInpostTarget },
          parcels,
        }).catch(() => null)
      : Promise.resolve(null);

    // 3. Fetch Orlen Paczka live quote (PL->PL only)
    const orlenPromise = isDomesticPL
      ? furgonetkaClient.calculateShipping({
          pickup: { ...basePickup, point: SAMPLE_LOCKER_POINTS.PL.orlen },
          receiver: { ...baseReceiver, point: SAMPLE_LOCKER_POINTS.PL.orlen },
          parcels,
        }).catch(() => null)
      : Promise.resolve(null);

    const [doorRes, inpostRes, orlenRes] = await Promise.all([
      doorPromise,
      inpostLockerPromise,
      orlenPromise,
    ]);

    const optionsMap = new Map<string, any>();

    // Helper to register an option with Printis safety buffer (+3%, min +1 PLN)
    const addOption = (
      id: string,
      carrier: string,
      service: string,
      icon: string,
      deliveryDays: string,
      description: string,
      isPickup: boolean,
      rawPricePln: number,
      serviceId: number | null
    ) => {
      if (!rawPricePln || rawPricePln <= 0) return;
      const bufferedPln = applyShippingSafetyMarginPln(rawPricePln);
      const priceEur = convertShippingPlnToEur(bufferedPln, plnToEur);
      optionsMap.set(id, {
        id,
        carrier,
        service,
        icon,
        deliveryDays,
        description,
        isPickup,
        rawFurgonetkaPln: Math.round(rawPricePln * 100) / 100,
        pricePln: bufferedPln,
        priceEur,
        serviceId,
      });
    };

    // Process Door-to-Door services
    const doorServices = extractServicesList(doorRes);
    for (const s of doorServices) {
      if (s.available === false || (s.errors && s.errors.length > 0)) continue;
      const sKey = (s.service || s.courier || s.service_name || '').toLowerCase();
      if (!ALLOWED_SERVICES.has(sKey)) continue;

      const rawPln = extractGrossPricePln(s);
      if (rawPln <= 0) continue;

      const days = isDomesticPL ? '1-2' : targetCountry === 'IT' || originCountry === 'IT' ? '3-5' : '2-4';

      if (sKey === 'inpost' || sKey === 'inpostkurier') {
        // Without a receiver point, InPost returns courier/door delivery
        if (isDomesticPL) {
          addOption('inpost_kurier', 'InPost', 'InPost Kurier', '🟢', '1-2', 'Door-to-door delivery', false, rawPln, s.service_id ?? null);
        }
      } else if (sKey === 'dpd' || sKey === 'dpd_international') {
        addOption(
          isDomesticPL ? 'dpd_domestic' : 'dpd_international',
          'DPD',
          isDomesticPL ? 'DPD Classic' : 'DPD International',
          '🔴',
          days,
          isDomesticPL ? 'Door-to-door delivery' : 'International door-to-door',
          false,
          rawPln,
          s.service_id ?? null
        );
      } else if (sKey === 'gls') {
        addOption(
          'gls_domestic',
          'GLS',
          isDomesticPL ? 'GLS Courier' : 'GLS International',
          '🔵',
          days,
          isDomesticPL ? 'Door-to-door delivery' : 'International door-to-door',
          false,
          rawPln,
          s.service_id ?? null
        );
      } else if (sKey === 'dhl' && isDomesticPL) {
        addOption('dhl_domestic', 'DHL', 'DHL Courier', '📦', '1-2', 'Door-to-door delivery', false, rawPln, s.service_id ?? null);
      } else if (sKey === 'fedex') {
        addOption(
          'fedex_domestic',
          'FedEx',
          isDomesticPL ? 'FedEx Economy' : 'FedEx International',
          '🟣',
          days,
          isDomesticPL ? 'Door-to-door delivery' : 'International door-to-door',
          false,
          rawPln,
          s.service_id ?? null
        );
      } else if (sKey === 'ups') {
        addOption(
          'ups_domestic',
          'UPS',
          isDomesticPL ? 'UPS Standard' : 'UPS International',
          '🟤',
          days,
          isDomesticPL ? 'Door-to-door delivery' : 'International door-to-door',
          false,
          rawPln,
          s.service_id ?? null
        );
      } else if (sKey === 'poczta' && isDomesticPL) {
        addOption('poczta_polska', 'Poczta', 'Poczta Polska', '⚪', '2-4', 'Door-to-door delivery', false, rawPln, s.service_id ?? null);
      }
    }

    // Process InPost Paczkomat / InPost International Locker quote
    const inpostServices = extractServicesList(inpostRes);
    const inpostMatch = inpostServices.find(
      (s: any) => (s.service || '').toLowerCase() === 'inpost' && s.available !== false && (!s.errors || s.errors.length === 0)
    );
    if (inpostMatch) {
      const rawPln = extractGrossPricePln(inpostMatch);
      if (rawPln > 0) {
        addOption(
          'inpost_paczkomat',
          'InPost',
          isDomesticPL ? 'Paczkomat' : 'InPost International',
          '🟢',
          isDomesticPL ? '1-2' : targetCountry === 'CZ' ? '2-3' : '3-5',
          isDomesticPL ? 'Parcel locker pickup' : 'Parcel locker / Pickup point',
          true,
          rawPln,
          inpostMatch.service_id ?? null
        );
      }
    }

    // Process Orlen Paczka (PL domestic only)
    const orlenServices = extractServicesList(orlenRes);
    const orlenMatch = orlenServices.find(
      (s: any) => (s.service || '').toLowerCase() === 'orlen' && s.available !== false && (!s.errors || s.errors.length === 0)
    );
    if (orlenMatch) {
      const rawPln = extractGrossPricePln(orlenMatch);
      if (rawPln > 0) {
        addOption(
          'orlen_paczka',
          'Orlen',
          'Orlen Paczka',
          '🟠',
          '1-3',
          'Parcel locker / Pickup point',
          true,
          rawPln,
          orlenMatch.service_id ?? null
        );
      }
    }

    let finalOptions = Array.from(optionsMap.values()).sort((a, b) => a.pricePln - b.pricePln);

    if (Array.isArray(disabledCouriers) && disabledCouriers.length > 0 && finalOptions.length > 0) {
      finalOptions = filterOptionsByDisabledCouriers(finalOptions as any, disabledCouriers) as any[];
    }

    return NextResponse.json({
      success: finalOptions.length > 0,
      fromCountry: originCountry,
      toCountry: targetCountry,
      plnToEurRateUsed: plnToEur,
      options: finalOptions,
    });
  } catch (err: any) {
    console.error('[Furgonetka Calculate] Error:', err?.message || err);
    return NextResponse.json({ success: false, error: null, options: [] }, { status: 200 });
  }
}
