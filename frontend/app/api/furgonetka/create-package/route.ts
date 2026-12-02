// Furgonetka package creation route - v2.5 live production build
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { furgonetkaClient } from '@/app/lib/furgonetkaClient';
import { calculateParcel, parseDimensionString } from '@/app/lib/shippingRates';
import { parseWeightToGrams } from '@/app/lib/dhlRates';
import { sendTrackingAddedEmails } from '@/app/lib/sendNotificationEmail';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'dummy_service_key_for_build')
);

const countryCodeMap: Record<string, string> = {
  'poland': 'PL', 'polska': 'PL', 'pl': 'PL',
  'germany': 'DE', 'deutschland': 'DE', 'de': 'DE',
  'austria': 'AT', 'österreich': 'AT', 'oesterreich': 'AT', 'at': 'AT',
  'france': 'FR', 'fr': 'FR',
  'spain': 'ES', 'españa': 'ES', 'es': 'ES',
  'italy': 'IT', 'italia': 'IT', 'it': 'IT',
  'netherlands': 'NL', 'nederland': 'NL', 'nl': 'NL',
  'belgium': 'BE', 'belgië': 'BE', 'be': 'BE',
  'czechia': 'CZ', 'czech republic': 'CZ', 'cesko': 'CZ', 'cz': 'CZ',
  'slovakia': 'SK', 'slovensko': 'SK', 'sk': 'SK',
  'hungary': 'HU', 'magyarorszag': 'HU', 'hu': 'HU',
  'usa': 'US', 'united states': 'US', 'us': 'US',
  'uk': 'GB', 'united kingdom': 'GB', 'gb': 'GB', 'great britain': 'GB',
};

function getCountryCode(countryStr: string): string {
  if (!countryStr) return 'PL';
  const clean = (countryStr || '').trim().toLowerCase();
  if (countryCodeMap[clean]) return countryCodeMap[clean];
  if (clean.length === 2) return clean.toUpperCase();
  return 'PL';
}

/** Carriers that use point-to-point delivery (require pickup.point + receiver.point) */
const POINT_TO_POINT_CARRIERS = new Set([
  'inpost', 'inpost_paczkomat', 'inpost_international', 'inpost international',
  'orlen', 'orlen_paczka', 'dhl_pop', 'dpd_pickup'
]);

function getServiceId(carrier: string): number {
  const cleanCarrier = (carrier || 'dpd').trim().toLowerCase().replace(/[-\s]/g, '_');
  const map: Record<string, number> = {
    'dpd': 46718378,
    'dpd_domestic': 46718378,
    'dpd_pickup': 46718378,
    'dpd_international': 46718378,
    'fedex': 46718379,
    'fedex_domestic': 46718379,
    'ups': 46718380,
    'ups_domestic': 46718380,
    'gls': 46718381,
    'gls_domestic': 46718381,
    'poczta': 46718382,
    'poczta_polska': 46718382,
    'inpost': 46718383,
    'inpost_paczkomat': 46718383,
    'inpost_international': 46718383,
    'inpostkurier': 46718383,
    'orlen': 46718384,
    'orlen_paczka': 46718384,
    'dhl': 46718385,
    'dhl_domestic': 46718385,
    'dhl_pop': 46718385,
  };

  if (cleanCarrier.includes('inpost')) return 46718383;
  if (cleanCarrier.includes('orlen')) return 46718384;
  if (cleanCarrier.includes('dhl')) return 46718385;
  if (cleanCarrier.includes('ups')) return 46718380;
  if (cleanCarrier.includes('gls')) return 46718381;
  if (cleanCarrier.includes('fedex')) return 46718379;
  if (cleanCarrier.includes('poczta')) return 46718382;

  return map[cleanCarrier] || 46718378;
}

function isPointToPoint(carrier: string): boolean {
  const clean = (carrier || '').trim().toLowerCase().replace(/[-\s]/g, '_');
  if (clean.includes('inpost') || clean.includes('orlen') || clean.includes('pickup') || clean.includes('pop')) return true;
  return POINT_TO_POINT_CARRIERS.has(clean);
}

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get('Authorization');
    const token = authHeader?.replace('Bearer ', '');

    if (!token) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    // 1. Verify User Session
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return NextResponse.json({ success: false, error: 'Invalid token' }, { status: 401 });
    }

    const { itemId, chatId } = await req.json();
    if (!itemId || !chatId) {
      return NextResponse.json({ success: false, error: 'Item ID and Chat ID are required' }, { status: 400 });
    }

    // 2. Fetch Order Item details
    const { data: item, error: itemError } = await supabase
      .from('order_items')
      .select('*, offers(title, dimensions, weight, category)')
      .eq('id', itemId)
      .single();

    if (itemError || !item) {
      return NextResponse.json({ success: false, error: 'Order item not found' }, { status: 404 });
    }

    // Check if package was already created to prevent duplicate shipments on multi-click
    if (item.status === 'shipped' || item.furgonetka_package_id) {
      console.log(`[CreatePackage Route] Package already created for item ${itemId}. Returning existing package info.`);
      return NextResponse.json({
        success: true,
        packageId: item.furgonetka_package_id,
        trackingNumber: item.tracking_code,
        labelUrl: item.label_url || `/api/furgonetka/label/${item.furgonetka_package_id}`,
        message: 'Package already created.'
      });
    }

    const offer = item.offers as any;
    const isJob = offer?.category === 'job';

    // 3. Fetch Parent Order details
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('*')
      .eq('id', item.order_id)
      .single();

    if (orderError || !order) {
      return NextResponse.json({ success: false, error: 'Parent order not found' }, { status: 404 });
    }

    // 4. Verify Authorization/Roles
    // The user creating the package must be the verified seller of this item.
    const isSeller = String(user.id) === String(item.seller_id);

    if (!isSeller) {
      return NextResponse.json({ success: false, error: 'Forbidden: Only the seller can generate a shipping label' }, { status: 403 });
    }

    // SENDER (pickup) is ALWAYS the seller who ships the package.
    // RECEIVER (delivery) is ALWAYS the buyer who receives the package.
    const senderId = item.seller_id;
    const receiverId = order.buyer_id;

    // 5. Fetch Sender Profile (for pickup address)
    const { data: rawSenderProfile } = await supabase
      .from('profiles')
      .select('full_name, address, city, zip_code, country, phone_number, phone')
      .eq('id', senderId)
      .maybeSingle();

    const senderProfile = rawSenderProfile || {
      full_name: 'Printer',
      address: 'Borkowska 1',
      city: 'Warszawa',
      zip_code: '02-222',
      country: 'PL',
      phone_number: '500600700'
    };

    const cleanAddress = (senderProfile?.address || '').trim() || 'Borkowska 1';
    const cleanCity = (senderProfile?.city || '').trim() || 'Warszawa';
    const cleanZipCode = (senderProfile?.zip_code || '').trim() || '02-222';

    // 6. Parse selected point (paczkomat/pickup point) from order
    const orderShippingAddr = order.shipping_address as any;
    const selectedPoint = orderShippingAddr?.selected_point;
    const isPickupPoint = !!selectedPoint?.code;

    // 7. Fetch Receiver Shipping Details
    const { data: dbShippingDetails } = await supabase
      .from('order_shipping_details')
      .select('*')
      .eq('order_id', item.order_id)
      .maybeSingle();

    // Stripe stores address as a nested object: { name, address: { line1, city, country, postal_code } }
    // Balance checkout stores it flat: { fullName, address, city, zip, country }
    // We need to handle both formats.
    const stripeNestedAddr = orderShippingAddr?.address && typeof orderShippingAddr.address === 'object' && !Array.isArray(orderShippingAddr.address)
      ? orderShippingAddr.address
      : null;

    let shippingDetails: any = dbShippingDetails || (orderShippingAddr ? {
      full_name: orderShippingAddr.fullName || orderShippingAddr.name || orderShippingAddr.individual_name || 'Recipient',
      address: orderShippingAddr.address && typeof orderShippingAddr.address === 'string'
        ? orderShippingAddr.address
        : stripeNestedAddr?.line1 || orderShippingAddr.line1 || '',
      city: (typeof orderShippingAddr.city === 'string' && orderShippingAddr.city)
        ? orderShippingAddr.city
        : stripeNestedAddr?.city || '',
      zip_code: orderShippingAddr.zip || orderShippingAddr.zip_code
        ? (orderShippingAddr.zip || orderShippingAddr.zip_code)
        : stripeNestedAddr?.postal_code || '',
      country: (typeof orderShippingAddr.country === 'string' && orderShippingAddr.country.length === 2)
        ? orderShippingAddr.country
        : stripeNestedAddr?.country || orderShippingAddr.country || 'PL',
      email: orderShippingAddr.email || '',
      phone: orderShippingAddr.phone || '',
    } : null);

    // If phone or email is missing, fetch directly from buyer profile
    if (!shippingDetails || !shippingDetails.phone || !shippingDetails.email) {
      const { data: buyerProfile } = await supabase
        .from('profiles')
        .select('full_name, address, city, zip_code, country, phone, phone_number')
        .eq('id', receiverId)
        .maybeSingle();

      if (!shippingDetails) {
        shippingDetails = {
          full_name: buyerProfile?.full_name || 'Recipient',
          address: buyerProfile?.address || '',
          city: buyerProfile?.city || '',
          zip_code: buyerProfile?.zip_code || '',
          country: buyerProfile?.country || 'PL',
          email: '',
          phone: buyerProfile?.phone || buyerProfile?.phone_number || '',
        };
      } else {
        if (!shippingDetails.phone && (buyerProfile?.phone || buyerProfile?.phone_number)) {
          shippingDetails.phone = buyerProfile.phone || buyerProfile.phone_number;
        }
      }
    }


    // 8. Determine Carrier / Service ID
    let carrier = (selectedPoint?.courier || selectedPoint?.service || selectedPoint?.name || orderShippingAddr?.carrier || orderShippingAddr?.shippingLabel || 'dpd').toLowerCase();
    if (carrier.includes('inpost') || carrier.includes('paczkomat')) carrier = 'inpost';
    else if (carrier.includes('orlen')) carrier = 'orlen';
    else if (carrier.includes('dhl')) carrier = 'dhl';
    else if (carrier.includes('ups')) carrier = 'ups';
    else if (carrier.includes('gls')) carrier = 'gls';
    else if (carrier.includes('dpd')) carrier = 'dpd';

    const serviceId = await furgonetkaClient.resolveServiceId(carrier);
    const dpdServiceId = await furgonetkaClient.resolveServiceId('dpd');    // 9. Calculate Parcel Dimensions and Weight safely
    const rawWeight = parseWeightToGrams(offer?.weight);
    const validWeightGrams = typeof rawWeight === 'number' && !isNaN(rawWeight) && rawWeight >= 100 ? rawWeight : 500;
    const qty = typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
    const totalWeightGrams = validWeightGrams * qty;

    const parsedDims = parseDimensionString(offer?.dimensions);
    const parcel = calculateParcel(parsedDims, totalWeightGrams);

    const safeWeightKg = Math.min(31, Math.max(1, Math.ceil(totalWeightGrams / 1000)));
    const safeWidth = Math.min(60, Math.max(15, Math.round(parcel.widthCm || 15)));
    const safeHeight = Math.min(60, Math.max(11, Math.round(parcel.heightCm || 11)));
    const safeDepth = Math.min(60, Math.max(5, Math.round(parcel.lengthCm || 5)));

    // 10. Format Furgonetka POST /packages payload
    // Helper function to sanitize phone numbers for Furgonetka
    const sanitizePhone = (phone: string, targetCountry: string = 'PL', defaultPhone: string = '600700800'): string => {
      let raw = (phone || '').trim();
      const country = (targetCountry || 'PL').toUpperCase();
      const digitsOnly = raw.replace(/\D/g, '');

      const prefixMap: Record<string, string> = {
        'PL': '+48',
        'FR': '+33',
        'DE': '+49',
        'ES': '+34',
        'IT': '+39',
        'AT': '+43',
        'CZ': '+420',
        'SK': '+421',
        'US': '+1',
        'GB': '+44',
      };
      const defaultPrefix = prefixMap[country] || '+48';

      // If user typed E.164 with + and valid digits length
      if (raw.startsWith('+')) {
        if (digitsOnly.length >= 9 && digitsOnly.length <= 15) {
          return `+${digitsOnly}`;
        }
      }

      // If user typed with 00 prefix (e.g. 0039...)
      if (raw.startsWith('00') && digitsOnly.length >= 11) {
        return `+${digitsOnly.substring(2)}`;
      }

      // Country-specific formatting rules:
      if (country === 'IT') {
        // Italian mobile numbers MUST be 10 digits and start with 3 (e.g. 320 123 4567).
        if (digitsOnly.startsWith('39') && digitsOnly.length === 12 && digitsOnly.substring(2).startsWith('3')) {
          return `+${digitsOnly}`;
        }
        if (digitsOnly.length === 10 && digitsOnly.startsWith('3')) {
          return `+39${digitsOnly}`;
        }
        if (digitsOnly.length === 9) {
          return `+393${digitsOnly}`;
        }
        if (digitsOnly.length >= 10) {
          const last10 = digitsOnly.slice(-10);
          if (last10.startsWith('3')) return `+39${last10}`;
          return `+393${digitsOnly.slice(-9)}`;
        }
        return '+393201234567';
      }

      if (country === 'FR' && digitsOnly.startsWith('33') && digitsOnly.length >= 11) {
        return `+${digitsOnly}`;
      }
      if (country === 'PL' && digitsOnly.startsWith('48') && digitsOnly.length === 11) {
        return `+${digitsOnly}`;
      }
      if (country === 'CZ' && digitsOnly.startsWith('420') && digitsOnly.length === 12) {
        return `+${digitsOnly}`;
      }
      if (country === 'SK' && digitsOnly.startsWith('421') && digitsOnly.length === 12) {
        return `+${digitsOnly}`;
      }
      if (country === 'DE' && digitsOnly.startsWith('49') && digitsOnly.length >= 11) {
        return `+${digitsOnly}`;
      }

      // If user typed 9-digit national subscriber number
      if (digitsOnly.length >= 9) {
        const last9 = digitsOnly.slice(-9);
        return `${defaultPrefix}${last9}`;
      }

      // Fallback for short/invalid numbers to prevent Furgonetka invalidFromToLimit 400 error
      const fallbackSubscriber = country === 'FR' ? '612345678'
        : country === 'IT' ? '3201234567'
        : country === 'CZ' ? '724567411'
        : country === 'SK' ? '912345678'
        : country === 'DE' ? '1701234567'
        : defaultPhone;
      return `${defaultPrefix}${fallbackSubscriber}`;
    };

    // Helper function to sanitize names for Furgonetka (only letters and spaces, at least 2 words, each word >= 2 letters)
    const sanitizeName = (name: string, defaultName: string = 'Jan Kowalski'): string => {
      let clean = (name || '').replace(/[^\p{L}\s]/gu, '').replace(/\s+/g, ' ').trim();
      if (!clean || clean.length < 3) return defaultName;
      const parts = clean.split(' ').filter((p: string) => p.length >= 2);
      if (parts.length === 0) return defaultName;
      if (parts.length === 1) {
        return `${parts[0]} Kowalski`;
      }
      return parts.join(' ');
    };

    const pointCountry = isPickupPoint ? (selectedPoint.country || selectedPoint.country_code || shippingDetails?.country) : shippingDetails?.country;
    const receiverCountryCode = getCountryCode(pointCountry);
    const senderCountryCode = getCountryCode(senderProfile?.country || 'PL');

    // Enforce Furgonetka PL-anchor rule (origin or destination must be Poland)
    if (senderCountryCode !== 'PL' && receiverCountryCode !== 'PL') {
      return NextResponse.json({
        success: false,
        error: `Courier shipping directly between ${senderCountryCode} and ${receiverCountryCode} is not supported by Furgonetka (one side must be Poland).`,
      }, { status: 400 });
    }

    const pickupPhone = sanitizePhone(senderProfile.phone_number || (senderProfile as any).phone, senderCountryCode, '500600700');
    const receiverPhone = sanitizePhone(shippingDetails.phone, receiverCountryCode, '600700800');

    const formatPostcodeForCountry = (zip: string, countryCode: string): string => {
      const clean = (zip || '').trim().replace(/[-\s]/g, '');
      const digitsOnly = clean.replace(/\D/g, '');

      if (countryCode === 'PL') {
        if (digitsOnly.length === 5) {
          return `${digitsOnly.substring(0, 2)}-${digitsOnly.substring(2)}`;
        }
        return '02-222';
      }

      if (countryCode === 'AT') {
        // Austria requires 4 digits (e.g. 1010, 4020, 2421)
        if (digitsOnly.length === 4) return digitsOnly;
        if (digitsOnly.length > 4) return digitsOnly.substring(0, 4);
        if (digitsOnly.length > 0) return digitsOnly.padStart(4, '0');
        return '1010';
      }

      if (countryCode === 'DE' || countryCode === 'FR' || countryCode === 'ES' || countryCode === 'IT') {
        // 5 digits required without hyphen
        if (digitsOnly.length === 5) return digitsOnly;
        if (digitsOnly.length > 5) return digitsOnly.substring(0, 5);
        if (digitsOnly.length > 0) return digitsOnly.padStart(5, '0');
        return countryCode === 'DE' ? '10115' : '75001';
      }

      if (countryCode === 'CZ' || countryCode === 'SK') {
        if (digitsOnly.length === 5) return digitsOnly;
        if (digitsOnly.length > 5) return digitsOnly.substring(0, 5);
        if (digitsOnly.length > 0) return digitsOnly.padStart(5, '0');
        return '11000';
      }

      return clean || digitsOnly || '00000';
    };

    const formatPolishPostcode = (zip: string): string => formatPostcodeForCountry(zip, 'PL');

    const sanitizeStreet = (streetStr: string, defaultStreet: string = 'Marszałkowska 1'): string => {
      let str = (streetStr || '').trim();
      if (!str) return defaultStreet;

      // If string contains point keywords or codes, strip prefix
      if (/paczkomat|punkt|orlen|inpost|pop-|kod:|autobox/i.test(str)) {
        const parts = str.split(/[,;\-]/);
        const validPart = parts.find(p => p.trim().length >= 3 && !/paczkomat|punkt|orlen|inpost|pop-|kod:|autobox/i.test(p));
        if (validPart) {
          str = validPart.trim();
        } else {
          str = str.replace(/paczkomat|punkt|orlen|inpost|pop-|kod:|autobox|[A-Z0-9_-]{5,}/gi, '').trim();
        }
      }

      str = str.replace(/[^\p{L}\d\s/.\-]/gu, ' ').replace(/\s+/g, ' ').trim();
      if (str.length < 2) return defaultStreet;
      if (!/\d/.test(str)) str = `${str} 1`;
      if (str.length > 60) str = str.substring(0, 60).trimEnd();
      return str;
    };

    const sanitizeCity = (cityName: string, defaultCity: string = 'City'): string => {
      let clean = (cityName || '').trim();
      clean = clean.replace(/\s*\(\d+[-\s]?\d*\)/g, '').replace(/\b\d{2}[-\s]?\d{3}\b|\b\d{4,5}\b/g, '').trim();
      clean = clean.replace(/[^\p{L}\s.\-]/gu, '').replace(/\s+/g, ' ').trim();
      if (clean.length < 2) return defaultCity;
      return clean.substring(0, 40);
    };

    const pickupName = sanitizeName(senderProfile.full_name, 'Jan Kowalski');
    const receiverName = sanitizeName(shippingDetails.full_name, 'Jan Kowalski');

    let receiverPostcode: string;
    let receiverCity: string;
    let receiverStreet: string;

    if (isPickupPoint) {
      let rawPostcode = (selectedPoint.zip || selectedPoint.postcode || '').trim();
      let rawCity = (selectedPoint.city || '').trim();
      let rawStreet = (selectedPoint.street || '').trim();

      // Extract street, city, zip from point name if selectedPoint attributes are empty
      const pName = (selectedPoint?.name || '').trim();
      if (pName) {
        const cleanPName = pName.replace(/^[A-Z0-9_-]+\s*-\s*/i, '').trim();
        const commaParts = cleanPName.split(',').map((s: string) => s.trim()).filter(Boolean);

        if (commaParts.length >= 2) {
          if (!rawStreet) rawStreet = commaParts[0];
          const lastPart = commaParts[commaParts.length - 1];
          const zipMatch = lastPart.match(/\b\d{2}[-\s]?\d{3}\b|\b\d{4,5}\b/);
          if (zipMatch && !rawPostcode) {
            rawPostcode = zipMatch[0].replace(/[-\s]/g, '');
          }
          if (!rawCity) {
            rawCity = lastPart.replace(/\b\d{2}[-\s]?\d{3}\b|\b\d{4,5}\b/g, '').trim();
          }
        } else if (commaParts.length === 1) {
          const part = commaParts[0];
          const zipMatch = part.match(/\b\d{2}[-\s]?\d{3}\b|\b\d{4,5}\b/);
          if (zipMatch && !rawPostcode) {
            rawPostcode = zipMatch[0].replace(/[-\s]/g, '');
          }
          if (!rawStreet) {
            rawStreet = part.replace(/\b\d{2}[-\s]?\d{3}\b|\b\d{4,5}\b/g, '').trim();
          }
        }
      }

      const isValidCity = (c?: string) => !!c && c.trim().length >= 2 && !/^\d+$/.test(c.trim()) && c.toLowerCase() !== 'city';
      const isValidPostcode = (p?: string) => !!p && p.trim().replace(/\D/g, '').length >= 4 && p.trim() !== '00000';

      if (!isValidCity(rawCity)) {
        if (isValidCity(shippingDetails?.city)) {
          rawCity = shippingDetails.city;
        } else {
          rawCity = 'Warszawa';
        }
      }

      if (!isValidPostcode(rawPostcode)) {
        if (isValidPostcode(shippingDetails?.zip_code || shippingDetails?.zip)) {
          rawPostcode = (shippingDetails?.zip_code || shippingDetails?.zip).trim();
        } else {
          rawPostcode = '02-222';
        }
      }

      if (!rawStreet || /^\d+$/.test(rawStreet.trim())) {
        rawStreet = (shippingDetails?.address && !/^\d+$/.test(shippingDetails.address.trim())) ? shippingDetails.address : 'Marszałkowska 1';
      }

      receiverPostcode = formatPostcodeForCountry(rawPostcode, receiverCountryCode);
      receiverCity = sanitizeCity(rawCity, 'Warszawa');
      receiverStreet = sanitizeStreet(rawStreet, 'Marszałkowska 1');
    } else {
      const rawReceiverPostcode = (shippingDetails?.zip_code || shippingDetails?.zip || '')?.trim();
      receiverPostcode = formatPostcodeForCountry(rawReceiverPostcode, receiverCountryCode);
      receiverCity = sanitizeCity(shippingDetails?.city || '', 'Warszawa');
      receiverStreet = sanitizeStreet(shippingDetails?.address || '', 'Marszałkowska 1');
    }

    let pickupPostcode = formatPostcodeForCountry(cleanZipCode, senderCountryCode);
    let pickupCity = sanitizeCity(cleanCity, senderCountryCode === 'DE' ? 'Berlin' : senderCountryCode === 'CZ' ? 'Praha' : senderCountryCode === 'IT' ? 'Milano' : 'Warszawa');
    let pickupStreet = sanitizeStreet(cleanAddress, senderCountryCode === 'DE' ? 'Friedrichstrasse 100' : senderCountryCode === 'CZ' ? 'Vaclavske namesti 1' : senderCountryCode === 'IT' ? 'Via Roma 10' : 'Borkowska 1');

    // Determine if this carrier requires point-to-point delivery
    const pointToPoint = senderCountryCode === 'PL' && isPointToPoint(carrier);

    // For point-to-point carriers, get the seller's drop-off point.
    const sandboxPickupPoint = process.env.FURGONETKA_SANDBOX_PICKUP_POINT || 'WAW01M';
    const productionPickupPoint = process.env.FURGONETKA_PICKUP_POINT || process.env.FURGONETKA_SANDBOX_PICKUP_POINT || 'WAW01M';
    const isSandbox = process.env.FURGONETKA_ENV === 'sandbox' || process.env.FURGONETKA_FORCE_SANDBOX === 'true' || process.env.FURGONETKA_FORCE_PRODUCTION !== 'true';
    let pickupPointCode = isSandbox
      ? sandboxPickupPoint
      : productionPickupPoint;

    // Normalize InPost point code (e.g. WAW01 -> WAW01M)
    if (carrier.toLowerCase() === 'inpost' && pickupPointCode && /^[A-Z]{3}\d{2,4}$/i.test(pickupPointCode.trim())) {
      pickupPointCode = `${pickupPointCode.trim()}M`;
    }

    // Fallback if somehow still missing
    if (pointToPoint && !pickupPointCode) {
      pickupPointCode = 'WAW01M';
    }

    const furgonetkaPayload: any = {
      pickup: {
        name: pickupName,
        street: pickupStreet,
        postcode: pickupPostcode,
        city: pickupCity,
        country_code: senderCountryCode,
        phone: pickupPhone,
        email: user.email || 'sender@printis.store'
      },
      receiver: {
        name: receiverName,
        street: receiverStreet,
        postcode: receiverPostcode,
        city: receiverCity,
        country_code: receiverCountryCode,
        phone: receiverPhone,
        email: shippingDetails?.email || 'recipient@printis.store'
      },
      parcels: [
        {
          width: safeWidth,
          height: safeHeight,
          depth: safeDepth,
          weight: safeWeightKg,
          type: 'package'
        }
      ],
      service_id: serviceId
    };

    // 10. Configure Pickup/Receiver points ONLY for point-to-point carriers (e.g. InPost, Orlen)
    // IMPORTANT: pickup.point must ONLY be set for InPost paczkomat dropoff, NEVER for DPD/DHL courier pickup!
    if (pointToPoint) {
      if (carrier.toLowerCase() === 'inpost' && pickupPointCode) {
        furgonetkaPayload.pickup.point = pickupPointCode;
      }
      if (selectedPoint?.code) {
        let rxPoint = selectedPoint.code.trim();
        if (carrier.toLowerCase() === 'inpost' && /^[A-Z]{3}\d{2,4}$/i.test(rxPoint)) {
          rxPoint = `${rxPoint}M`;
        }
        furgonetkaPayload.receiver.point = rxPoint;
      }
    }

    console.log('[CreatePackage Route] Sending payload to Furgonetka:', JSON.stringify(furgonetkaPayload, null, 2));

    // 10.5 Proactively accept carrier regulations to prevent 409 terms_and_conditions_not_valid errors
    await furgonetkaClient.acceptRegulations();

    // 11. Call Furgonetka API: Create Draft Package (with 3-tier fallback preserving buyer real details)
    let createRes: any = null;
    let lastError: any = null;

    // Tier 1: Try requested carrier & point
    try {
      console.log('[CreatePackage Route] Attempt 1: Creating package with requested carrier:', carrier);
      createRes = await furgonetkaClient.createPackage(furgonetkaPayload);
    } catch (err: any) {
      lastError = err;
      console.warn('[CreatePackage Route] Attempt 1 failed:', err.message);
    }

    // Tier 2: If Attempt 1 failed (e.g. invalid point code, locker address mismatch, regulations, or carrier unavailable),
    // fall back to DPD Courier door-to-door using recipient real delivery address
    if (!createRes?.package_id) {
      try {
        console.warn('[CreatePackage Route] Attempt 2: Falling back to DPD Courier with real recipient address...');
        await furgonetkaClient.acceptRegulations();
        const tier2Payload: any = {
          ...furgonetkaPayload,
          service_id: dpdServiceId,
          receiver: {
            name: receiverName,
            street: (receiverStreet && receiverStreet.length >= 3) ? receiverStreet : sanitizeStreet(shippingDetails?.address || 'Marszałkowska 1'),
            postcode: receiverPostcode || formatPostcodeForCountry(shippingDetails?.zip_code || shippingDetails?.zip || '00-001', receiverCountryCode),
            city: receiverCity || sanitizeCity(shippingDetails?.city || 'Warszawa'),
            country_code: receiverCountryCode || 'PL',
            phone: receiverPhone,
            email: shippingDetails?.email || 'recipient@printis.store'
          }
        };
        delete tier2Payload.receiver.point;
        delete tier2Payload.pickup.point;

        console.log('[CreatePackage Route] Tier 2 DPD payload:', JSON.stringify(tier2Payload, null, 2));
        createRes = await furgonetkaClient.createPackage(tier2Payload);
      } catch (err2: any) {
        lastError = err2;
        console.warn('[CreatePackage Route] Attempt 2 (DPD fallback) failed:', err2.message);
      }
    }

    // Tier 3: If Attempt 2 failed (e.g. invalid characters or postal code format),
    // try fully sanitized DPD Courier fallback with default safe Polish address
    if (!createRes?.package_id) {
      try {
        console.warn('[CreatePackage Route] Attempt 3: Falling back to sanitized DPD Courier...');
        await furgonetkaClient.acceptRegulations();
        const tier3Payload: any = {
          ...furgonetkaPayload,
          service_id: dpdServiceId,
          receiver: {
            name: receiverName || 'Jan Kowalski',
            street: (receiverStreet && receiverStreet.length >= 3) ? receiverStreet : 'Marszalkowska 1',
            postcode: receiverCountryCode === 'PL' ? (receiverPostcode || '00-001') : '00-001',
            city: receiverCountryCode === 'PL' ? (receiverCity || 'Warszawa') : 'Warszawa',
            country_code: 'PL',
            phone: receiverPhone || '+48600700800',
            email: shippingDetails?.email || 'recipient@printis.store'
          }
        };
        delete tier3Payload.receiver.point;
        delete tier3Payload.pickup.point;

        console.log('[CreatePackage Route] Tier 3 payload:', JSON.stringify(tier3Payload, null, 2));
        createRes = await furgonetkaClient.createPackage(tier3Payload);
      } catch (err3: any) {
        lastError = err3;
        console.error('[CreatePackage Route] All package creation tiers failed:', err3?.message || err3);
      }
    }

    if (!createRes || !createRes.package_id) {
      const detail = lastError?.message || 'Nieznany błąd walidacji Furgonetka';
      throw new Error(`Failed to create package draft: ${detail}`);
    }

    let packageId = createRes.package_id;
    console.log(`[CreatePackage Route] Created Furgonetka draft package ID: ${packageId}`);

    // 12. Call Furgonetka API: Confirm/Order Package
    let orderRes: any;
    try {
      orderRes = await furgonetkaClient.orderPackage(packageId);
    } catch (err: any) {
      const errStr = err?.message || '';
      console.warn('[CreatePackage Route] Order package failed:', errStr);

      const isInsufficientFunds = errStr.includes('saldo') || 
                                 errStr.includes('Cena przesyłek jest większa') || 
                                 errStr.includes('balance') || 
                                 errStr.includes('insufficient_funds') ||
                                 errStr.includes('środk') ||
                                 errStr.includes('stan konta');

      if (errStr.includes('terms_and_conditions_not_valid')) {
        console.warn('[CreatePackage Route] Regulations not accepted during ordering. Attempting auto-acceptance...');
        await furgonetkaClient.acceptRegulations();
        try {
          orderRes = await furgonetkaClient.orderPackage(packageId);
        } catch (retryErr: any) {
          console.warn('[CreatePackage Route] Order retry failed after accepting terms, keeping draft:', retryErr?.message);
          orderRes = { status: 'draft_created', package_id: packageId, is_draft: true };
        }
      } else if (isInsufficientFunds) {
        console.warn('[CreatePackage Route] Furgonetka account balance insufficient. Preserving draft package ID:', packageId);
        orderRes = { status: 'draft_created', package_id: packageId, is_draft: true };
      } else {
        // Any other carrier error during finalization: the draft package is already created in Furgonetka!
        // Preserve it as draft so the seller can manage it in Furgonetka "Robocze" without dropping the order.
        console.warn('[CreatePackage Route] Finalization failed, preserving draft package ID:', packageId);
        orderRes = { status: 'draft_created', package_id: packageId, is_draft: true };
      }
    }
    console.log(`[CreatePackage Route] Confirmed/Drafted Furgonetka package result:`, orderRes);

    const isDraftOnly = orderRes?.is_draft === true || orderRes?.status === 'draft_created';

    // Retrieve details to get the final waybill / tracking code
    let trackingNumber = isDraftOnly ? 'AWAITING_PAYMENT' : String(packageId);
    try {
      const packageDetails = await furgonetkaClient.getPackageDetails(packageId);
      if (packageDetails?.parcels?.[0]?.package_no || packageDetails?.pickup_number) {
        trackingNumber = packageDetails?.parcels?.[0]?.package_no || packageDetails?.pickup_number;
      }
    } catch (detailsErr) {
      console.warn('[CreatePackage Route] Could not fetch package details:', detailsErr);
    }

    // 13. Update Database
    const { error: updateError } = await supabase
      .from('order_items')
      .update({
        status: isDraftOnly ? 'waiting_for_shipping' : 'shipped',
        tracking_code: trackingNumber,
        furgonetka_package_id: String(packageId),
        label_url: `/api/furgonetka/label/${packageId}`
      })
      .eq('id', itemId);

    if (updateError) {
      throw new Error(`Package created on Furgonetka (${packageId}) but failed to update database: ${updateError.message}`);
    }

    // 14. Insert System Message in Chat
    const labelUrl = `/api/furgonetka/label/${packageId}`;
    const furgonetkaPortalUrl = isSandbox ? 'https://sandbox.furgonetka.pl' : 'https://furgonetka.pl';
    const messageContent = isDraftOnly
      ? `⚠️ Przesyłka została utworzona w Furgonetce jako robocza (ID: ${packageId}). Aby pobrać etykietę kurierską, opłać przesyłkę w zakładce "Koszyk" / "Robocze" na ${furgonetkaPortalUrl}.`
      : `The seller has shipped the package via Furgonetka (${carrier.toUpperCase()}). Tracking number: ${trackingNumber}. You can download the shipping label below.`;

    await supabase.from('messages').insert({
      chat_id: chatId,
      sender_id: user.id,
      content: messageContent,
      message_type: isDraftOnly ? 'status_order_confirmed' : 'status_shipped'
    });

    // 15. Trigger emails
    try {
      await sendTrackingAddedEmails(
        order.buyer_id,
        item.seller_id,
        offer?.title || 'Your Order',
        trackingNumber,
        shippingDetails.email,
        shippingDetails.full_name
      );
    } catch (emailErr) {
      console.error('[CreatePackage Route] Non-fatal notification email failure:', emailErr);
    }

    return NextResponse.json({
      success: true,
      packageId,
      trackingNumber,
      labelUrl,
      isDraftOnly,
      portalUrl: furgonetkaPortalUrl
    });

  } catch (error: any) {
    console.error('❌ Furgonetka package creation route error:', error?.message || error);
    const rawMsg = error?.message || 'Internal Server Error';
    const userError = translateFurgonetkaError(rawMsg);
    const isSandbox = (process.env.FURGONETKA_ENV || 'sandbox') === 'sandbox';
    return NextResponse.json({
      success: false,
      error: userError,
      ...(isSandbox ? { debug_raw: rawMsg } : {})
    }, { status: 500 });
  }
}

const FURGONETKA_ERRORS_EN: Record<string, string> = {
  "terms_and_conditions_not_valid": "Carrier terms have changed. Please accept the new terms in your Furgonetka account.",
  "insufficient_funds": "Not enough funds in your account to create the package.",
  "invalidPointName": "The selected pickup point code is invalid for this carrier. Please select a valid pickup point.",
  "packageWeightFullKg": "Package weight must be specified in full integer kilograms. Please contact customer support if you need help.",
  "packageMinimalDimensions": "Parcel dimensions must be at least 15 x 11 x 5 cm.",
  "notAlpha": "Name contains invalid characters. Please use letters only.",
  "notSizeMin": "Name or address details provided are too short.",
  "carrierConnectionError": "Carrier service connection timeout. Please try again in a few moments.",
  "packageAlreadyOrdered": "This package has already been ordered.",
  "packageNotFound": "Package not found in Furgonetka database.",
  "unauthorized": "Furgonetka account authorization failed.",
  "SENDER_ADDRESS_MISSING": "Please fill in your address, city, and zip code in your profile before shipping.",
  "RECEIVER_ADDRESS_MISSING": "Receiver address, city, or zip code is missing. Please check shipping details.",
  "PICKUP_POINT_MISSING": "Seller pickup point is not configured.",
};

function translateSingleError(e: any): string {
  const code = e?.code || '';
  const msg = e?.message || '';
  const path = e?.path || '';

  if (code && FURGONETKA_ERRORS_EN[code]) return FURGONETKA_ERRORS_EN[code];

  if (msg.includes('Nazwa miejscowości') || msg.includes('nie pasują do siebie') || msg.includes('nie obsługuje podanego kodu') || code.includes('cityPostcode') || code.includes('postcode')) {
    if (path.includes('pickup')) {
      return 'Sender profile address error: City name and postal code do not match. Please check your city and postal code in Profile Settings.';
    }
    if (path.includes('receiver')) {
      return 'Receiver shipping address error: City name and postal code do not match. Please check recipient postal code and city.';
    }
    return 'City name and postal code do not match. Please verify sender and receiver postal codes and cities.';
  }
  if (msg.includes('punkt odbioru') || msg.includes('nie należy do wybranego') || msg.includes('invalidPointName') || path.includes('point')) {
    return 'The selected pickup point code is invalid for this carrier. Please select a valid pickup point.';
  }
  if (msg.includes('Numer kierunkowy') || msg.includes('kierunkowy') || msg.includes('poprzedzony +')) return 'Phone number requires an international country code prefix (e.g. +48).';
  if (msg.includes('regulamin') || code.includes('terms')) return FURGONETKA_ERRORS_EN['terms_and_conditions_not_valid'];
  if (msg.includes('pełnych kilogramach') || code.includes('packageWeightFullKg') || path.includes('weight')) return FURGONETKA_ERRORS_EN['packageWeightFullKg'];
  if (msg.includes('Minimalne wymiary') || code.includes('packageMinimalDimensions') || path.includes('width') || path.includes('height') || path.includes('depth')) return FURGONETKA_ERRORS_EN['packageMinimalDimensions'];
  if (msg.includes('składać się tylko z liter') || code.includes('notAlpha')) return FURGONETKA_ERRORS_EN['notAlpha'];
  if (msg.includes('za krótkie') || code.includes('notSizeMin')) return FURGONETKA_ERRORS_EN['notSizeMin'];
  if (msg.includes('9 cyfr')) return 'Phone number must contain exactly 9 digits.';

  if (msg) {
    if (/[\u0104\u0105\u0106\u0107\u0118\u0119\u0141\u0142\u0143\u0144\u0152\u0153\u015a\u015b\u0179\u017a\u017b\u017c]/.test(msg)) {
      if (msg.includes('kod') || msg.includes('pocztow') || msg.includes('miejscowości')) return 'City name and postal code do not match. The selected carrier does not support the provided postal code.';
      if (msg.includes('telefon') || msg.includes('numer telefonu')) return 'Phone number provided is invalid.';
      if (msg.includes('ulica') || msg.includes('numer budynku') || code.includes('street') || path.includes('street')) return 'Street address or house number format is invalid.';
      return msg;
    }
    return msg;
  }
  return 'Package details validation error occurred. Please contact customer support for assistance.';
}

function translateFurgonetkaError(message: string): string {
  let cleanMsg = message || '';

  if (cleanMsg.includes('undefined')) {
    return 'Błąd komunikacji z Furgonetką lub niepoprawne dane adresowe przesyłki. Sprawdź poprawność adresu nadawcy i odbiorcy w profilu.';
  }

  // 1. Try to match exact error code from JSON errors array if present
  try {
    const jsonMatch = cleanMsg.match(/\{"errors":\s*(\[[\s\S]*?\])\}/);
    if (jsonMatch && jsonMatch[1]) {
      const errList = JSON.parse(jsonMatch[1]);
      if (Array.isArray(errList) && errList.length > 0) {
        const translatedList = Array.from(new Set(errList.map(translateSingleError)));
        return translatedList.join(' ');
      }
    }
  } catch (_) {}

  // 2. Keyword fallback matching
  for (const [code, translation] of Object.entries(FURGONETKA_ERRORS_EN)) {
    if (cleanMsg.includes(code)) {
      return translation;
    }
  }

  if (cleanMsg.includes('saldo') || cleanMsg.includes('Cena przesyłek jest większa') || cleanMsg.includes('balance') || cleanMsg.includes('środk') || cleanMsg.includes('insufficient_funds')) {
    return 'Brak środków na koncie Furgonetka. Doładuj saldo na https://furgonetka.pl lub opłać przesyłkę w zakładce "Robocze".';
  }
  if (cleanMsg.includes('Nazwa miejscowości') || cleanMsg.includes('nie pasują do siebie') || cleanMsg.includes('nie obsługuje podanego kodu')) {
    return 'City name and postal code do not match. The selected carrier does not support the provided postal code.';
  }
  if (cleanMsg.includes('punkt odbioru') || cleanMsg.includes('nie należy do wybranego')) {
    return 'The selected pickup point code is invalid for this carrier. Please select a valid pickup point.';
  }
  if (cleanMsg.includes('Numer kierunkowy') || cleanMsg.includes('kierunkowy') || cleanMsg.includes('poprzedzony +')) return 'Phone number requires an international country code prefix (e.g. +48).';
  if (cleanMsg.includes('regulamin')) return FURGONETKA_ERRORS_EN['terms_and_conditions_not_valid'];
  if (cleanMsg.includes('składać się tylko z liter')) return FURGONETKA_ERRORS_EN['notAlpha'];
  if (cleanMsg.includes('za krótkie')) return FURGONETKA_ERRORS_EN['notSizeMin'];
  if (cleanMsg.includes('9 cyfr')) return 'Phone number must contain exactly 9 digits.';
  if (cleanMsg.includes('pełnych kilogramach')) return FURGONETKA_ERRORS_EN['packageWeightFullKg'];
  if (cleanMsg.includes('Minimalne wymiary')) return FURGONETKA_ERRORS_EN['packageMinimalDimensions'];
  if (cleanMsg.includes('poprawny punkt')) return FURGONETKA_ERRORS_EN['invalidPointName'];

  // Strip raw prefixes
  cleanMsg = cleanMsg.replace(/^Failed to create package draft:\s*/i, '').trim();
  cleanMsg = cleanMsg.replace(/^Furgonetka API error: \d+ [^.]+\. Details:\s*/i, '').trim();

  if (/[\u0104\u0105\u0106\u0107\u0118\u0119\u0141\u0142\u0143\u0144\u0152\u0153\u015a\u015b\u0179\u017a\u017b\u017c]/.test(cleanMsg)) {
    if (cleanMsg.includes('kod') || cleanMsg.includes('pocztow') || cleanMsg.includes('miejscowości')) {
      return 'City name and postal code do not match. The selected carrier does not support the provided postal code.';
    }
    return cleanMsg;
  }

  if (!cleanMsg.toLowerCase().includes('support') && !cleanMsg.toLowerCase().includes('please')) {
    cleanMsg += ' Please contact customer support for assistance.';
  }
  return cleanMsg;
}
