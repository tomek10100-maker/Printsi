import { NextResponse } from 'next/server';
import { sendEmail } from '@/app/lib/emailService';
import { createClient } from '@supabase/supabase-js';
import { getCountryInfo, isPhysicalShippingSupported } from '@/app/lib/countryConfig';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'dummy_service_key_for_build'
);

const SUPPORT_EMAIL = 'support@printis.store';

export async function POST(req: Request) {
  try {
    const { countryCode, countryName, userEmail, userName, userId, context } = await req.json();

    if (!countryCode) {
      return NextResponse.json({ success: false, error: 'Missing countryCode' }, { status: 400 });
    }

    const info = getCountryInfo(countryCode);
    if (isPhysicalShippingSupported(info.code)) {
      return NextResponse.json({ success: true, skipped: true, reason: 'Country already supported' });
    }

    const displayName = countryName || info.name;
    const timestamp = new Date().toISOString();

    // 1. Send email notification to Printis Support / Founder
    const html = `
      <!DOCTYPE html>
      <html>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
          <div style="max-width:560px; margin:0 auto; background:#ffffff; border-radius:20px; border:1px solid #e2e8f0; overflow:hidden; box-shadow:0 4px 16px rgba(0,0,0,0.05);">
            <div style="background:linear-gradient(135deg,#2563eb 0%,#4f46e5 100%); padding:28px 32px; color:#ffffff;">
              <p style="margin:0 0 6px; font-size:11px; font-weight:800; letter-spacing:2px; text-transform:uppercase; opacity:0.85;">Printis Expansion Demand</p>
              <h1 style="margin:0; font-size:22px; font-weight:900;">${info.flag} New User Interest from ${displayName}</h1>
            </div>
            <div style="padding:28px 32px;">
              <p style="margin:0 0 18px; font-size:14px; line-height:1.6; color:#334155;">
                A user from an unsupported physical-shipping region just interacted with Printis! Their account has been placed in <strong>Digital 3D Files Only</strong> mode.
              </p>
              <table style="width:100%; border-collapse:collapse; background:#f8fafc; border-radius:12px; overflow:hidden; font-size:13px;">
                <tr>
                  <td style="padding:10px 14px; font-weight:700; color:#64748b; border-bottom:1px solid #e2e8f0;">Country</td>
                  <td style="padding:10px 14px; font-weight:800; color:#0f172a; border-bottom:1px solid #e2e8f0;">${info.flag} ${displayName} (${info.code})</td>
                </tr>
                <tr>
                  <td style="padding:10px 14px; font-weight:700; color:#64748b; border-bottom:1px solid #e2e8f0;">User Name</td>
                  <td style="padding:10px 14px; font-weight:700; color:#0f172a; border-bottom:1px solid #e2e8f0;">${userName || 'Not provided'}</td>
                </tr>
                <tr>
                  <td style="padding:10px 14px; font-weight:700; color:#64748b; border-bottom:1px solid #e2e8f0;">User Email</td>
                  <td style="padding:10px 14px; font-weight:700; color:#2563eb; border-bottom:1px solid #e2e8f0;">${userEmail || 'Guest / Not logged in'}</td>
                </tr>
                <tr>
                  <td style="padding:10px 14px; font-weight:700; color:#64748b; border-bottom:1px solid #e2e8f0;">Source / Trigger</td>
                  <td style="padding:10px 14px; font-weight:700; color:#0f172a; border-bottom:1px solid #e2e8f0;">${context || 'unknown'}</td>
                </tr>
                <tr>
                  <td style="padding:10px 14px; font-weight:700; color:#64748b;">Timestamp</td>
                  <td style="padding:10px 14px; font-family:monospace; font-size:12px; color:#475569;">${timestamp}</td>
                </tr>
              </table>
              <p style="margin:20px 0 0; font-size:12px; color:#64748b;">
                Tip: Track demand by country to decide which market to unlock next after PL, DE, CZ, and IT!
              </p>
            </div>
          </div>
        </body>
      </html>
    `;

    try {
      await sendEmail({
        to: SUPPORT_EMAIL,
        subject: `🌍 Country Demand: ${displayName} (${info.code}) — ${userName || userEmail || 'New User'}`,
        html,
      });
    } catch (emailErr) {
      console.error('[Country Interest API] Email send failed (non-fatal):', emailErr);
    }

    // 2. Also log to support_tickets table if available so founder sees it in Admin -> Support
    try {
      await supabaseAdmin.from('support_tickets').insert({
        user_id: userId || null,
        category: 'country_expansion',
        subject: `Country Interest: ${displayName} (${info.code})`,
        message: `User ${userName || 'Guest'} (${userEmail || 'no email'}) selected ${displayName} (${info.code}) in ${context || 'app'}. Account placed in Digital 3D Files Only mode.`,
        contact: userEmail || '',
        status: 'open',
      });
    } catch {
      // Table or columns might differ — non-fatal
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[Country Interest API] Error:', err);
    return NextResponse.json({ success: false, error: err?.message || 'Internal error' }, { status: 500 });
  }
}
