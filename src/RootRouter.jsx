import { lazy, Suspense, useEffect, useState } from 'react';
import App from './App.jsx';

const AdminPortal = lazy(() => import('./admin/AdminPortal.jsx'));
const StaffOperationsPage = lazy(() => import('./pages/StaffOperationsPage.jsx'));
const GuestTrackerPage = lazy(() => import('./pages/GuestTrackerPage.jsx'));

function readCurrentRoute() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const hash = window.location.hash;
  return { path, hash };
}

export default function RootRouter() {
  const [route, setRoute] = useState(readCurrentRoute);

  useEffect(() => {
    const syncRoute = () => setRoute(readCurrentRoute());
    const handleSecretShortcut = (e) => {
      // Hidden Owner Shortcut: Ctrl + Shift + A (or Cmd + Shift + A on Mac) opens Admin Portal
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        window.history.pushState({}, '', '/portal');
        syncRoute();
      }
    };

    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('keydown', handleSecretShortcut);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('keydown', handleSecretShortcut);
    };
  }, []);

  if (route.path === '/portal' || route.hash === '#forts-portal') {
    return (
      <Suspense fallback={<div className="p-12 text-center text-sm">Loading Portal...</div>}>
        <AdminPortal />
      </Suspense>
    );
  }

  if (route.path === '/staff' || route.hash === '#forts-staff') {
    return (
      <Suspense fallback={<div className="p-12 text-center text-sm">Loading Staff Board...</div>}>
        <StaffOperationsPage />
      </Suspense>
    );
  }

  if (route.path === '/track' || route.hash.startsWith('#track')) {
    return (
      <Suspense fallback={<div className="p-12 text-center text-sm">Loading Gate Pass...</div>}>
        <GuestTrackerPage />
      </Suspense>
    );
  }

  return <App />;
}
