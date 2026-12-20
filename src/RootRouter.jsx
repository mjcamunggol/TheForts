import { lazy, Suspense, useEffect, useState } from 'react';
import App from './App.jsx';

const AdminPortal = lazy(() => import('./admin/AdminPortal.jsx'));
const GuestTrackerPage = lazy(() => import('./pages/GuestTrackerPage.jsx'));

const INTERNAL_PATHS = new Set(['/', '/track', '/portal', '/staff']);

function readCurrentRoute() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const hash = window.location.hash;
  return { path, hash };
}

function RouteFallback({ label }) {
  return (
    <div className="min-h-screen bg-white text-[#102E46] flex items-center justify-center p-6">
      <p role="status" className="text-sm text-[#102E46]/80">
        {label}
      </p>
    </div>
  );
}

export default function RootRouter() {
  const [route, setRoute] = useState(readCurrentRoute);

  useEffect(() => {
    const syncRoute = () => setRoute(readCurrentRoute());
    const handleSecretShortcut = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        window.history.pushState({}, '', '/portal');
        syncRoute();
      }
    };

    const handleInternalLinks = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
      const rawHref = anchor.getAttribute('href') || '';
      if (!rawHref.startsWith('/')) return;
      const url = new URL(anchor.href, window.location.origin);
      const nextPath = url.pathname.replace(/\/+$/, '') || '/';
      const curPath = window.location.pathname.replace(/\/+$/, '') || '/';
      if (!INTERNAL_PATHS.has(nextPath)) return;
      if (nextPath === curPath && url.search === window.location.search && url.hash) return;
      e.preventDefault();
      window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
      syncRoute();
      if (!url.hash) window.scrollTo({ top: 0, behavior: 'auto' });
    };

    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('keydown', handleSecretShortcut);
    document.addEventListener('click', handleInternalLinks);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('keydown', handleSecretShortcut);
      document.removeEventListener('click', handleInternalLinks);
    };
  }, []);

  const isStaff = route.path === '/staff' || route.hash === '#forts-staff';
  if (isStaff) window.history.replaceState({}, '', '/portal');

  if (route.path === '/portal' || route.hash === '#forts-portal' || isStaff) {
    return (
      <Suspense fallback={<RouteFallback label="Loading Staff Portal…" />}>
        <AdminPortal />
      </Suspense>
    );
  }

  if (route.path === '/track' || route.hash.startsWith('#track')) {
    return (
      <Suspense fallback={<RouteFallback label="Loading Gate Pass & Tracker…" />}>
        <GuestTrackerPage />
      </Suspense>
    );
  }

  return <App />;
}
