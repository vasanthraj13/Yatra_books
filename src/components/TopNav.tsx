import React from 'react';
import {
  Building2,
  ChevronDown,
  Download,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';

export type WorkspaceTab = 'dashboard' | 'ledger' | 'reports';

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  bookingCount: number;
  openReviewCount: number;
  hasBookings: boolean;
  agencyName: string;
  agencyStateCode: string;
  user: User | null;
  authReady: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenSettings: () => void;
  onExportCsv: () => void;
}

const NAV_TABS: { key: WorkspaceTab; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard / Upload' },
  { key: 'ledger', label: 'Reconciliation Ledger' },
  { key: 'reports', label: 'Reports' },
];

export function TopNav({
  activeTab,
  onSelectTab,
  bookingCount,
  openReviewCount,
  hasBookings,
  agencyName,
  agencyStateCode,
  user,
  authReady,
  onSignIn,
  onSignOut,
  onOpenSettings,
  onExportCsv,
}: TopNavProps) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const userDisplayName =
    (typeof user?.user_metadata?.full_name === 'string' && user.user_metadata.full_name) ||
    (typeof user?.user_metadata?.name === 'string' && user.user_metadata.name) ||
    user?.email?.split('@')[0] ||
    'Desk Staff';

  const userAvatarUrl =
    (typeof user?.user_metadata?.avatar_url === 'string' && user.user_metadata.avatar_url) ||
    (typeof user?.user_metadata?.picture === 'string' && user.user_metadata.picture) ||
    null;

  const initials = (userDisplayName || user?.email || 'U')
    .split(/\s+|@/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Shield Logo + Wordmark + SAC Badge */}
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab('dashboard')}
            className="flex items-center gap-2.5 group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 rounded-lg"
          >
            <div className="w-8 h-8 rounded-lg bg-[#0F172A] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5 text-white" strokeWidth={2} />
            </div>
            <span className="text-[15px] font-semibold tracking-tight text-slate-900 whitespace-nowrap">
              YatraBooks
            </span>
          </button>
          <span className="hidden xl:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
            SAC 998551 · 18% GST Engine
          </span>
        </div>

        {/* Center: Clean Horizontal View Tabs */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-1 h-full"
        >
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.key;
            const badge =
              tab.key === 'ledger' && bookingCount > 0
                ? bookingCount
                : tab.key === 'reports' && openReviewCount > 0
                  ? openReviewCount
                  : null;
            return (
              <button
                key={tab.key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectTab(tab.key)}
                className={`relative h-full px-3.5 inline-flex items-center gap-2 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900 ${
                  active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {tab.label}
                {badge !== null && (
                  <span
                    className={`px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded-full leading-none ${
                      tab.key === 'reports' && openReviewCount > 0
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {badge}
                  </span>
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#1E3A8A] rounded-t-full"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Status Pill + Auth + Export Finbook CSV */}
        <div className="flex items-center gap-2.5 shrink-0">
          {user ? (
            <div className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-medium text-emerald-700 whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              Saved Online
            </div>
          ) : (
            <div className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600 whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-400" aria-hidden="true" />
              Sign in to Save
            </div>
          )}

          {!authReady ? (
            <div className="w-24 h-8 rounded-lg bg-slate-100 animate-pulse" />
          ) : user ? (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1"
              >
                {userAvatarUrl ? (
                  <img
                    src={userAvatarUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-full object-cover border border-slate-200"
                  />
                ) : (
                  <span className="w-6 h-6 rounded-full bg-[#1E3A8A] text-white text-[10px] font-semibold flex items-center justify-center">
                    {initials || 'YB'}
                  </span>
                )}
                <span className="hidden sm:inline text-xs font-medium text-slate-700 max-w-[120px] truncate">
                  {userDisplayName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-40"
                >
                  <div className="px-3.5 py-2 border-b border-slate-100">
                    <p className="text-xs font-semibold text-slate-900 truncate">{agencyName}</p>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{user.email}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                      Home state: {agencyStateCode} · Saved online
                    </p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    Agency &amp; GST Settings
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-rose-700 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-rose-500" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1"
            >
              <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span className="hidden sm:inline">Sign in with Google</span>
              <span className="sm:hidden">Sign in</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExportCsv}
            disabled={!hasBookings}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export Finbook CSV</span>
            <span className="sm:hidden">Export</span>
          </button>
        </div>
      </div>

      {/* Mobile horizontal tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center border-t border-slate-100 px-3 overflow-x-auto bg-white"
      >
        {NAV_TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onSelectTab(tab.key)}
              className={`relative px-3 py-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                active ? 'text-[#1E3A8A]' : 'text-slate-500'
              }`}
            >
              {tab.label}
              {active && (
                <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#1E3A8A] rounded-t-full" />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
