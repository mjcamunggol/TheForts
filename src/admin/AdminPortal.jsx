import { useState, useEffect, useCallback } from 'react';
import {
  BarChart3,
  CalendarCheck2,
  Check,
  Eye,
  LogOut,
  Sliders,
  Tag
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
  gatepass: 'Gatepass',
  arrivals: 'Arrivals & Checklists',
  inventory: 'Add-ons & POS',
  promos: 'Promo Codes & Promos Tab',
  builder: 'Website Builder (Live CMS)',
  analytics: 'Financial Analytics & Reports',
  users: 'Users & Roles'
};
// Short names keep every tab on one row; the page title shows the full name.
const TAB_SHORT = { arrivals: 'Arrivals', promos: 'Promos', builder: 'Website Builder', analytics: 'Analytics' };
const TAB_ICONS = { builder: Sliders, promos: Tag, analytics: BarChart3 };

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
    if (res.ok) setSession({ user: res.data.user, role: res.data.role, permissions: res.data.permissions });
    else {
      setSession(null);
      if (!needsSignIn(res)) setNotice(res.error.message);
    }
    setChecking(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSession();
  }, [loadSession]);

  // Tabs call onSignedOut(true) when a request returned 401 (session ended).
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

  if (checking) return <div className="p-12 text-center text-sm">Loading Portal...</div>;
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

  const tabs = visibleTabs(session.permissions).map((t) => ({
    ...t,
    label: t.id === 'reservations' ? (total === null ? 'Reservations' : `Reservations (${total})`) : TAB_LABELS[t.id] || t.label,
    icon: TAB_ICONS[t.id] || CalendarCheck2
  })).map((t) => ({ ...t, short: TAB_SHORT[t.id] || t.label }));
  const current = tabs.find((t) => t.id === activeTab) || tabs[0];
  const tabProps = { session, onSignedOut, flash };

  let body = null;
  switch (current && current.id) {
    case 'reservations':
      body = <ReservationsTab {...tabProps} onTotal={setTotal} />;
      break;
    case 'gatepass':
      body = <GatepassTab {...tabProps} initialCode={gatepassCode} onInitialCodeUsed={() => setGatepassCode('')} />;
      break;
    case 'arrivals':
      body = <ArrivalsTab {...tabProps} onCheckIn={(reference) => { setGatepassCode(reference); setActiveTab('gatepass'); }} />;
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
      break; // tabs not built yet render nothing
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-slate-800 pb-20">
      <header className="bg-[#0B3553] text-white py-4 px-4 sm:px-8 border-b-2 border-[#C8AD7F] sticky top-0 z-40 print:hidden">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="text-[10px] uppercase tracking-widest text-[#C8AD7F] font-bold">
              The Forts Riverside • Staff Dashboard
            </span>
            <h1 className="text-xl sm:text-2xl font-brand-serif font-bold">
              {current ? current.label : 'Staff Dashboard'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-white/80 hidden sm:inline">
              Signed in as {session.user.username} · {session.role.name}
            </span>
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              View Live Site
            </a>
            <button
              type="button"
              onClick={signOut}
              className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
        {/* PORTAL TAB BAR: inside the sticky header so it stays on screen; one row, tabs share the width evenly */}
        <nav aria-label="Dashboard tabs" className="max-w-7xl mx-auto mt-3 flex gap-1.5 bg-white p-1.5 rounded-2xl border border-[#E6DBC8] shadow-2xs overflow-x-auto">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={current && current.id === tab.id ? 'page' : undefined}
                onClick={() => { setActiveTab(tab.id); window.scrollTo({ top: 0 }); }}
                className={`flex-1 shrink-0 whitespace-nowrap justify-center px-3 py-2.5 rounded-xl text-xs xl:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                  current && current.id === tab.id
                    ? 'bg-[#0B3553] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-[#FAF8F5]'
                }`}
              >
                <Icon className="w-4 h-4 hidden xl:block" />
                {tab.short}
              </button>
            );
          })}
        </nav>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-6 space-y-6">
        {saveBannerMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-bold flex items-center gap-2 print:hidden">
            <Check className="w-4 h-4 text-emerald-600" />
            {saveBannerMsg}
          </div>
        )}

        {current ? body : (
          <div className="bg-white rounded-3xl border border-[#E6DBC8] p-8 text-center text-sm text-slate-600">
            Your role has no dashboard tabs yet. Ask the owner.
          </div>
        )}
      </div>
    </div>
  );
}
