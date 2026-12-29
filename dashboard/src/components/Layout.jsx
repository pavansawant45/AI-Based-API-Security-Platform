import React, { useCallback, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePolling } from '../hooks/usePolling';
import { formatUptime } from '../utils/format';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', end: true },
  { to: '/traffic', label: 'Live Traffic' },
  { to: '/alerts', label: 'Alerts' },
  { to: '/admin', label: 'Admin' },
];

const PAGE_TITLES = {
  '/': 'Security Overview',
  '/traffic': 'Live Traffic Log',
  '/alerts': 'Security Alerts',
  '/admin': 'Admin & System Health',
};

function statusTone(status) {
  if (status === 'connected' || status === 'healthy') return 'ok';
  if (status === 'degraded' || status === 'unhealthy') return 'warn';
  return 'bad';
}

export default function Layout() {
  const { apiKey, signOut } = useAuth();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [system, setSystem] = useState(null);
  const [systemError, setSystemError] = useState('');

  const loadSystem = useCallback(async () => {
    try {
      const data = await apiRequest('/admin/system', { apiKey });
      setSystem(data);
      setSystemError('');
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        signOut();
        return;
      }
      setSystemError(err.message);
      throw err;
    }
  }, [apiKey, signOut]);

  // Poll system status every 15s (backs off automatically on 429)
  const { rateLimited, currentIntervalMs } = usePolling(loadSystem, {
    intervalMs: 15000,
    enabled: Boolean(apiKey),
  });

  const pageTitle = PAGE_TITLES[location.pathname] || 'Dashboard';

  const gatewayStatus = system ? 'healthy' : systemError ? 'unreachable' : 'loading';
  const redisStatus = system?.services?.redis?.status;
  const mongoStatus = system?.services?.mongodb?.status;
  const aiStatus = system?.services?.aiEngine?.status;

  return (
    <div className="app-shell">
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-title">API Security Platform</div>
          <div className="sidebar-brand-sub">Admin Console</div>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn sidebar-signout"
            onClick={signOut}
          >
            Sign Out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen((open) => !open)}
            >
              Menu
            </button>
            <h1 className="topbar-title">{pageTitle}</h1>
          </div>

          <div className="status-strip" aria-label="System health summary">
            <span
              className={`status-pill ${
                gatewayStatus === 'healthy'
                  ? 'ok'
                  : gatewayStatus === 'loading'
                    ? ''
                    : 'bad'
              }`}
              title={system ? `Uptime: ${formatUptime(system.uptimeSeconds)}` : ''}
            >
              <span className="dot" />
              Gateway {system ? `(${formatUptime(system.uptimeSeconds)})` : ''}
            </span>

            <span className={`status-pill ${redisStatus ? statusTone(redisStatus) : ''}`}>
              <span className="dot" />
              Redis: {redisStatus || '…'}
            </span>

            <span className={`status-pill ${mongoStatus ? statusTone(mongoStatus) : ''}`}>
              <span className="dot" />
              MongoDB: {mongoStatus || '…'}
            </span>

            <span
              className={`status-pill ${aiStatus ? statusTone(aiStatus) : ''}`}
              title={
                system?.services?.aiEngine?.error ||
                (system?.services?.aiEngine?.modelLoaded ? 'Model loaded' : '')
              }
            >
              <span className="dot" />
              AI: {aiStatus || '…'}
            </span>
          </div>
        </header>

        <main className="page-content">
          {rateLimited && (
            <div className="banner banner-warn" role="status">
              Admin rate limit reached (HTTP 429). Status polling automatically slowed to every{' '}
              {Math.round(currentIntervalMs / 1000)}s.
            </div>
          )}
          <Outlet context={{ system, refreshSystem: loadSystem }} />
        </main>
      </div>
    </div>
  );
}
