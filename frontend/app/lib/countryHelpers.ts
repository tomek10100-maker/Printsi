import { getCountryInfo } from './countryConfig';

export type CountryDisplay = {
  code: string;
  name: string;
  flag: string;
};

export function getCountryDisplay(countryInput?: string): CountryDisplay {
  const info = getCountryInfo(countryInput || 'PL');
  return {
    code: info.code,
    name: info.name,
    flag: info.flag,
  };
}
