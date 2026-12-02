'use client';

import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Script from 'next/script';
import { supabase } from '../lib/supabase';
import { useCart } from '../../context/CartContext';
import { useCurrency } from '../../context/CurrencyContext';
import {
  CreditCard, ArrowLeft, Loader2, MapPin,
  ShieldCheck, Wallet, Package, Truck,
  AlertCircle, Zap, TrendingUp, Plus, CheckCircle2
} from 'lucide-react';
import Link from 'next/link';
import { parseWeightToGrams } from '../lib/dhlRates';
import {
  SUPPORTED_PHYSICAL_COUNTRIES,
  DIGITAL_ONLY_COUNTRIES,
  isPhysicalShippingSupported,
  isFurgonetkaRouteSupported,
  getCountryInfo,
  normalizeCountryCode,
  notifyCountryInterest,
} from '../lib/countryConfig';
import { calculateOrderFees } from '../lib/feeCalculator';
import {
  getShippingOptions,
  calculateParcel,
  parseDimensionString,
  filterOptionsByDisabledCouriers,
  ShippingOption
} from '../lib/shippingRates';

function sanitizeSavedAddress(addr: string | null | undefined): string {
  if (!addr) return '';
  const clean = addr.trim();
  // Strip corrupted Paczkomat prefix e.g. "FR_FR018259 - 86 Rue Abbé Pierre, 87-100 Limoges" or "PL_WAW01 - Ul. X"
  if (/^[A-Z0-9_]{4,20}\s*-\s*/i.test(clean)) {
    const parts = clean.split('-').slice(1).join('-').trim();
    return parts;
  }
  return clean;
}

function CheckoutInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedSellerId = searchParams.get('sellerId');
  const isTopup = searchParams.get('type') === 'topup';

  const [paymentMethod, setPaymentMethod] = useState<'stripe' | 'balance'>(isTopup ? 'stripe' : ((searchParams.get('method') as 'stripe' | 'balance') || 'stripe'));
  const [balance, setBalance] = useState<number | null>(null);

  const { currency, rates, formatPrice } = useCurrency();
  const cart = useCart();
  const rawItems = cart?.items || [];

  const items = useMemo(() => {
    if (isTopup) return [];
    if (selectedSellerId) {
      return rawItems.filter(i => i.seller_id === selectedSellerId);
    }
    if (rawItems.length > 0) {
      const firstSellerId = rawItems[0].seller_id;
      return rawItems.filter(i => i.seller_id === firstSellerId);
    }
    return [];
  }, [rawItems, selectedSellerId, isTopup]);

  const [topupAmount, setTopupAmount] = useState<string>('10');

  const numericTopup = parseFloat(topupAmount) || 0;
  const cartTotalEur = isTopup
    ? (numericTopup / (rates?.[currency] || 1))
    : items.reduce((total, item) => total + (item.price * item.quantity), 0);

  const [loading, setLoading] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [fetchingProfile, setFetchingProfile] = useState(true);
  const [offerWeights, setOfferWeights] = useState<Record<string, number>>({});
  const [offerDimensions, setOfferDimensions] = useState<Record<string, string>>({});
  const [sellerCountries, setSellerCountries] = useState<Record<string, string>>({});
  const [sellerAddresses, setSellerAddresses] = useState<Record<string, { city: string; zip: string }>>({});
  const [sellerDisabledCouriers, setSellerDisabledCouriers] = useState<Record<string, string[]>>({});
  const [interestSentForCountry, setInterestSentForCountry] = useState<string | null>(null);
  const [sellerDeliverySettings, setSellerDeliverySettings] = useState<Record<string, any>>({});
  // Flag: true once seller profile data (including disabled_couriers) has been fetched
  const [sellerDataLoaded, setSellerDataLoaded] = useState(false);
  const [selectedShipping, setSelectedShipping] = useState<ShippingOption | null>(null);
  // Stable options — never clears once set, prevents spinner flash between re-renders
  const [stableShippingOptions, setStableShippingOptions] = useState<ShippingOption[]>([]);
  const [shippingLoading, setShippingLoading] = useState(false);
  const [selectedPoint, setSelectedPoint] = useState<{
    code: string;
    name: string;
    street: string;
    city: string;
    zip: string;
    courier: string;
  } | null>(null);
  const [showMapError, setShowMapError] = useState(false);

  const isPickupOption = selectedShipping?.id === 'inpost_paczkomat' || selectedShipping?.id === 'dpd_pickup' || selectedShipping?.id === 'dhl_pop' || selectedShipping?.id === 'orlen_paczka';

  const prevShippingIdRef = useRef<string | null>(null);

  useEffect(() => {
    const currentId = selectedShipping?.id || null;
    if (prevShippingIdRef.current && prevShippingIdRef.current !== currentId) {
      // Only reset selected pickup point if user manually switched shipping carrier/method!
      setSelectedPoint(null);
      setShowMapError(false);
    }
    prevShippingIdRef.current = currentId;
  }, [selectedShipping]);

  const openFurgonetkaMap = () => {
    if (typeof window === 'undefined' || !(window as any).Furgonetka || !(window as any).Furgonetka.Map) {
      alert('Furgonetka map is loading, please try again in a moment...');
      return;
    }

    const apiKey = process.env.NEXT_PUBLIC_FURGONETKA_MAP_API_KEY || '';

    // Determine target couriers for the widget based on selected shipping method
    let mapCouriers = ['inpost'];
    if (selectedShipping?.id === 'dpd_pickup') {
      mapCouriers = ['dpd'];
    } else if (selectedShipping?.id === 'dhl_pop') {
      mapCouriers = ['dhl'];
    } else if (selectedShipping?.id === 'orlen_paczka') {
      mapCouriers = ['orlen'];
    }

    // Set country for international pickup point search
    const targetCountry = (formData.country || 'PL').toLowerCase();

    const mapConfig: any = {
      apiKey: apiKey,
      language: 'en',
      lang: 'en',
      locale: 'en',
      userLanguage: 'en',
      i18n: { lang: 'en', language: 'en' },
      courierServices: mapCouriers,
      countryCode: targetCountry.toUpperCase(),
      countryCodesFilter: [targetCountry.toUpperCase()],
      callback: (params: any) => {
        if (params && params.point) {
          const p = params.point;
          const pCity = (p.city || '').trim();
          const pZip = (p.zip || p.postcode || '').trim();
          const pStreet = (p.street || '').trim();
          const pointDetails = {
            code: p.code,
            name: p.name || `${p.code} - ${pStreet}`,
            street: pStreet,
            city: pCity,
            zip: pZip,
            courier: p.courier || p.service || p.type || (selectedShipping?.id === 'dpd_pickup' ? 'dpd' : selectedShipping?.id === 'dhl_pop' ? 'dhl' : 'inpost'),
          };
          setSelectedPoint(pointDetails);
          setShowMapError(false);

          // For pickup points / lockers, update city and zip from point so fake/invalid form inputs don't break courier validation
          setFormData(prev => ({
            ...prev,
            city: pCity || prev.city,
            zip: pZip || prev.zip,
            address: (prev.address && prev.address.trim().length >= 3 && !/^\d+$/.test(prev.address.trim()))
              ? prev.address
              : (pStreet || prev.address)
          }));
        }
      }
    };

    if (selectedPoint?.code) {
      mapConfig.point = selectedPoint.code;
      mapConfig.selectedPoint = selectedPoint.code;
      mapConfig.pointCode = selectedPoint.code;
    }

    const map = new (window as any).Furgonetka.Map(mapConfig);
    map.show();
  };

  const getPickupLabels = () => {
    const courierName = selectedPoint?.courier ? selectedPoint.courier.toUpperCase() : (selectedShipping?.carrier || 'Pickup Point');
    if (selectedShipping?.id === 'dpd_pickup') {
      return {
        title: 'Selected DPD Pickup Point',
        placeholder: 'No pickup point selected. Use the map to select the nearest DPD point.',
        error: 'Please select a DPD pickup point on the map before proceeding.',
        button: selectedPoint ? 'Change DPD Point' : 'Select on map'
      };
    }
    if (selectedShipping?.id === 'dhl_pop') {
      return {
        title: 'Selected DHL POP Pickup Point',
        placeholder: 'No pickup point selected. Use the map to select the nearest DHL point.',
        error: 'Please select a DHL pickup point on the map before proceeding.',
        button: selectedPoint ? 'Change DHL Point' : 'Select on map'
      };
    }
    if (selectedShipping?.id === 'orlen_paczka') {
      return {
        title: 'Selected Orlen Paczka Point',
        placeholder: 'No pickup point selected. Use the map to select the nearest Orlen point.',
        error: 'Please select an Orlen Paczka point on the map before proceeding.',
        button: selectedPoint ? 'Change Orlen Point' : 'Select on map'
      };
    }
    return {
      title: `Selected ${courierName} Pickup Point`,
      placeholder: 'No pickup point selected. Use the map to select the nearest pickup point.',
      error: 'Please select a pickup point on the map before proceeding.',
      button: selectedPoint ? 'Change Pickup Point' : 'Select on map'
    };
  };

  const pickupLabels = getPickupLabels();

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    zip: '',
    country: 'PL'
  });

  // Determine if cart has any shippable (physical) items
  // Use item.category from CartItem directly — no async DB fetch needed, avoids race condition
  const hasShippable = useMemo(() => {
    if (isTopup) return false;
    return items.some(item => item.category !== 'digital');
  }, [items, isTopup]);

  // Compute available shipping options — first try live Furgonetka prices, fall back to static
  // Only runs after seller profile data is loaded so disabled_couriers restrictions are applied correctly
  const fetchShippingOptions = React.useCallback(async () => {
    if (!hasShippable) return;
    if (!sellerDataLoaded) return; // Wait for seller profile data (incl. disabled_couriers) to load
    const plnRate = rates?.['PLN'] || 4.25;

    let totalWeightGrams = 0;
    let maxDimsMm: [number, number, number] | null = null;
    const shippableItems = items.filter(item => item.category !== 'digital');

    // Combine all disabled couriers across all sellers involved in this order
    const disabledCouriersSet = new Set<string>();
    for (const item of shippableItems) {
      totalWeightGrams += (offerWeights[item.id] ?? 500) * item.quantity;
      const dimStr = offerDimensions[item.id];
      const dims = parseDimensionString(dimStr);
      if (dims) {
        if (!maxDimsMm) {
          maxDimsMm = dims;
        } else {
          maxDimsMm = [
            Math.max(maxDimsMm[0], dims[0]),
            Math.max(maxDimsMm[1], dims[1]),
            maxDimsMm[2] + dims[2],
          ];
        }
      }
      const itemSellerDisabled = sellerDisabledCouriers[item.seller_id] || [];
      itemSellerDisabled.forEach(c => disabledCouriersSet.add(c));
    }
    totalWeightGrams = Math.min(totalWeightGrams, 31000);
    const combinedDisabledCouriers = Array.from(disabledCouriersSet);

    const firstSellerId = shippableItems[0]?.seller_id;
    const fromCode = normalizeCountryCode((sellerCountries as any)[firstSellerId] || 'PL');
    const toCode = normalizeCountryCode(formData.country || 'PL');
    const sellerAddr = sellerAddresses[firstSellerId] || { city: '', zip: '' };

    // Stop immediately if buyer country or sender->buyer route isn't supported for physical shipping
    if (!isPhysicalShippingSupported(toCode) || !isFurgonetkaRouteSupported(fromCode, toCode)) {
      setStableShippingOptions([]);
      setSelectedShipping(null);
      setShippingLoading(false);
      return;
    }

    const parcel = calculateParcel(maxDimsMm, totalWeightGrams);

    setShippingLoading(true);
    try {
      const res = await fetch('/api/furgonetka/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          widthCm: parcel.widthCm,
          heightCm: parcel.heightCm,
          lengthCm: parcel.lengthCm,
          weightGrams: parcel.weightGrams,
          fromCountry: fromCode,
          fromZip: sellerAddr.zip || '',
          fromCity: sellerAddr.city || '',
          toCountry: toCode,
          toZip: formData.zip || selectedPoint?.zip || (selectedPoint as any)?.postcode || '',
          toCity: formData.city || selectedPoint?.city || '',
          selectedPointCode: selectedPoint?.code || '',
          plnToEurRate: plnRate,
          disabledCouriers: combinedDisabledCouriers,
        }),
      });
      const data = await res.json();
      if (data.routeUnsupported) {
        setStableShippingOptions([]);
        setSelectedShipping(null);
        return;
      }
      if (data.success && data.options && data.options.length > 0) {
        // Live prices from Furgonetka (already include safety margin + upward EUR rounding)
        const rawLiveOptions: ShippingOption[] = data.options.map((o: any) => ({
          ...o,
          priceEur: o.priceEur || Math.ceil((o.pricePln / plnRate) * 100) / 100,
        }));
        const liveOptions = filterOptionsByDisabledCouriers(rawLiveOptions, combinedDisabledCouriers);
        setStableShippingOptions(liveOptions);
        setSelectedShipping(prev => {
          if (!prev) return liveOptions[0];
          const still = liveOptions.find((o: ShippingOption) => o.id === prev.id);
          return still || liveOptions[0];
        });
        return;
      }
    } catch (_) {
      // fall through to static fallback
    } finally {
      setShippingLoading(false);
    }

    // Static fallback if Furgonetka API unavailable
    const rawStaticOptions = getShippingOptions(fromCode, toCode, parcel, plnRate);
    const staticOptions = filterOptionsByDisabledCouriers(rawStaticOptions, combinedDisabledCouriers);
    if (staticOptions.length > 0) {
      setStableShippingOptions(staticOptions);
      setSelectedShipping(prev => {
        if (!prev) return staticOptions[0];
        const still = staticOptions.find(o => o.id === prev.id);
        return still || staticOptions[0];
      });
    } else {
      setStableShippingOptions([]);
      setSelectedShipping(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasShippable, items, offerWeights, offerDimensions, sellerCountries, sellerAddresses, sellerDisabledCouriers, formData.country, formData.zip, formData.city, selectedPoint, rates, sellerDataLoaded]);

  useEffect(() => {
    fetchShippingOptions();
  }, [fetchShippingOptions]);

  const firstShippableSellerId = useMemo(
    () => items.find(i => i.category !== 'digital')?.seller_id || '',
    [items]
  );
  const sellerOriginCountry = normalizeCountryCode(sellerCountries[firstShippableSellerId] || 'PL');
  const buyerTargetCountry = normalizeCountryCode(formData.country || 'PL');
  const isBuyerCountryUnsupported = hasShippable && !isPhysicalShippingSupported(buyerTargetCountry);
  const isShippingRouteUnsupported =
    hasShippable &&
    sellerDataLoaded &&
    isPhysicalShippingSupported(buyerTargetCountry) &&
    !isFurgonetkaRouteSupported(sellerOriginCountry, buyerTargetCountry);

  const shippingPln = selectedShipping?.pricePln ?? 0;

  const shippingEur = useMemo(() => {
    if (isTopup || !hasShippable) return 0;
    if (!selectedShipping) return null;
    return selectedShipping.priceEur;
  }, [isTopup, hasShippable, selectedShipping]);

  // --- Centralized Zero-Loss Fee Calculations (identical to server /api/stripe/checkout & /api/balance/checkout) ---
  const feeBreakdown = useMemo(() => calculateOrderFees({
    itemsSubtotalEur: cartTotalEur,
    shippingEur: shippingEur ?? 0,
    currency,
    paymentMethod,
    isTopup,
  }), [cartTotalEur, shippingEur, currency, paymentMethod, isTopup]);

  const printsiTaxEur = feeBreakdown.printisTaxEur;
  const buyerProtectionEur = feeBreakdown.buyerProtectionEur;
  const isForeignCurrency = feeBreakdown.isForeignCurrency;
  const currencyConversionEur = feeBreakdown.currencyConversionEur;
  const totalFeesEur = feeBreakdown.totalFeesEur;
  const grandTotalEur = feeBreakdown.grandTotalEur;

  useEffect(() => {
    const fetchUserData = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login'); return; }
      setUser(user);

      let savedLocal: any = null;
      try {
        const rawSaved = localStorage.getItem('printsi_delivery_defaults');
        if (rawSaved) savedLocal = JSON.parse(rawSaved);
      } catch (e) { }

      const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single();
      if (profile || savedLocal) {
        const rawCountry = profile?.country || savedLocal?.country || 'PL';
        const countryCode = normalizeCountryCode(rawCountry);
        const cleanAddr = sanitizeSavedAddress(profile?.address || savedLocal?.address);
        setFormData({
          fullName: profile?.full_name || savedLocal?.fullName || '',
          email: user.email || '',
          phone: profile?.phone || profile?.phone_number || savedLocal?.phone || '',
          address: cleanAddr,
          city: profile?.city || savedLocal?.city || '',
          zip: profile?.zip_code || savedLocal?.zip || '',
          country: countryCode,
        });

        if (savedLocal?.selectedPoint) {
          setSelectedPoint(savedLocal.selectedPoint);
        }
      }

      // Fetch offer details (weight, category, dimensions) for cart items
      if (items.length > 0) {
        const offerIds = items.map(i => i.id);
        const { data: offerData } = await supabase
          .from('offers')
          .select('id, weight, category, dimensions, user_id')
          .in('id', offerIds);

        if (offerData) {
          const weights: Record<string, number> = {};
          const dimensions: Record<string, string> = {};
          const sellerIds: string[] = [];

          offerData.forEach(o => {
            weights[o.id] = parseWeightToGrams(o.weight);
            if (o.dimensions) dimensions[o.id] = o.dimensions;
            if (o.user_id) sellerIds.push(o.user_id);
          });

          setOfferWeights(weights);
          setOfferDimensions(dimensions);

          // Fetch seller countries & disabled couriers (with fallback for schema safety)
          if (sellerIds.length > 0) {
            const uniqueSellerIds = [...new Set(sellerIds)];
            let sellerProfiles: any[] | null = null;
            
            const { data: profilesData, error: profileErr } = await supabase
              .from('profiles')
              .select('id, country, city, zip_code, disabled_couriers')
              .in('id', uniqueSellerIds);

            if (profileErr) {
              const { data: fallbackProfiles } = await supabase
                .from('profiles')
                .select('id, country, city, zip_code')
                .in('id', uniqueSellerIds);
              sellerProfiles = fallbackProfiles;
            } else {
              sellerProfiles = profilesData;
            }

            const countries: Record<string, string> = {};
            const addresses: Record<string, { city: string; zip: string }> = {};
            const disabledMap: Record<string, string[]> = {};
            
            sellerProfiles?.forEach(p => {
              const code = normalizeCountryCode(p.country || 'PL');
              countries[p.id] = code;
              addresses[p.id] = { city: p.city || '', zip: p.zip_code || '' };
              disabledMap[p.id] = p.disabled_couriers || [];
            });
            setSellerCountries(countries);
            setSellerAddresses(addresses);
            setSellerDisabledCouriers(disabledMap);
            setSellerDataLoaded(true); // Seller data is ready — safe to fetch shipping options now
          } else {
            // No seller IDs to fetch — still mark as loaded so shipping options can proceed
            setSellerDataLoaded(true);
          }
        } else {
          // Offer data fetch returned nothing — still mark seller data as loaded
          setSellerDataLoaded(true);
        }
      } else {
        // No items in cart — still mark seller data as loaded
        setSellerDataLoaded(true);
      }

      const { data: sales } = await supabase.from('order_items').select('price_at_purchase, quantity, status').eq('seller_id', user.id);
      const totalEarned = sales?.reduce((acc, s) => s.status === 'completed' ? acc + (s.price_at_purchase * (s.quantity || 1)) : acc, 0) || 0;
      const { data: orders } = await supabase.from('orders').select('total_amount').eq('buyer_id', user.id).like('stripe_payment_intent_id', 'balance_%');
      const totalSpent = orders?.reduce((acc, o) => acc + Number(o.total_amount), 0) || 0;
      const { data: payouts } = await supabase.from('payouts').select('amount').eq('user_id', user.id).in('status', ['pending', 'completed']);
      const totalPayouts = payouts?.reduce((acc, p) => acc + Number(p.amount), 0) || 0;
      setBalance(Math.max(0, totalEarned - totalSpent - totalPayouts));

      setFetchingProfile(false);
    };
    fetchUserData();
  }, [router, items.length]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData({ ...formData, [name]: value });
    if (name === 'country' && !isPhysicalShippingSupported(value)) {
      notifyCountryInterest({
        countryCode: value,
        userEmail: user?.email || formData.email,
        userName: formData.fullName,
        userId: user?.id,
        context: 'checkout_country_select',
      }).catch(() => {});
      setInterestSentForCountry(value);
    }
  };

  const isSubmittingRef = React.useRef(false);

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || loading) return; // Prevent double-clicking checkout
    if (!user) return;
    if (!isTopup && items.length === 0) return;
    if (!isTopup && items.some(i => i.seller_id === user.id)) {
      alert('You cannot purchase your own listing.');
      return;
    }
    if (isBuyerCountryUnsupported) {
      alert(`Physical shipping isn't available in ${getCountryInfo(buyerTargetCountry).name} yet. Currently active in Poland, Germany, Czech Republic, and Italy.`);
      return;
    }
    if (isShippingRouteUnsupported) {
      alert(`Courier shipping directly between ${getCountryInfo(sellerOriginCountry).name} and ${getCountryInfo(buyerTargetCountry).name} is not yet supported.`);
      return;
    }
    if (hasShippable && !selectedShipping) { alert('Please select a shipping method.'); return; }
    if (isPickupOption && !selectedPoint) {
      setShowMapError(true);
      return;
    }

    if (hasShippable) {
      // 1. First & Last Name Validation
      const cleanName = (formData.fullName || '').trim();
      const nameParts = cleanName.split(/\s+/).filter(p => p.length >= 2);
      if (nameParts.length < 2) {
        alert('Please enter your valid full First and Last Name (at least two words, e.g. "Jan Kowalski"). Pseudonyms or single names are not accepted for courier delivery.');
        return;
      }

      // 2. Phone Number Validation & E.164 Formatting
      const rawPhone = (formData.phone || '').trim().replace(/[^\d+]/g, '');
      const phoneDigitsOnly = rawPhone.replace(/\D/g, '');
      const country = normalizeCountryCode(formData.country || 'PL');

      if (phoneDigitsOnly.length < 7) {
        alert('Please enter a valid phone number with international country code (e.g. +48 500 600 700, +49 151 23456789, +420 724 567 411, or +39 320 123 4567).');
        return;
      }

      // 3. Postal Code Validation (strictly required ONLY for home address delivery, bypassed for pickup points!)
      if (!isPickupOption) {
        const zipDigitsOnly = (formData.zip || '').replace(/\D/g, '');
        if (['PL', 'DE', 'IT', 'CZ'].includes(country)) {
          if (zipDigitsOnly.length !== 5) {
            alert(`Postal code for ${getCountryInfo(country).name} must contain exactly 5 digits (e.g. ${getCountryInfo(country).sampleZip}).`);
            return;
          }
        }
      }
    }

    isSubmittingRef.current = true;
    setLoading(true);
    const currentRate = rates?.[currency] || 1;

    // Auto-save phone number & delivery details to user profile & localStorage
    try {
      const cleanHomeAddr = sanitizeSavedAddress(formData.address);
      if (user) {
        const profileUpdates: any = {
          phone: formData.phone,
          phone_number: formData.phone,
          country: formData.country,
        };
        if (!isPickupOption && cleanHomeAddr) {
          profileUpdates.address = cleanHomeAddr;
          profileUpdates.city = formData.city;
          profileUpdates.zip_code = formData.zip;
        }
        await supabase.from('profiles').update(profileUpdates).eq('id', user.id);
      }
      localStorage.setItem('printsi_delivery_defaults', JSON.stringify({
        fullName: formData.fullName,
        phone: formData.phone,
        address: cleanHomeAddr,
        city: formData.city,
        zip: formData.zip,
        country: formData.country,
        selectedPoint: selectedPoint || null,
        selectedShippingId: selectedShipping?.id || null
      }));
    } catch (err) {
      console.warn("Failed to auto-save delivery defaults:", err);
    }

    try {
      if (paymentMethod === 'balance') {
        const shippingDetails = hasShippable ? {
          fullName: formData.fullName,
          email: formData.email,
          phone: formData.phone,
          address: formData.address,
          city: formData.city,
          zip: formData.zip,
          country: formData.country,
          carrier: selectedShipping?.carrier || '',
          shippingLabel: selectedShipping ? `${selectedShipping.carrier} ${selectedShipping.service}` : '',
        } : undefined;

        // Sanitize pickup point zip code (e.g. 74-210 -> 74210 for France)
        const pointZipRaw = (selectedPoint?.zip || (selectedPoint as any)?.postcode || '').trim();
        const sanitizedPointZip = (formData.country === 'FR' || formData.country === 'DE' || formData.country === 'IT' || formData.country === 'ES')
          ? pointZipRaw.replace(/\D/g, '')
          : pointZipRaw;

        const cleanPoint = selectedPoint ? {
          ...selectedPoint,
          zip: sanitizedPointZip,
          postcode: sanitizedPointZip
        } : undefined;

        const { data: { session: currentSession } } = await supabase.auth.getSession();
        const response = await fetch('/api/balance/checkout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(currentSession?.access_token ? { 'Authorization': `Bearer ${currentSession.access_token}` } : {})
          },
          body: JSON.stringify({
            items,
            shipping: shippingDetails,
            shippingCostEur: shippingEur || 0,
            selectedPoint: cleanPoint
          }),
        });
        const data = await response.json();

        const userFriendlyError = (rawErr: string): string => {
          if (!rawErr) return 'Checkout error. Please try again.';
          if (rawErr.includes('/receiver/phone') || rawErr.includes('invalidFromToLimit') || rawErr.includes('liczba znaków')) {
            return 'Invalid recipient phone number. Please enter a valid 9-digit mobile phone number.';
          }
          if (rawErr.includes('postcode') || rawErr.includes('postal code') || rawErr.includes('City name')) {
            return 'City name and postal code do not match. Please verify location details.';
          }
          if (rawErr.includes('saldo') || rawErr.includes('Cena przesyłek jest większa')) {
            return 'Carrier account balance notice. Package draft created.';
          }
          return rawErr.replace(/\[DEBUG\].*?Details:\s*\{.*/gi, '').trim() || rawErr;
        };

        if (data.success) {
          // Remove only purchased seller's items from cart
          const sellerToClear = items[0]?.seller_id || selectedSellerId;
          if (sellerToClear) {
            cart.removeSellerItems(sellerToClear);
          } else {
            cart.clearCart();
          }

          // Sukces płatności balansem - przekierowanie do wiadomości lub zamówień
          window.location.href = data.chatId ? `/profile/messages?chat=${data.chatId}` : `/profile/messages`;
        } else {
          alert('Error: ' + userFriendlyError(data.error));
          setLoading(false);
          isSubmittingRef.current = false;
        }
      } else {
        const sellerToClear = items[0]?.seller_id || selectedSellerId;
        if (sellerToClear) {
          try { sessionStorage.setItem('printis_purchased_seller_id', sellerToClear); } catch {}
        }

        const pointZipRaw = (selectedPoint?.zip || (selectedPoint as any)?.postcode || '').trim();
        const sanitizedPointZip = (formData.country === 'FR' || formData.country === 'DE' || formData.country === 'IT' || formData.country === 'ES')
          ? pointZipRaw.replace(/\D/g, '')
          : pointZipRaw;

        const cleanPoint = selectedPoint ? {
          ...selectedPoint,
          zip: sanitizedPointZip,
          postcode: sanitizedPointZip
        } : undefined;

        const body = isTopup
          ? { userId: user.id, isTopup: true, topupAmount: numericTopup, email: formData.email, selectedCurrency: currency, exchangeRate: currentRate }
          : {
              userId: user.id, items, email: formData.email,
              selectedCurrency: currency, exchangeRate: currentRate,
              shippingCostEur: shippingEur || 0,
              grandTotalEur: grandTotalEur,
              shippingCarrier: selectedShipping?.carrier || '',
              shippingLabel: selectedShipping ? `${selectedShipping.carrier} ${selectedShipping.service}` : 'Shipping',
              phone: formData.phone,
              shipping: hasShippable ? {
                name: formData.fullName,
                phone: formData.phone,
                address: { line1: formData.address, city: formData.city, postal_code: formData.zip, country: formData.country }
              } : undefined,
              selectedPoint: cleanPoint
            };

        const response = await fetch('/api/stripe/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await response.json();
        if (data.url) window.location.href = data.url;
        else { alert('Error: ' + data.error); setLoading(false); isSubmittingRef.current = false; }
      }
    } catch (err) {
      alert('Request error');
      setLoading(false);
      isSubmittingRef.current = false;
    }
  };

  if (!isTopup && items.length === 0 && !loading && !fetchingProfile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50">
        <h2 className="text-xl font-bold mb-4">Your cart is empty</h2>
        <Link href="/gallery" className="text-blue-600 hover:underline">Go shopping</Link>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 font-sans text-gray-900 py-12 px-4">
      <div className="max-w-6xl mx-auto">
        <Link href={isTopup ? "/profile/billing" : "/cart"} className="inline-flex items-center gap-2 text-gray-500 hover:text-gray-900 mb-8 font-bold uppercase text-xs tracking-widest">
          <ArrowLeft size={16} /> {isTopup ? 'Back to Billing' : 'Back to Cart'}
        </Link>

        <div className="flex flex-col lg:flex-row gap-12">

          <div className="flex-1 space-y-8">
            {isTopup ? (
              <>
                {/* TOPUP SELECTION */}
                <div className="bg-[#0f1115] p-6 sm:p-10 rounded-[40px] shadow-2xl border border-white/5 relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-96 h-96 bg-blue-600/20 rounded-full -mr-48 -mt-48 blur-[100px] opacity-50" />
                  <div className="absolute bottom-0 left-0 w-64 h-64 bg-purple-600/10 rounded-full -ml-32 -mb-32 blur-[80px] opacity-30" />

                  <h2 className="text-4xl font-black mb-2 relative z-10 text-white tracking-tight text-center">Add Funds</h2>
                  <p className="text-gray-400 font-bold mb-12 relative z-10 text-center text-sm">Empower your wallet for frictionless 3D shopping.</p>

                  {/* MARKETING FEATURES */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-12 relative z-10">
                    <div className="bg-white/5 border border-white/10 p-6 rounded-[28px] flex flex-col items-center text-center group hover:bg-white hover:shadow-2xl hover:scale-105 transition-all duration-500 cursor-default">
                      <div className="w-14 h-14 bg-blue-500/10 text-blue-400 rounded-2xl flex items-center justify-center mb-5 group-hover:bg-blue-50 group-hover:text-blue-600 transition-colors">
                        <Zap size={28} />
                      </div>
                      <p className="font-black text-xs uppercase tracking-widest text-white group-hover:text-gray-900 mb-2 transition-colors">Pay Faster</p>
                      <p className="text-[10px] text-gray-400 group-hover:text-gray-500 font-bold leading-tight transition-colors">Skip card entry. Shop with a single click.</p>
                    </div>
                    <div className="bg-white/5 border border-white/10 p-6 rounded-[28px] flex flex-col items-center text-center group hover:bg-white hover:shadow-2xl hover:scale-105 transition-all duration-500 cursor-default">
                      <div className="w-14 h-14 bg-emerald-500/10 text-emerald-400 rounded-2xl flex items-center justify-center mb-5 group-hover:bg-emerald-50 group-hover:text-emerald-600 transition-colors">
                        <ShieldCheck size={28} />
                      </div>
                      <p className="font-black text-xs uppercase tracking-widest text-white group-hover:text-gray-900 mb-2 transition-colors">Secure</p>
                      <p className="text-[10px] text-gray-400 group-hover:text-gray-500 font-bold leading-tight transition-colors">Bank-grade encryption powered by Stripe.</p>
                    </div>
                    <div className="bg-white/5 border border-white/10 p-6 rounded-[28px] flex flex-col items-center text-center group hover:bg-white hover:shadow-2xl hover:scale-105 transition-all duration-500 cursor-default">
                      <div className="w-14 h-14 bg-orange-500/10 text-orange-400 rounded-2xl flex items-center justify-center mb-5 group-hover:bg-orange-50 group-hover:text-orange-600 transition-colors">
                        <TrendingUp size={28} />
                      </div>
                      <p className="font-black text-xs uppercase tracking-widest text-white group-hover:text-gray-900 mb-2 transition-colors">Instant</p>
                      <p className="text-[10px] text-gray-400 group-hover:text-gray-500 font-bold leading-tight transition-colors">Funds available in your wallet instantly.</p>
                    </div>
                  </div>

                  <div className="relative group max-w-xl mx-auto z-10">
                    <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 via-purple-600 to-blue-600 rounded-[32px] blur opacity-25 group-hover:opacity-60 transition duration-1000 animate-pulse"></div>
                    <div className="relative bg-[#1a1c22] border border-white/10 rounded-[28px] focus-within:border-blue-500 p-2 flex items-center transition-all">
                      <div className="pl-6 pr-4"><Wallet className="text-gray-500" size={36} /></div>
                      <div className="flex-1">
                        <label className="text-[10px] font-black uppercase text-gray-500 tracking-[0.2em] mb-1 block">Top-up amount</label>
                        <input
                          type="text"
                          value={topupAmount}
                          onChange={(e) => {
                            const val = e.target.value;
                            // Allow only up to 2 decimal places
                            if (val === '' || /^[0-9]*\.?[0-9]{0,2}$/.test(val)) {
                              setTopupAmount(val);
                            }
                          }}
                          className="w-full bg-transparent text-4xl font-black text-white focus:outline-none placeholder-gray-700"
                          placeholder="0.00"
                        />
                      </div>
                      <div className="pr-8 text-white text-3xl font-black flex items-center gap-2">
                        {currency}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-gray-900 text-white p-8 rounded-[32px] flex items-center justify-between gap-8 shadow-2xl relative overflow-hidden group">
                  <div className="absolute top-0 right-0 w-64 h-64 bg-blue-600 rounded-full -mr-32 -mt-32 blur-[80px] opacity-20 group-hover:opacity-30 transition-opacity" />
                  <div className="relative z-10 flex-1">
                    <h4 className="text-lg font-black uppercase tracking-tight mb-2">Skip checkout in the future</h4>
                    <p className="text-gray-400 text-xs font-semibold leading-relaxed">
                      Use your internal balance to buy 3D files and 3D items without pulling out your card every time. It's the fastest way to get your items.
                    </p>
                  </div>
                  <div className="relative z-10 hidden md:block">
                    <div className="w-16 h-16 bg-white/10 rounded-2xl flex items-center justify-center text-blue-400 hover:scale-110 transition-transform">
                      <Plus size={32} />
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
              <div className="bg-white p-5 sm:p-8 rounded-3xl shadow-sm border border-gray-100">
                <h2 className="text-xl font-black uppercase mb-6 flex items-center gap-2">
                  {!hasShippable ? <ShieldCheck className="text-green-600" /> : <MapPin className="text-blue-600" />}
                  {!hasShippable ? 'Order Details' : 'Shipping Details'}
                </h2>
                <form id="checkout-form" onSubmit={handlePayment} className="space-y-4">
                  <input
                    name="fullName"
                    value={formData.fullName}
                    onChange={handleInputChange}
                    placeholder="Full Name"
                    required
                    title="Please fill out this field"
                    onInvalid={(e) => (e.target as HTMLInputElement).setCustomValidity('Please fill out this field.')}
                    onInput={(e) => (e.target as HTMLInputElement).setCustomValidity('')}
                    className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl focus:border-blue-500 outline-none font-bold text-gray-900"
                  />
                  <input
                    name="email"
                    value={formData.email}
                    onChange={handleInputChange}
                    placeholder="Email"
                    type="email"
                    required
                    title="Please fill out this field"
                    onInvalid={(e) => {
                      const target = e.target as HTMLInputElement;
                      if (target.validity.valueMissing) {
                        target.setCustomValidity('Please fill out this field.');
                      } else if (target.validity.typeMismatch) {
                        target.setCustomValidity('Please enter a valid email address.');
                      }
                    }}
                    onInput={(e) => (e.target as HTMLInputElement).setCustomValidity('')}
                    className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl focus:border-blue-500 outline-none font-bold text-gray-900"
                  />
                  {hasShippable && (
                    <>
                      <input
                        name="phone"
                        value={formData.phone}
                        onChange={handleInputChange}
                        placeholder="Phone"
                        required
                        title="Please fill out this field"
                        onInvalid={(e) => (e.target as HTMLInputElement).setCustomValidity('Please fill out this field.')}
                        onInput={(e) => (e.target as HTMLInputElement).setCustomValidity('')}
                        className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl focus:border-blue-500 outline-none font-bold text-gray-900"
                      />
                      <select name="country" value={formData.country} onChange={handleInputChange} className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900">
                        <optgroup label="✅ Active Physical Shipping Countries">
                          {SUPPORTED_PHYSICAL_COUNTRIES.map(c => (
                            <option key={c.code} value={c.code}>{c.flag} {c.name}</option>
                          ))}
                        </optgroup>
                        <optgroup label="🌐 Digital 3D Files Only (Physical Coming Soon)">
                          {DIGITAL_ONLY_COUNTRIES.map(c => (
                            <option key={c.code} value={c.code}>{c.flag} {c.name} (Digital Only)</option>
                          ))}
                        </optgroup>
                      </select>

                      {!isPickupOption ? (
                        <>
                          <input
                            name="address"
                            value={formData.address}
                            onChange={handleInputChange}
                            placeholder="Street Address"
                            required
                            title="Please fill out this field"
                            onInvalid={(e) => (e.target as HTMLInputElement).setCustomValidity('Please fill out this field.')}
                            onInput={(e) => (e.target as HTMLInputElement).setCustomValidity('')}
                            className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl focus:border-blue-500 outline-none font-bold text-gray-900"
                          />
                          <div className="grid grid-cols-2 gap-4">
                            <input
                              name="city"
                              value={formData.city}
                              onChange={handleInputChange}
                              placeholder="City"
                              required
                              title="Please fill out this field"
                              onInvalid={(e) => (e.target as HTMLInputElement).setCustomValidity('Please fill out this field.')}
                              onInput={(e) => (e.target as HTMLInputElement).setCustomValidity('')}
                              className="p-4 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900"
                            />
                            <input
                              name="zip"
                              value={formData.zip}
                              onChange={handleInputChange}
                              placeholder="ZIP / Postal Code"
                              required
                              title="Please fill out this field"
                              onInvalid={(e) => (e.target as HTMLInputElement).setCustomValidity('Please fill out this field.')}
                              onInput={(e) => (e.target as HTMLInputElement).setCustomValidity('')}
                              className="p-4 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900"
                            />
                          </div>
                        </>
                      ) : (
                        <div className="p-4 bg-indigo-50/70 border border-indigo-100 rounded-2xl flex items-center gap-3 text-indigo-900 text-xs font-bold shadow-2xs">
                          <MapPin size={16} className="text-indigo-600 shrink-0" />
                          <span>Pickup point selected — home street address not required.</span>
                        </div>
                      )}
                    </>
                  )}
                </form>
              </div>

              {/* SHIPPING METHOD SELECTION */}
              {hasShippable && (
                <div className="bg-gradient-to-br from-[#0d1117] to-[#161b27] border border-indigo-500/15 rounded-[28px] p-5 sm:p-8 shadow-2xl shadow-black/45">
                  <h2 style={{ color: '#fff', fontWeight: 900, fontSize: '14px', letterSpacing: '0.14em', textTransform: 'uppercase', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ width: 32, height: 32, borderRadius: '10px', background: 'linear-gradient(135deg, #6366f1, #4f46e5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Truck size={16} style={{ color: '#fff' }} />
                    </span>
                    Delivery Method
                  </h2>
                  {isBuyerCountryUnsupported ? (
                    <div className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 space-y-2">
                      <p className="text-xs font-black uppercase tracking-wider text-amber-300">
                        🌐 Physical Shipping Not Yet Available in {getCountryInfo(buyerTargetCountry).flag} {getCountryInfo(buyerTargetCountry).name}
                      </p>
                      <p className="text-xs font-medium leading-relaxed text-amber-100/90">
                        Physical 3D items and 3D printing shipping are currently available in <strong>Poland, Germany, Czech Republic, and Italy</strong>. You can still buy and publish <strong>Digital 3D Files</strong> worldwide!
                        {interestSentForCountry === buyerTargetCountry && (
                          <span className="block mt-1.5 text-emerald-300 font-bold">✓ We&apos;ve notified our team about your interest in {getCountryInfo(buyerTargetCountry).name}!</span>
                        )}
                      </p>
                    </div>
                  ) : isShippingRouteUnsupported ? (
                    <div className="p-5 rounded-2xl bg-slate-800/80 border border-slate-600/50 text-slate-200 space-y-2">
                      <p className="text-xs font-black uppercase tracking-wider text-amber-300">
                        🚚 Shipping Route Not Yet Available ({getCountryInfo(sellerOriginCountry).flag} {sellerOriginCountry} → {getCountryInfo(buyerTargetCountry).flag} {buyerTargetCountry})
                      </p>
                      <p className="text-xs font-medium leading-relaxed text-slate-300">
                        Direct courier delivery from <strong>{getCountryInfo(sellerOriginCountry).name}</strong> to <strong>{getCountryInfo(buyerTargetCountry).name}</strong> is not yet supported by our integrated shipping partner (physical routes currently require Poland as origin or destination).
                      </p>
                    </div>
                  ) : (shippingLoading || stableShippingOptions.length === 0) ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, color: '#6b7280' }}>
                      <Loader2 className="animate-spin" size={18} />
                      <p style={{ fontSize: '13px', fontWeight: 700 }}>Calculating live shipping prices ({sellerOriginCountry} → {buyerTargetCountry})…</p>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {(() => {
                        const PICKUP_IDS = ['inpost_paczkomat', 'dpd_pickup', 'dhl_pop', 'orlen_paczka'];
                        const doorOptions   = stableShippingOptions.filter(o => !PICKUP_IDS.includes(o.id));
                        const pickupOptions = stableShippingOptions.filter(o =>  PICKUP_IDS.includes(o.id));

                        const renderCard = (option: ShippingOption) => {
                          const isSelected = selectedShipping?.id === option.id;
                          const accentColor =
                            option.carrier === 'InPost' ? '#22c55e' :
                            option.carrier === 'DPD'    ? '#ef4444' :
                            (option.carrier === 'DHL' || option.carrier === 'Furgonetka.pl') ? '#eab308' :
                            option.carrier === 'Orlen'  ? '#f97316' : '#6366f1';
                          const accentBg =
                            option.carrier === 'InPost' ? 'rgba(34,197,94,0.08)' :
                            option.carrier === 'DPD'    ? 'rgba(239,68,68,0.08)' :
                            (option.carrier === 'DHL' || option.carrier === 'Furgonetka.pl') ? 'rgba(234,179,8,0.08)' :
                            option.carrier === 'Orlen'  ? 'rgba(249,115,22,0.08)' : 'rgba(99,102,241,0.08)';
                          return (
                            <label
                              key={option.id}
                              style={{
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                padding: '16px 18px',
                                borderRadius: '14px',
                                border: isSelected ? `2px solid ${accentColor}` : '2px solid rgba(255,255,255,0.05)',
                                background: isSelected ? accentBg : 'rgba(255,255,255,0.02)',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease',
                                boxShadow: isSelected ? `0 0 20px ${accentColor}22` : 'none',
                                overflow: 'hidden',
                                position: 'relative',
                              }}
                            >
                              <span style={{
                                position: 'absolute', left: 0, top: 0, bottom: 0, width: '4px',
                                background: accentColor,
                                opacity: isSelected ? 1 : 0.22,
                                borderRadius: '14px 0 0 14px',
                                transition: 'opacity 0.2s'
                              }} />
                              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginLeft: 8 }}>
                                <input
                                  type="radio"
                                  name="shipping_method"
                                  checked={isSelected}
                                  onChange={() => setSelectedShipping(option)}
                                  style={{ width: 16, height: 16, cursor: 'pointer', accentColor } as React.CSSProperties}
                                />
                                <div>
                                  <p style={{ color: '#fff', fontWeight: 900, fontSize: '13px', margin: 0 }}>
                                    <span style={{ marginRight: 6 }}>{option.icon}</span>
                                    {option.carrier} &mdash; {option.service}
                                  </p>
                                  <p style={{ color: '#6b7280', fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', margin: '3px 0 0' }}>
                                    {option.description} &middot; {option.deliveryDays} business days
                                  </p>
                                </div>
                              </div>
                              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                <p style={{ color: accentColor, fontWeight: 900, fontSize: '14px', margin: 0 }}>
                                  {currency === 'PLN' ? `${option.pricePln.toFixed(2)} PLN` : formatPrice(option.priceEur)}
                                </p>
                                {currency !== 'PLN' && (
                                  <p style={{ color: '#4b5563', fontSize: '10px', fontWeight: 700, margin: '2px 0 0' }}>{option.pricePln.toFixed(2)} PLN</p>
                                )}
                              </div>
                            </label>
                          );
                        };

                        return (
                          <>
                            {/* ══ DOOR-TO-DOOR SECTION ══ */}
                            {doorOptions.length > 0 && (
                              <div style={{
                                borderRadius: '18px',
                                border: '1px solid rgba(255,255,255,0.06)',
                                overflow: 'hidden',
                              }}>
                                {/* Section header */}
                                <div style={{
                                  display: 'flex', alignItems: 'center', gap: 12,
                                  padding: '14px 18px',
                                  background: 'rgba(255,255,255,0.03)',
                                  borderBottom: '1px solid rgba(255,255,255,0.05)',
                                }}>
                                  <span style={{
                                    width: 30, height: 30, borderRadius: '9px', flexShrink: 0,
                                    background: 'rgba(255,255,255,0.06)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                                  }}>
                                    <Truck size={14} style={{ color: '#9ca3af' }} />
                                  </span>
                                  <div>
                                    <p style={{ color: '#e5e7eb', fontWeight: 900, fontSize: '12px', letterSpacing: '0.06em', textTransform: 'uppercase', margin: 0 }}>
                                      Door-to-Door Delivery
                                    </p>
                                    <p style={{ color: '#6b7280', fontSize: '11px', fontWeight: 600, margin: '2px 0 0' }}>
                                      Delivered straight to your address by a courier
                                    </p>
                                  </div>
                                </div>
                                {/* Cards */}
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px' }}>
                                  {doorOptions.map(renderCard)}
                                </div>
                              </div>
                            )}

                            {/* ══ PICKUP POINTS SECTION ══ */}
                            {pickupOptions.length > 0 && (
                              <div style={{
                                borderRadius: '18px',
                                border: '1px solid rgba(99,102,241,0.2)',
                                overflow: 'hidden',
                              }}>
                                {/* Section header */}
                                <div style={{
                                  display: 'flex', alignItems: 'center', gap: 12,
                                  padding: '14px 18px',
                                  background: 'rgba(99,102,241,0.07)',
                                  borderBottom: '1px solid rgba(99,102,241,0.15)',
                                }}>
                                  <span style={{
                                    width: 30, height: 30, borderRadius: '9px', flexShrink: 0,
                                    background: 'rgba(99,102,241,0.15)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                                  }}>
                                    <MapPin size={14} style={{ color: '#818cf8' }} />
                                  </span>
                                  <div>
                                    <p style={{ color: '#a5b4fc', fontWeight: 900, fontSize: '12px', letterSpacing: '0.06em', textTransform: 'uppercase', margin: 0 }}>
                                      Pickup Points
                                    </p>
                                    <p style={{ color: '#6b7280', fontSize: '11px', fontWeight: 600, margin: '2px 0 0' }}>
                                      Pick up your parcel at a locker or service point near you
                                    </p>
                                  </div>
                                </div>
                                {/* Cards */}
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px' }}>
                                  {pickupOptions.map(renderCard)}
                                </div>
                              </div>
                            )}
                          </>
                        );
                      })()}

                      {/* PICKUP POINT PANEL */}
                      {isPickupOption && (
                        <div className="mt-4 bg-gradient-to-br from-[#0a0f1e] to-[#111827] border border-indigo-500/30 rounded-[24px] p-5 shadow-xl shadow-indigo-500/10">
                          <div className="flex flex-col gap-4">
                            <div className="flex items-center justify-between gap-3">
                              <h3 className="text-indigo-400 font-black text-xs uppercase tracking-[0.15em] flex items-center gap-2">
                                <MapPin size={16} className="text-indigo-500 shrink-0" />
                                {pickupLabels.title}
                              </h3>
                              {selectedPoint && (
                                <span className="bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 px-2.5 py-1 rounded-full text-[10px] font-black tracking-wider uppercase shrink-0">
                                  Selected
                                </span>
                              )}
                            </div>

                            {selectedPoint ? (
                              <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-2xl p-4 flex flex-col gap-1.5 transition-all">
                                <div className="flex items-center gap-2 flex-wrap mb-1">
                                  <span className="bg-indigo-600 text-white font-black text-xs px-2.5 py-0.5 rounded-md tracking-wider shadow-2xs">
                                    ✓ {selectedPoint.code}
                                  </span>
                                  {selectedPoint.name && selectedPoint.name !== selectedPoint.code && (
                                    <span className="text-white font-bold text-sm truncate">{selectedPoint.name}</span>
                                  )}
                                </div>
                                {selectedPoint.street && (
                                  <p className="text-gray-200 font-bold text-xs leading-snug break-words">
                                    {selectedPoint.street}
                                  </p>
                                )}
                                {(selectedPoint.zip || selectedPoint.city) && (
                                  <p className="text-gray-400 font-semibold text-xs leading-snug break-words">
                                    {selectedPoint.zip} {selectedPoint.city}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <div className="bg-white/5 border border-dashed border-white/10 rounded-2xl p-4 text-center">
                                <p className="text-gray-400 font-bold text-xs leading-relaxed">
                                  {pickupLabels.placeholder}
                                </p>
                              </div>
                            )}

                            {showMapError && (
                              <div className="flex items-center gap-2 text-red-400 bg-red-500/10 border border-red-500/20 p-3 rounded-xl">
                                <AlertCircle size={15} className="shrink-0" />
                                <p className="font-bold text-xs">{pickupLabels.error}</p>
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={openFurgonetkaMap}
                              className="w-full sm:w-auto self-stretch sm:self-end px-5 py-3.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <Zap size={14} />
                              {pickupLabels.button}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* SIZE ESTIMATE BADGE */}
                      {selectedShipping && (
                        <div style={{
                          marginTop: 10,
                          display: 'flex', alignItems: 'center', gap: 10,
                          background: 'rgba(34,197,94,0.06)',
                          border: '1px solid rgba(34,197,94,0.18)',
                          borderRadius: '12px',
                          padding: '10px 14px'
                        }}>
                          <CheckCircle2 size={15} style={{ color: '#22c55e', flexShrink: 0 }} />
                          <p style={{ color: '#4ade80', fontWeight: 800, fontSize: '11px', margin: 0 }}>
                            Parcel size estimated from product dimensions + 5 cm safety margin
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

            <div className="bg-white dark:bg-[#12151e] p-5 sm:p-8 rounded-3xl shadow-sm border border-gray-100 dark:border-white/10">
              <h2 className="text-xl font-black uppercase mb-6 flex items-center gap-2 text-gray-900 dark:text-white">
                <Wallet className="text-blue-600 dark:text-blue-400" /> Payment Method
              </h2>
              <div className="space-y-3">
                <PaymentRadio
                  label="Credit / Debit Card"
                  value="stripe"
                  current={paymentMethod}
                  set={setPaymentMethod}
                  badge="Stripe Secure"
                />
                <PaymentRadio
                  label="Wallet Balance"
                  value="balance"
                  current={paymentMethod}
                  set={setPaymentMethod}
                  disabled={balance === null || balance < grandTotalEur}
                  badge={balance !== null ? formatPrice(balance) : 'Loading...'}
                />
                {!isTopup && balance !== null && balance < grandTotalEur && (
                  <div className="mt-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-black uppercase tracking-wider flex items-center gap-2 animate-in fade-in slide-in-from-top-1">
                    <AlertCircle size={16} className="text-amber-500 flex-shrink-0" />
                    <span>Insufficient funds. <Link href="/checkout?type=topup" className="underline hover:text-amber-700 dark:hover:text-amber-300 transition-colors">Top-up here</Link></span>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-blue-50/50 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/50 p-6 rounded-3xl flex gap-4 items-center">
              <ShieldCheck className="text-blue-600 dark:text-blue-400 flex-shrink-0" size={28} />
              <div>
                <p className="font-black text-blue-900 dark:text-blue-200 text-sm">Secure Payment</p>
                <p className="text-xs text-blue-700 dark:text-blue-300 font-medium">Your payment is encrypted and processed by Stripe.</p>
              </div>
            </div>
            </>
            )}
          </div>

          <div className="w-full lg:w-96">
            <div className="bg-white p-6 sm:p-8 rounded-[40px] shadow-2xl border border-gray-100 sticky top-8">
              <h3 className="text-lg font-black uppercase mb-8 flex items-center gap-2">
                {isTopup ? <Wallet className="text-blue-600" /> : <Package className="text-blue-600" />}
                {isTopup ? 'Wallet Summary' : 'Order Summary'}
              </h3>
              <div className="space-y-4 mb-10">
                {isTopup ? (
                  <>
                    <div className="flex justify-between items-center bg-gray-50 p-4 rounded-2xl">
                      <span className="text-xs font-bold text-gray-500">Current Balance</span>
                      <span className="font-black text-gray-900">{formatPrice(balance || 0)}</span>
                    </div>
                    <div className="flex justify-between items-center bg-blue-500/10 p-5 rounded-2xl border border-blue-500/20">
                      <span className="text-xs font-bold text-blue-400">Recharge Amount</span>
                      <span className="font-black text-blue-400">+{formatPrice(numericTopup, true)}</span>
                    </div>
                  </>
                ) : (
                  items.map((item) => (
                    <div key={item.id} className="flex justify-between items-start">
                      <div className="flex gap-4">
                        <div className="w-12 h-12 bg-gray-50 rounded-xl overflow-hidden flex-shrink-0 border border-gray-100 flex items-center justify-center">
                          <Package className="text-gray-300" size={24} />
                        </div>
                        <div>
                          <p className="text-sm font-black text-gray-900 leading-tight mb-0.5 line-clamp-1">{item.title}</p>
                          <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">{item.quantity} × {formatPrice(item.price)}</p>
                          {item.category !== 'digital' && (() => {
                            const hasLayers = item.variant_layers && item.variant_layers.length > 1;
                            return (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {hasLayers ? (
                                  item.variant_layers!.map((layer, li) => (
                                    <span key={li} className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-tight bg-purple-50 text-purple-700 px-1 py-0.5 rounded-sm">
                                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: layer.color_hex || '#ccc' }} />
                                      {layer.color_name}
                                    </span>
                                  ))
                                ) : (
                                  item.material && <span className="text-[9px] font-black uppercase text-purple-600 tracking-tighter bg-purple-50 px-1 rounded-sm">{item.material}</span>
                                )}
                                {item.weight && <span className="text-[9px] font-black uppercase text-amber-600 tracking-tighter bg-amber-50 px-1 rounded-sm">{item.weight}</span>}
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                      <p className="text-sm font-black text-gray-900">{formatPrice(item.price * item.quantity)}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-8 border-t border-gray-100 space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-black uppercase text-gray-400 tracking-widest">Subtotal</span>
                  <span className="font-black text-gray-900">{isTopup ? formatPrice(numericTopup, true) : formatPrice(cartTotalEur)}</span>
                </div>
                {!isTopup && hasShippable && (
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-black uppercase text-gray-400 tracking-widest">Shipping</span>
                    <div className="text-right">
                      <span className="font-black text-emerald-600">
                        {!selectedShipping ? 'Select method' : shippingEur === 0 ? 'FREE' : formatPrice(shippingEur ?? 0)}
                      </span>
                      {selectedShipping && (
                        <p className="text-[9px] text-gray-400 font-bold">{selectedShipping.carrier} {selectedShipping.service}</p>
                      )}
                    </div>
                  </div>
                )}

                {/* ---- FEES ---- */}
                {!isTopup ? (
                  <div className="bg-gray-50 rounded-2xl p-4 space-y-2.5 border border-gray-100">
                    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-gray-400 mb-3">Platform Fees</p>

                    {/* 1% Printis Tax */}
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-black bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">1%</span>
                        <span className="text-xs font-bold text-gray-600">Printis Tax</span>
                      </div>
                      <span className="text-xs font-black text-gray-800">{formatPrice(printsiTaxEur)}</span>
                    </div>

                    {/* 2.5% (+ €0.35 on Stripe) Buyer Protection & Processing */}
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-black bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">
                          {paymentMethod === 'stripe' ? '2.5% + €0.35' : '2.5%'}
                        </span>
                        <span className="text-xs font-bold text-gray-600">Buyer Protection</span>
                      </div>
                      <span className="text-xs font-black text-gray-800">{formatPrice(buyerProtectionEur)}</span>
                    </div>

                    {/* 2.0% Currency Conversion — only for non-EUR on Stripe */}
                    {paymentMethod === 'stripe' && isForeignCurrency && (
                      <div className="flex justify-between items-center">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full">2%</span>
                          <span className="text-xs font-bold text-gray-600">Currency Conversion ({currency})</span>
                        </div>
                        <span className="text-xs font-black text-gray-800">{formatPrice(currencyConversionEur)}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bg-gray-50 rounded-2xl p-4 space-y-2.5 border border-gray-100">
                    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-gray-400 mb-3">Payment Processing Fees</p>
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-black bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">2.5% + €0.35</span>
                        <span className="text-xs font-bold text-gray-600">Card / Stripe Processing</span>
                      </div>
                      <span className="text-xs font-black text-gray-800">{formatPrice(buyerProtectionEur)}</span>
                    </div>
                    {isForeignCurrency && (
                      <div className="flex justify-between items-center">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full">2%</span>
                          <span className="text-xs font-bold text-gray-600">Currency Conversion ({currency})</span>
                        </div>
                        <span className="text-xs font-black text-gray-800">{formatPrice(currencyConversionEur)}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex justify-between items-end pt-4">
                  <span className="text-sm font-black uppercase text-gray-900 tracking-tighter">Total</span>
                  <div className="text-right">
                    <p className="text-3xl font-black text-gray-900 tracking-tight leading-none mb-1">
                      {formatPrice(grandTotalEur ?? 0)}
                    </p>
                    <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest">Including all fees</p>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                form="checkout-form"
                onClick={(e) => { if (isTopup) handlePayment(e); }}
                disabled={loading || isBuyerCountryUnsupported || isShippingRouteUnsupported || (!isTopup && hasShippable && !selectedShipping)}
                className="w-full mt-10 py-5 bg-gray-900 text-white rounded-[24px] font-black uppercase tracking-[0.2em] text-xs hover:bg-blue-600 transition-all shadow-2xl flex items-center justify-center gap-3 active:scale-95 disabled:opacity-50 disabled:grayscale"
              >
                {loading ? <Loader2 className="animate-spin" size={20} /> : (
                  <>
                    {paymentMethod === 'balance' ? <Wallet size={18} /> : <CreditCard size={18} />}
                    {`Pay ${formatPrice(grandTotalEur ?? 0)}`}
                  </>
                )}
              </button>
              <p className="text-[10px] text-gray-400 font-bold text-center mt-6 uppercase tracking-widest">
                {isTopup ? 'Instant funding upon success' : 'Secure payment guaranteed'}
              </p>
            </div>
          </div>

        </div>
      </div>
    </main>
  );
}

function PaymentRadio({ label, value, current, set, disabled, badge }: any) {
  const isSelected = current === value;
  return (
    <label
      onClick={() => !disabled && set(value)}
      className={`flex items-center justify-between p-4 sm:p-5 rounded-2xl border-2 cursor-pointer transition-all ${
        isSelected
          ? 'bg-blue-600 text-white border-blue-500 shadow-lg shadow-blue-500/20'
          : 'bg-gray-50 dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-900 dark:text-gray-100 hover:border-blue-400 dark:hover:border-blue-500/50'
      } ${disabled ? 'opacity-40 cursor-not-allowed grayscale' : ''}`}
    >
      <div className="flex items-center gap-3.5">
        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
          isSelected
            ? 'border-white bg-white'
            : 'border-gray-400 dark:border-gray-500 bg-transparent'
        }`}>
          {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-blue-600" />}
        </div>
        <span className={`font-black text-sm sm:text-base ${isSelected ? 'text-white' : 'text-gray-900 dark:text-gray-100'}`}>
          {label}
        </span>
      </div>
      {badge && (
        <span
          className={`text-xs font-black px-3 py-1 rounded-xl transition-colors ${
            isSelected
              ? 'bg-white/20 text-white border border-white/30 backdrop-blur-sm'
              : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800'
          }`}
        >
          {badge}
        </span>
      )}
    </label>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-gray-50"><Loader2 className="animate-spin text-blue-600" size={40} /></div>}>
      <CheckoutInner />
      <Script src="https://furgonetka.pl/js/dist/map/map.js" strategy="lazyOnload" />
    </Suspense>
  );
}