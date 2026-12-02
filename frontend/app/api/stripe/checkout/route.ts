import { NextResponse } from 'next/server';
import { stripe } from '../../../lib/stripe';
import type Stripe from 'stripe';
import { getSiteUrl } from '@/app/lib/getSiteUrl';
import { createClient } from '@supabase/supabase-js';
import {
  isAllowedCurrency,
  isFurgonetkaRouteSupported,
  isPhysicalShippingSupported,
  normalizeCountryCode,
} from '@/app/lib/countryConfig';
import {
  calculateOrderFees,
  getServerExchangeRate,
  round2,
} from '@/app/lib/feeCalculator';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(req: Request) {
  try {
    const {
      items,
      email,
      selectedCurrency,
      userId,
      shippingCostEur,
      shippingLabel,
      shippingCarrier,
      shipping,
      isTopup,
      topupAmount,
      selectedPoint,
    } = await req.json();

    // 1. Validation for standard checkout
    if (!isTopup && (!items || items.length === 0)) {
      return NextResponse.json({ error: 'Cart is empty' }, { status: 400 });
    }

    if (!isTopup && items && items.length > 0 && userId) {
      const hasOwnItem = items.some((i: any) => i.seller_id === userId);
      if (hasOwnItem) {
        return NextResponse.json({ error: 'You cannot purchase your own listing.' }, { status: 400 });
      }
    }

    // Enforce restricted launch currencies (EUR, PLN, CZK only)
    const upperCurrency = isAllowedCurrency(selectedCurrency)
      ? selectedCurrency.toUpperCase()
      : 'EUR';
    const currency = upperCurrency.toLowerCase();

    // ALWAYS fetch live exchange rate server-side (never trust client-sent rate!)
    const serverExchangeRate = await getServerExchangeRate(upperCurrency);
    const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = [];

    let totalEurForMetadata = 0;
    let validatedShippingEur = 0;
    let topupNetLocalForMetadata = 0;
    let topupNetEurForMetadata = 0;

    if (isTopup) {
      // 2. Handle Wallet Top-up (user enters desired net wallet credit in their currency)
      const requestedLocal = Math.max(1, Number(topupAmount) || 0);
      const requestedEur = requestedLocal / serverExchangeRate;
      const fees = calculateOrderFees({
        itemsSubtotalEur: requestedEur,
        shippingEur: 0,
        currency: upperCurrency,
        paymentMethod: 'stripe',
        isTopup: true,
      });

      topupNetLocalForMetadata = round2(requestedLocal);
      topupNetEurForMetadata = requestedEur;
      totalEurForMetadata = fees.grandTotalEur;

      const totalInSmallestUnit = Math.max(50, Math.ceil(fees.grandTotalEur * serverExchangeRate * 100));

      line_items.push({
        price_data: {
          currency,
          product_data: {
            name: 'Printis Wallet Top-up',
            description: `Net wallet credit: ${topupNetLocalForMetadata.toFixed(2)} ${upperCurrency} (includes payment processing fee)`,
            images: ['https://raw.githubusercontent.com/lucide-react/lucide/main/icons/wallet.png'],
          },
          unit_amount: totalInSmallestUnit,
        },
        quantity: 1,
      });
    } else {
      // 3. Standard checkout — recalculate prices server-side from Supabase database
      const offerIds = items.map((i: any) => i.id);
      const { data: dbOffers } = await supabaseAdmin
        .from('offers')
        .select('id, price, user_id, title, category, color_variants')
        .in('id', offerIds);

      const offerMap = new Map(dbOffers?.map((o: any) => [o.id, o]) || []);
      let itemsSubtotalEur = 0;
      let hasPhysicalItem = false;
      const sellerIds = new Set<string>();

      for (const item of items) {
        const dbOffer = offerMap.get(item.id);
        const category = dbOffer?.category || item.category || 'physical';
        if (category !== 'digital') {
          hasPhysicalItem = true;
        }
        if (dbOffer?.user_id || item.seller_id) {
          sellerIds.add(dbOffer?.user_id || item.seller_id);
        }

        let realPrice = dbOffer ? Number(dbOffer.price) : Number(item.price || 0);

        if (dbOffer?.color_variants) {
          let variants: any[] = [];
          try {
            variants = typeof dbOffer.color_variants === 'string'
              ? JSON.parse(dbOffer.color_variants)
              : dbOffer.color_variants;
          } catch (_) { /* keep base price */ }

          if (variants.length > 0) {
            if (item.variant_name) {
              const byName = variants.find((v: any) => v.color_name === item.variant_name);
              if (byName && typeof byName.priceEUR === 'number') {
                realPrice = byName.priceEUR;
              }
            } else {
              const clientPrice = Number(item.price);
              const byPrice = variants.find(
                (v: any) => typeof v.priceEUR === 'number' && Math.abs(v.priceEUR - clientPrice) < 0.01
              );
              if (byPrice) {
                realPrice = byPrice.priceEUR;
              }
            }
          }
        }

        itemsSubtotalEur += realPrice * (Number(item.quantity) || 1);
      }

      // Enforce physical shipping country & Furgonetka route restrictions server-side
      if (hasPhysicalItem) {
        const buyerCountry = normalizeCountryCode(
          shipping?.address?.country || shipping?.country || 'PL'
        );
        if (!isPhysicalShippingSupported(buyerCountry)) {
          return NextResponse.json({
            error: `Physical shipping is currently only available in Poland, Germany, Czech Republic, and Italy. You can still purchase 3D Digital Files from ${buyerCountry}!`,
          }, { status: 400 });
        }

        const firstSellerId = Array.from(sellerIds)[0];
        if (firstSellerId) {
          const { data: sellerProfile } = await supabaseAdmin
            .from('profiles')
            .select('country')
            .eq('id', firstSellerId)
            .maybeSingle();
          const sellerCountry = normalizeCountryCode(sellerProfile?.country || 'PL');
          if (!isFurgonetkaRouteSupported(sellerCountry, buyerCountry)) {
            return NextResponse.json({
              error: `Direct courier shipping between ${sellerCountry} and ${buyerCountry} is not yet supported by our courier partner (routes must start or end in Poland).`,
            }, { status: 400 });
          }
        }
      }

      validatedShippingEur = hasPhysicalItem ? Math.max(0, Number(shippingCostEur) || 0) : 0;

      const fees = calculateOrderFees({
        itemsSubtotalEur,
        shippingEur: validatedShippingEur,
        currency: upperCurrency,
        paymentMethod: 'stripe',
        isTopup: false,
      });

      totalEurForMetadata = fees.grandTotalEur;
      // Round UP to smallest unit so Stripe conversion never loses cents
      const totalInSmallestUnit = Math.max(50, Math.ceil(fees.grandTotalEur * serverExchangeRate * 100));

      const itemNames = items.map((i: any) => `${i.quantity}× ${i.name || i.title}`).join(', ');
      const summaryLabel = `Printis Order${itemNames.length <= 80 ? ': ' + itemNames : ''}`;

      line_items.push({
        price_data: {
          currency,
          product_data: {
            name: summaryLabel,
            description: [
              shippingLabel ? `Shipping: ${shippingLabel}` : null,
              'Includes Printis Tax & Buyer Protection',
            ].filter(Boolean).join(' · '),
          },
          unit_amount: totalInSmallestUnit,
        },
        quantity: 1,
      });
    }

    // 4. Payment Methods
    const payment_method_types: Stripe.Checkout.SessionCreateParams.PaymentMethodType[] = ['card'];
    if (currency === 'pln') {
      payment_method_types.push('blik', 'p24');
    }

    const enrichedShipping = shipping
      ? {
          ...shipping,
          carrier: shippingCarrier || shipping.carrier || '',
          shippingLabel: shippingLabel || shipping.shippingLabel || '',
        }
      : null;

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      locale: 'en',
      payment_method_types: payment_method_types,
      customer_email: email,
      line_items,
      metadata: {
        userId: userId,
        type: isTopup ? 'topup' : 'order',
        total_eur: totalEurForMetadata.toFixed(4),
        shipping_cost_eur: validatedShippingEur.toFixed(4),
        exchange_rate: serverExchangeRate.toString(),
        topup_amount: isTopup ? topupNetLocalForMetadata.toString() : '0',
        topup_net_eur: isTopup ? topupNetEurForMetadata.toFixed(6) : '0',
        topup_rate: serverExchangeRate.toString(),
        items: isTopup ? '[]' : JSON.stringify(items.map((i: any) => ({ id: i.id, q: i.quantity }))).substring(0, 500),
        selected_point: selectedPoint ? JSON.stringify(selectedPoint) : '',
        shipping_custom: enrichedShipping ? JSON.stringify(enrichedShipping) : '',
      },
      success_url: `${getSiteUrl()}/success?session_id={CHECKOUT_SESSION_ID}&type=${isTopup ? 'topup' : 'order'}`,
      cancel_url: `${getSiteUrl()}/${isTopup ? 'profile/billing' : 'cart'}`,
    });

    return NextResponse.json({ url: session.url });

  } catch (error: any) {
    console.error('Stripe Checkout Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
