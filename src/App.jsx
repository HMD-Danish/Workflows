import React from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useApp } from './lib/auth.jsx';
import { Button, Logo, LogoMark, Spinner } from './components/ui.jsx';
import PcOnlyNotice from './components/PcOnlyNotice.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ResetPasswordPage from './pages/ResetPasswordPage.jsx';
import JoinPage from './pages/JoinPage.jsx';
import Workspace from './pages/Workspace.jsx';

function AppSplash() {
  return (
    <div className="app-splash" role="status" aria-live="polite">
      <div className="auth-blobs" aria-hidden="true">
        <span className="auth-blob blob-one" /><span className="auth-blob blob-two" /><span className="auth-blob blob-three" />
      </div>
      <div className="app-splash-inner">
        <LogoMark size={56} variant="color" draw glow />
        <p className="app-splash-name">FlowTeams</p>
        <span className="app-splash-loading"><Spinner size={17} /> Opening your channels…</span>
      </div>
    </div>
  );
}

function BootError({ message, onRetry }) {
  return (
    <div className="app-splash">
      <div className="auth-blobs" aria-hidden="true">
        <span className="auth-blob blob-one" /><span className="auth-blob blob-two" /><span className="auth-blob blob-three" />
      </div>
      <div className="join-card glass" role="alert">
        <LogoMark size={48} label="FlowTeams logo" />
        <h1>We could not open FlowTeams</h1>
        <p>{message || 'Cannot reach FlowTeams. Check your connection and try again.'}</p>
        <Button variant="primary" onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}

function RequireAuth({ children }) {
  const { status, bootError, refreshBoot } = useApp();
  const location = useLocation();
  if (status === 'loading') return <AppSplash />;
  if (status === 'error') return <BootError message={bootError} onRetry={() => refreshBoot()} />;
  if (status === 'guest') {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}

function RootRedirect() {
  const { status, bootError, refreshBoot } = useApp();
  if (status === 'loading') return <AppSplash />;
  if (status === 'error') return <BootError message={bootError} onRetry={() => refreshBoot()} />;
  if (status === 'guest') return <Navigate to="/login" replace />;
  return <Navigate to="/app/alerts" replace />;
}

export default function App() {
  return (
    <>
      <div className="desktop-only-app">
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/join/:token" element={<JoinPage />} />
          <Route path="/app/*" element={<RequireAuth><Workspace /></RequireAuth>} />
          <Route path="*" element={<RootRedirect />} />
        </Routes>
      </div>
      <PcOnlyNotice />
    </>
  );
}
