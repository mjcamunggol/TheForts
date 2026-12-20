import { useState, useEffect, useCallback } from 'react';
import {
  BarChart3,
  CalendarCheck2,
  Check,
  ClipboardCheck,
  Eye,
  LogOut,
  QrCode,
  ShoppingBag,
  Sliders,
  Tag,
  Users
} from 'lucide-react';
import { api } from '../api/client.js';
import { SESSION_ENDED, needsSignIn, visibleTabs } from './lib/portal.js';
import SignIn from './SignIn.jsx';
import AnalyticsTab from './tabs/AnalyticsTab.jsx';
import GatepassTab from './tabs/GatepassTab.jsx';
import ArrivalsTab from './tabs/ArrivalsTab.jsx';
import AddonsTab from './tabs/AddonsTab.jsx';
import BuilderTab from './tabs/BuilderTab.jsx';
import PromosTab from './tabs/PromosTab.jsx';
import ReservationsTab from './tabs/ReservationsTab.jsx';
import UsersRolesTab from './tabs/UsersRolesTab.jsx';

const TAB_LABELS = {
  gatepass: 'Gatepass Scanner & Entry',
  arrivals: 'Arrivals & Checklists',
  inventory: 'Add-ons & POS',
  promos: 'Promo Codes & Seasonal Cards',
  builder: 'Website Builder (Live CMS)',
  analytics: 'Financial Analytics & Reports',
  users: 'Users & Roles'
};

const TAB_SHORT = {
  arrivals: 'Arrivals',
  promos: 'Promos',
  builder: 'Website Builder',
  analytics: 'Analytics'
};

const TAB_ICONS = {
  reservations: CalendarCheck2,
  gatepass: QrCode,
  arrivals: ClipboardCheck,
  inventory: ShoppingBag,
  promos: Tag,
  builder: Sliders,
  analytics: BarChart3,
  users: Users
};

export default function AdminPortal() {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState('');
  const [saveBannerMsg, setSaveBannerMsg] = useState('');
  const [total, setTotal] = useState(null);
  const [gatepassCode, setGatepassCode] = useState('');

  useEffect(() => {
    document.title = 'Staff Dashboard — The Forts Riverside';
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = 'noindex, nofollow';
  }, []);

  const flash = useCallback((msg) => {
    setSaveBannerMsg(msg);
    setTimeout(() => setSaveBannerMsg(''), 3500);
  }, []);

  const loadSession = useCallback(async () => {
    const res = await api('/auth/me');
    if (res.ok) {
      setSession({
        user: res.data.user,
        role: res.data.role,
        permissions: res.data.permissions
      });
    } else {
      setSession(null);
      if (!needsSignIn(res)) setNotice(res.error.message);
    }
    setChecking(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSession();
  }, [loadSession]);

  const onSignedOut = useCallback((msg = '') => {
    setSession(null);
    setActiveTab('');
    setTotal(null);
    setGatepassCode('');
    setNotice(msg === true ? SESSION_ENDED : msg);
  }, []);

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' });
    onSignedOut();
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#102E46] flex items-center justify-center p-6">
        <div className="forts-glass-light rounded-full px-5 py-2.5 text-xs font-medium flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-[#C2A06B] animate-pulse" />
          <span>Checking Staff Session…</span>
        </div>
      </div>
    );
  }

  if (!session || session.user.mustChangePassword) {
    return (
      <SignIn
        key={session ? 'change' : 'login'}
        notice={notice}
        mustChangePassword={Boolean(session)}
        onSignedOut={onSignedOut}
        onDone={() => {
          setNotice('');
          loadSession();
        }}
      />
    );
  }

  const tabs = visibleTabs(session.permissions)
    .map((t) => ({
      ...t,
      label:
        t.id === 'reservations'
          ? total === null
            ? 'Reservations'
            : `Reservations (${total})`
          : TAB_LABELS[t.id] || t.label,
      icon: TAB_ICONS[t.id] || CalendarCheck2
    }))
    .map((t) => ({ ...t, short: TAB_SHORT[t.id] || t.label }));

  const current = tabs.find((t) => t.id === activeTab) || tabs[0];
  const tabProps = { session, onSignedOut, flash };

  let body = null;
  switch (current && current.id) {
    case 'reservations':
      body = <ReservationsTab {...tabProps} onTotal={setTotal} />;
      break;
    case 'gatepass':
      body = (
        <GatepassTab
          {...tabProps}
          initialCode={gatepassCode}
          onInitialCodeUsed={() => setGatepassCode('')}
        />
      );
      break;
    case 'arrivals':
      body = (
        <ArrivalsTab
          {...tabProps}
          onCheckIn={(reference) => {
            setGatepassCode(reference);
            setActiveTab('gatepass');
          }}
        />
      );
      break;
    case 'inventory':
      body = <AddonsTab {...tabProps} />;
      break;
    case 'builder':
      body = <BuilderTab {...tabProps} />;
      break;
    case 'promos':
      body = <PromosTab {...tabProps} />;
      break;
    case 'analytics':
      body = <AnalyticsTab {...tabProps} />;
      break;
    case 'users':
      body = <UsersRolesTab {...tabProps} />;
      break;
    default:
      break;
  }

  return (
    <div className="forts-section-wash min-h-screen bg-[#FAF7F2] text-[#102E46] pb-20">
      {/* STICKY LIQUID-GLASS STAFF PORTAL HEADER */}
      <header className="forts-glass-dark border-x-0 border-t-0 text-[#FAF7F2] py-4 px-4 sm:px-8 sticky top-0 z-40 print:hidden">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="font-mono text-[11px] text-[#C2A06B]">
              The Forts Riverside · Staff Portal
            </span>
            <h1 className="text-xl sm:text-2xl font-brand-serif font-medium text-[#FAF7F2]">
              {current ? current.label : 'Staff Dashboard'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-[#FAF7F2]/80 px-3 py-1.5 rounded-full bg-white/8 border border-white/15 hidden sm:inline-flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#C2A06B]" />
              <span>
                {session.user.username} · {session.role.name}
              </span>
            </span>
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold flex items-center gap-1.5 text-[#FAF7F2]"
            >
              <Eye className="w-3.5 h-3.5 text-[#C2A06B]" />
              <span>Live Site</span>
            </a>
            <button
              type="button"
              onClick={signOut}
              className="px-3.5 py-2 rounded-full bg-rose-500/20 hover:bg-rose-500/35 border border-rose-300/25 text-xs font-semibold flex items-center gap-1.5 text-[#FAF7F2] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>

        {/* LIQUID-GLASS PORTAL TAB BAR */}
        <nav
          aria-label="Dashboard tabs"
          className="max-w-7xl mx-auto mt-3.5 flex gap-1.5 forts-glass-light p-1.5 rounded-2xl overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = current && current.id === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(tab.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`flex-1 shrink-0 whitespace-nowrap justify-center px-3.5 py-2 rounded-xl text-xs xl:text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer ${
                  isActive
                    ? 'bg-[#102E46] text-[#FAF7F2] shadow-sm'
                    : 'text-[#102E46]/75 hover:text-[#102E46] hover:bg-[#102E46]/5'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#C2A06B]' : 'text-[#9E7D4E]'}`} />
                <span>{tab.short}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* FLOATING SAVE FEEDBACK TOAST */}
      {saveBannerMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 print:hidden animate-step-enter"
        >
          <div className="forts-glass-dark text-[#FAF7F2] px-4 py-3 rounded-2xl text-xs sm:text-sm font-medium flex items-center gap-2.5">
            <Check className="w-4 h-4 text-[#C2A06B] shrink-0" />
            <span>{saveBannerMsg}</span>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-8 pt-6 space-y-6">
        {current ? (
          <div key={current.id} className="animate-step-enter">
            {body}
          </div>
        ) : (
          <div className="forts-surface rounded-3xl p-8 text-center text-sm text-[#102E46]/70">
            Your role has no dashboard tabs assigned yet. Ask the resort owner.
          </div>
        )}
      </main>
    </div>
  );
}
