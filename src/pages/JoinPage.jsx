import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, UserPlus, Users } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/auth.jsx';
import { useToast } from '../lib/context.jsx';
import { errorText, plural } from '../lib/utils.js';
import { Avatar, Button, Logo, LogoMark, Spinner } from '../components/ui.jsx';
import LoginPage from './LoginPage.jsx';

export default function JoinPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { status, user, refreshBoot, signOut, bootError } = useApp();
  const { toast } = useToast();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [already, setAlready] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    api(`/invites/${encodeURIComponent(token)}`)
      .then((data) => { if (active) setInfo(data); })
      .catch((error) => { if (active) setLoadError(errorText(error, 'This invite link is invalid or has expired.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    if (status === 'authed' && info) {
      refreshBoot().catch(() => {});
    }
  }, [status, info, refreshBoot]);

  const accept = async () => {
    if (joining) return;
    setJoinError('');
    setJoining(true);
    try {
      const result = await api(`/invites/${encodeURIComponent(token)}/accept`, { method: 'POST' });
      await refreshBoot();
      if (result.alreadyMember) {
        setAlready(true);
        toast(`You are already a member of ${result.teamName}.`, 'info');
      } else {
        toast(`You joined ${result.teamName}.`, 'success');
      }
      navigate('/app/alerts', { replace: true });
    } catch (error) {
      setJoinError(errorText(error, 'The invite could not be accepted.'));
    } finally {
      setJoining(false);
    }
  };

  if (loading || status === 'loading') {
    return (
      <div className="auth-page join-page">
        <div className="auth-blobs" aria-hidden="true"><span className="auth-blob blob-one" /><span className="auth-blob blob-two" /></div>
        <div className="join-card glass" role="status" aria-live="polite">
          <LogoMark size={52} variant="color" draw glow label="FlowTeams logo" />
          <Spinner size={22} />
          <p>Checking your invite link…</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="auth-page join-page">
        <div className="auth-blobs" aria-hidden="true"><span className="auth-blob blob-one" /><span className="auth-blob blob-two" /></div>
        <header className="auth-top"><Logo to="/" size={32} /></header>
        <main className="join-wrap">
          <section className="join-card glass">
            <LogoMark size={46} label="FlowTeams logo" />
            <h1>Invite link not available</h1>
            <p>{loadError}</p>
            <Button variant="primary" onClick={() => navigate(status === 'authed' ? '/app/alerts' : '/login')}>
              {status === 'authed' ? 'Open FlowTeams' : 'Go to sign in'}
            </Button>
          </section>
        </main>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="auth-page join-page">
        <div className="auth-blobs" aria-hidden="true"><span className="auth-blob blob-one" /><span className="auth-blob blob-two" /></div>
        <header className="auth-top"><Logo to="/" size={32} /></header>
        <main className="join-wrap">
          <section className="join-card glass" role="alert">
            <LogoMark size={46} label="FlowTeams logo" />
            <h1>We could not load your account</h1>
            <p>{bootError || 'Cannot reach FlowTeams. Check your connection and try again.'}</p>
            <Button variant="primary" onClick={() => refreshBoot()}>Try again</Button>
          </section>
        </main>
      </div>
    );
  }

  if (status === 'guest') {
    return <LoginPage joinToken={token} joinInfo={info} />;
  }

  return (
    <div className="auth-page join-page">
      <div className="auth-blobs" aria-hidden="true">
        <span className="auth-blob blob-one" /><span className="auth-blob blob-two" /><span className="auth-blob blob-three" />
      </div>
      <header className="auth-top"><Logo to="/" size={32} /></header>
      <main className="join-wrap">
        <section className="join-card glass" aria-labelledby="join-title">
          <span className="join-icon"><UserPlus size={24} aria-hidden="true" /></span>
          <p className="auth-eyebrow">Team invite</p>
          <h1 id="join-title">Join {info?.teamName}</h1>
          <p className="join-copy">
            You were invited to join this team as a Member. You will see its public channels and any private channels you are added to.
          </p>
          <div className="join-meta">
            <span><Users size={15} aria-hidden="true" /> {plural(info?.memberCount || 0, 'member')}</span>
          </div>
          <div className="join-account">
            <Avatar name={user?.name || ''} size="sm" />
            <span>Signed in as <strong>{user?.email}</strong></span>
            <button
              type="button"
              className="link-btn"
              onClick={async () => { await signOut(); navigate('/login', { replace: true }); }}
            >
              Not you?
            </button>
          </div>
          {joinError && <div className="form-error" role="alert"><span>{joinError}</span></div>}
          <Button variant="primary" size="lg" loading={joining} onClick={accept} iconRight={!joining ? ArrowRight : undefined}>
            {already ? 'Open FlowTeams' : `Join ${info?.teamName || 'team'}`}
          </Button>
          <Link to="/app/alerts" className="join-skip">Not now — take me to FlowTeams</Link>
        </section>
      </main>
    </div>
  );
}
