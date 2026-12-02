'use client';

import { useState, useEffect } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Save, MapPin, Loader2, Phone, Globe } from 'lucide-react';

import {
  SUPPORTED_PHYSICAL_COUNTRIES,
  DIGITAL_ONLY_COUNTRIES,
  isPhysicalShippingSupported,
  getCountryInfo,
  normalizeCountryCode,
  notifyCountryInterest,
} from '@/app/lib/countryConfig';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export default function AddressPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [user, setUser] = useState<any>(null);

  // Form State
  const [formData, setFormData] = useState({
    address: '',
    city: '',
    zip_code: '',
    country: 'Poland',
    phone_number: ''
  });

  // 1. Fetch data
  useEffect(() => {
    const fetchData = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.push('/login');
        return;
      }
      setUser(user);

      const { data: profile } = await supabase
        .from('profiles')
        .select('address, city, zip_code, country, country_code, phone_number, phone')
        .eq('id', user.id)
        .single();

      if (profile) {
        const normalizedCode = normalizeCountryCode(profile.country || profile.country_code || 'PL');

        setFormData({
          address: profile.address || '',
          city: profile.city || '',
          zip_code: profile.zip_code || '',
          country: normalizedCode,
          phone_number: profile.phone_number || profile.phone || ''
        });
      }
      setLoading(false);
    };
    fetchData();
  }, [router]);

  // 2. Save data
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      const code = normalizeCountryCode(formData.country);
      const { error } = await supabase
        .from('profiles')
        .update({
          address: formData.address,
          city: formData.city,
          zip_code: formData.zip_code,
          country: code,
          country_code: code,
          phone_number: formData.phone_number,
          phone: formData.phone_number,
          updated_at: new Date()
        })
        .eq('id', user.id);

      if (error) throw error;
      if (!isPhysicalShippingSupported(code)) {
        notifyCountryInterest({
          countryCode: code,
          userEmail: user?.email,
          userId: user?.id,
          context: 'profile_address',
        }).catch(() => {});
      }
      alert('Address saved successfully!');
      router.push('/profile'); // Go back to profile after saving
    } catch (error: any) {
      alert('Error saving address: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    let { name, value } = e.target;

    if (name === 'phone_number') {
      // Ensure it starts with +
      if (value && !value.startsWith('+')) {
        value = '+' + value;
      }
      
      // Allow only + and digits and spaces
      value = value.replace(/[^\d+ ]/g, '');

      // Limit to 20 total chars (approx 15 digits + prefix + spaces)
      if (value.length > 20) return;
    }

    setFormData({ ...formData, [name]: value });
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="animate-spin text-blue-600"/></div>;

  return (
    <main className="min-h-screen bg-gray-50 font-sans text-gray-900 py-12 px-6">
      <div className="max-w-2xl mx-auto">
        
        {/* Header */}
        <div className="flex items-center gap-4 mb-8">
          <Link href="/profile" className="p-3 bg-white border border-gray-200 rounded-xl hover:bg-gray-100 transition-colors">
            <ArrowLeft size={20} />
          </Link>
          <div>
            <h1 className="text-3xl font-black uppercase text-gray-900 tracking-tight">Shipping Address</h1>
            <p className="text-gray-500 text-sm font-medium">This address will be pre-filled at checkout.</p>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSave} className="bg-white p-8 rounded-3xl border border-gray-200 shadow-sm space-y-6">
          
          <div>
            <label className="block text-xs font-black uppercase tracking-widest text-gray-400 mb-2">Street Address</label>
            <div className="relative">
              <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
              <input 
                name="address"
                value={formData.address}
                onChange={handleChange}
                placeholder="e.g. Flower Street 12/5"
                className="w-full p-4 pl-12 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900 outline-none focus:border-blue-500 transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-gray-400 mb-2">City</label>
              <input 
                name="city"
                value={formData.city}
                onChange={handleChange}
                placeholder="Warsaw"
                className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900 outline-none focus:border-blue-500 transition-all"
              />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-gray-400 mb-2">Zip Code</label>
              <input 
                name="zip_code"
                value={formData.zip_code}
                onChange={handleChange}
                placeholder="00-001"
                className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900 outline-none focus:border-blue-500 transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-gray-400 mb-2">Country</label>
              <div className="relative">
                <Globe className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                <select 
                  name="country"
                  value={formData.country}
                  onChange={handleChange}
                  className="w-full p-4 pl-12 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900 outline-none focus:border-blue-500 transition-all appearance-none"
                >
                  <optgroup label="✅ Active Physical Shipping Countries">
                    {SUPPORTED_PHYSICAL_COUNTRIES.map(c => (
                      <option key={c.code} value={c.code}>{c.flag} {c.name}</option>
                    ))}
                  </optgroup>
                  <optgroup label="🌐 Digital 3D Files Only (Shipping Coming Soon)">
                    {DIGITAL_ONLY_COUNTRIES.map(c => (
                      <option key={c.code} value={c.code}>{c.flag} {c.name} (Digital Only)</option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-gray-400 mb-2">Phone Number</label>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                <input 
                  name="phone_number"
                  type="tel"
                  maxLength={20}
                  value={formData.phone_number}
                  onChange={handleChange}
                  placeholder="+48 123 456 789"
                  className="w-full p-4 pl-12 bg-gray-50 border border-gray-200 rounded-xl font-bold text-gray-900 outline-none focus:border-blue-500 transition-all"
                />
              </div>
            </div>
          </div>

          <div className="pt-6">
            <button 
              type="submit" 
              disabled={saving}
              className="w-full py-4 bg-blue-600 text-white rounded-xl font-black uppercase tracking-widest hover:bg-blue-700 transition-all shadow-lg flex items-center justify-center gap-2"
            >
              {saving ? <Loader2 className="animate-spin" /> : <><Save size={20} /> Save Address</>}
            </button>
          </div>

        </form>
      </div>
    </main>
  );
}