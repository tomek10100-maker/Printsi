"use client";

import React, { createContext, useState, useEffect, ReactNode, useContext } from 'react';
import { createClient } from '@supabase/supabase-js';
import { isAllowedCurrency } from '../app/lib/countryConfig';
import { FALLBACK_EUR_RATES } from '../app/lib/feeCalculator';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

interface CurrencyContextProps {
  rates: Record<string, number> | null;
  formatPrice: (amount: number, skipConversion?: boolean) => string;
  currency: string;
  setCurrency: (currency: string) => void;
}

export const CurrencyContext = createContext<CurrencyContextProps>({
  rates: FALLBACK_EUR_RATES,
  formatPrice: (amount: number) => `${amount} €`,
  currency: 'EUR',
  setCurrency: () => { }
});

export const CurrencyProvider = ({ children }: { children: ReactNode }) => {
  const [rates, setRates] = useState<Record<string, number> | null>(FALLBACK_EUR_RATES);
  const [currency, setCurrencyState] = useState('EUR');
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    const initCurrency = async () => {
      let savedCurrency = typeof window !== 'undefined' ? localStorage.getItem('printis_currency') : null;

      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: profile } = await supabase.from('profiles').select('currency').eq('id', user.id).single();
          if (profile?.currency) {
            savedCurrency = profile.currency;
          }
        }
      } catch (err) {
        console.warn('Silent auth error in currency context:', err);
      }

      // Enforce supported launch currencies: EUR, PLN, CZK only
      const validated = isAllowedCurrency(savedCurrency) ? savedCurrency.toUpperCase() : 'EUR';
      setCurrencyState(validated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('printis_currency', validated);
      }
      setInitialized(true);
    };

    initCurrency();
  }, []);

  const setCurrency = async (newCurrency: string) => {
    const validated = isAllowedCurrency(newCurrency) ? newCurrency.toUpperCase() : 'EUR';
    setCurrencyState(validated);
    if (typeof window !== 'undefined') {
      localStorage.setItem('printis_currency', validated);
    }
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('profiles').update({ currency: validated }).eq('id', user.id);
    }
  };

  const fetchRates = async () => {
    try {
      const res = await fetch('https://api.exchangerate-api.com/v4/latest/EUR');

      if (!res.ok) {
        throw new Error(`Network response was not ok: ${res.status}`);
      }

      const data = await res.json();

      if (data && data.rates) {
        setRates({
          ...FALLBACK_EUR_RATES,
          ...data.rates,
        });
      }
    } catch (error: any) {
      console.warn("Failed to fetch currency rates, using fallback:", error?.message || error);
    }
  };

  useEffect(() => {
    fetchRates();
  }, []);

  const formatPrice = (amount: number, skipConversion: boolean = false) => {
    let convertedAmount = amount;

    if (!skipConversion && currency !== 'EUR' && rates && rates[currency]) {
      convertedAmount = amount * rates[currency];
    }

    let roundedAmount = Math.round(convertedAmount * 100) / 100;

    // Smart integer-snapping: snap amounts within 0.02 of a whole number
    const diffToInteger = Math.abs(roundedAmount - Math.round(roundedAmount));
    if (diffToInteger > 0 && diffToInteger <= 0.02) {
      roundedAmount = Math.round(roundedAmount);
    }

    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(roundedAmount);

    return formatted.replace(/,/g, '\u00a0').replace(/\s/g, '\u00a0');
  };

  return (
    <CurrencyContext.Provider value={{ rates, formatPrice, currency, setCurrency }}>
      {children}
    </CurrencyContext.Provider>
  );
};

export const useCurrency = () => {
  const context = useContext(CurrencyContext);

  if (!context) {
    throw new Error("useCurrency must be used within a CurrencyProvider");
  }

  return context;
};
