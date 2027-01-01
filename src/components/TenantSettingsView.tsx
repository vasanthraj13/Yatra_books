import React from 'react';
import { CheckCircle2, Cloud, LogIn, Save } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import type { CurrencyCode, TenantProfile } from '../types/domain';
import { SUPPORTED_CURRENCIES } from '../lib/accountingEngine';
import {
  extractStateCodeFromGstin,
  getStateName,
  INDIAN_STATES,
  isValidGstin,
} from '../lib/gstCalculator';

interface TenantSettingsViewProps {
  tenant: TenantProfile;
  user: User | null;
  onSaveTenant: (updates: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onSignIn: () => void;
}

export function TenantSettingsView({
  tenant,
  user,
  onSaveTenant,
  onSignIn,
}: TenantSettingsViewProps) {
  const [agencyName, setAgencyName] = React.useState(tenant.agencyName);
  const [gstin, setGstin] = React.useState(tenant.gstin);
  const [stateCode, setStateCode] = React.useState(tenant.stateCode);
  const [defaultServiceFee, setDefaultServiceFee] = React.useState(String(tenant.defaultServiceFee));
  const [defaultTaxRate, setDefaultTaxRate] = React.useState(String(tenant.defaultTaxRate ?? 18));
  const [currency, setCurrency] = React.useState<CurrencyCode>(tenant.currency ?? 'INR');
  const [phone, setPhone] = React.useState(tenant.phone);
  const [email, setEmail] = React.useState(tenant.email);
  const [saving, setSaving] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setAgencyName(tenant.agencyName);
    setGstin(tenant.gstin);
    setStateCode(tenant.stateCode);
    setDefaultServiceFee(String(tenant.defaultServiceFee));
    setDefaultTaxRate(String(tenant.defaultTaxRate ?? 18));
    setCurrency(tenant.currency ?? 'INR');
    setPhone(tenant.phone);
    setEmail(tenant.email);
  }, [tenant]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(false);

    if (agencyName.trim().length < 2) {
      setError('Agency name must be at least 2 characters.');
      return;
    }
    const cleanGstin = gstin.trim().toUpperCase();
    if (cleanGstin && !isValidGstin(cleanGstin)) {
      setError('Enter a valid 15-character Indian GSTIN (e.g. 27ABCDE1234F1Z5) or leave blank.');
      return;
    }
    const fee = Number(defaultServiceFee);
    if (!Number.isFinite(fee) || fee < 0) {
      setError('Default service fee must be a valid amount in rupees.');
      return;
    }

    setSaving(true);
    try {
      await onSaveTenant({
        agencyName: agencyName.trim(),
        gstin: cleanGstin,
        stateCode: cleanGstin ? extractStateCodeFromGstin(cleanGstin) : stateCode,
        defaultServiceFee: fee,
        defaultTaxRate: Number(defaultTaxRate) >= 0 ? Number(defaultTaxRate) : 18,
        currency,
        phone: phone.trim(),
        email: email.trim(),
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save agency details.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {/* Online Saving Banner */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <Cloud className={`w-5 h-5 shrink-0 mt-0.5 ${user ? 'text-emerald-600' : 'text-slate-400'}`} />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {user ? 'Session synced online' : 'Working in local session'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {user
                ? `Signed in as ${user.email}. Agency details, audited bookings, and history stay synced across devices.`
                : 'Sign in with Google to save your travel agency ledger and audit history across sessions.'}
            </p>
          </div>
        </div>
        {!user && (
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign in with Google
          </button>
        )}
      </div>

      {/* Agency Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-6 space-y-5"
      >
        <div className="border-b border-slate-100 pb-4">
          <h2 className="text-base font-semibold tracking-tight text-slate-900">
            Agency Details &amp; GST Rule
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Your billing jurisdiction determines intra-state CGST/SGST vs inter-state IGST on every audited ticket.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="agency-name" className="block text-xs font-medium text-slate-700 mb-1.5">
              Travel Agency Legal Name
            </label>
            <input
              id="agency-name"
              type="text"
              required
              value={agencyName}
              onChange={(e) => setAgencyName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>

          <div>
            <label htmlFor="agency-gstin" className="block text-xs font-medium text-slate-700 mb-1.5">
              Agency GSTIN
            </label>
            <input
              id="agency-gstin"
              type="text"
              maxLength={15}
              placeholder="27ABCDE1234F1Z5"
              value={gstin}
              onChange={(e) => {
                const v = e.target.value.toUpperCase();
                setGstin(v);
                if (/^[0-9]{2}/.test(v)) {
                  setStateCode(v.slice(0, 2));
                }
              }}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>

          <div>
            <label htmlFor="agency-state" className="block text-xs font-medium text-slate-700 mb-1.5">
              Billing Jurisdiction
            </label>
            <select
              id="agency-state"
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="agency-fee" className="block text-xs font-medium text-slate-700 mb-1.5">
              Default Service Fee ({currency})
            </label>
            <input
              id="agency-fee"
              type="number"
              min="0"
              step="1"
              value={defaultServiceFee}
              onChange={(e) => setDefaultServiceFee(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>

          <div>
            <label htmlFor="agency-currency" className="block text-xs font-medium text-slate-700 mb-1.5">
              Default Billing Currency
            </label>
            <select
              id="agency-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="agency-tax-rate" className="block text-xs font-medium text-slate-700 mb-1.5">
              Service Fee Tax Rate (%)
            </label>
            <select
              id="agency-tax-rate"
              value={defaultTaxRate}
              onChange={(e) => setDefaultTaxRate(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            >
              <option value="18">18% GST (Standard Service Fee)</option>
              <option value="12">12% GST</option>
              <option value="5">5% GST / VAT</option>
              <option value="0">0% Exempt</option>
            </select>
          </div>

          <div>
            <label htmlFor="agency-phone" className="block text-xs font-medium text-slate-700 mb-1.5">
              WhatsApp Support Phone
            </label>
            <input
              id="agency-phone"
              type="text"
              placeholder="+91 98200 11223"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="agency-email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Accounts Email
            </label>
            <input
              id="agency-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>
        </div>

        {/* Live Tax Rule Preview */}
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600 space-y-1">
          <p className="font-semibold text-slate-900">
            Active {currency === 'INR' ? 'GST' : 'VAT'} Rule ({currency})
          </p>
          {currency === 'INR' ? (
            <p>
              Tickets billed in{' '}
              <span className="font-mono font-medium text-slate-900">
                {stateCode} ({getStateName(stateCode)})
              </span>{' '}
              apply{' '}
              <strong className="text-slate-900">
                {Number(defaultTaxRate) / 2}% CGST + {Number(defaultTaxRate) / 2}% SGST
              </strong>{' '}
              on service fee. All other states apply{' '}
              <strong className="text-slate-900">{Number(defaultTaxRate)}% IGST</strong>. Basic airfare stays 0% GST exempt.
            </p>
          ) : (
            <p>
              Service fee billed in <strong className="text-slate-900">{currency}</strong> applies{' '}
              <strong className="text-slate-900">{Number(defaultTaxRate)}% VAT</strong>. Basic airfare stays 0% exempt.
            </p>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2"
          >
            {error}
          </p>
        )}

        <div className="flex items-center justify-between pt-2">
          <div>
            {savedNotice && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                Agency details saved
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save Agency Details'}
          </button>
        </div>
      </form>
    </div>
  );
}
