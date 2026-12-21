import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { prefersReducedMotion } from '../lib/utils.js';

const START_DELAY = 300;

function parseWords(text) {
  const tokens = [];
  let inHighlight = false;
  let index = 0;
  for (const raw of String(text || '').split(/\s+/).filter(Boolean)) {
    let token = raw;
    let hi = false;
    if (token.startsWith('[')) {
      inHighlight = true;
      hi = true;
      token = token.slice(1);
    }
    if (inHighlight) hi = true;
    if (token.endsWith(']')) {
      token = token.slice(0, -1);
    }
    tokens.push({ text: token, hi, i: index });
    index += 1;
    if (raw.endsWith(']')) inHighlight = false;
  }
  return tokens;
}

const RAW_SCENES = [
  {
    key: 'question',
    theme: 'dark',
    ms: 3800,
    dim: true,
    size: 'fta-mid',
    text: "Don't have a [Microsoft 365] [license] for workflows?",
    caption: "Don't have a Microsoft 365 license for workflows?",
  },
  {
    key: 'worry',
    theme: 'dark',
    ms: 2300,
    size: 'fta-big',
    text: "Don't worry.",
    caption: "Don't worry.",
  },
  {
    key: 'brand',
    theme: 'light',
    ms: 3400,
    logo: true,
    name: 'FlowTeams',
    caption: 'FlowTeams',
  },
  {
    key: 'free',
    theme: 'light',
    ms: 4200,
    size: 'fta-big fta-grad',
    text: 'Free.',
    sub: 'Workflow alerts, right inside FlowTeams.',
    subDelay: 500,
    caption: 'Free. Workflow alerts, right inside FlowTeams.',
  },
  {
    key: 'demo',
    theme: 'gray',
    ms: 6200,
    size: 'fta-mid',
    text: 'Just add a webhook.',
    demo: true,
    caption: 'Just add a webhook. POST /webhook sends “Deploy finished” to FlowTeams.',
  },
  {
    key: 'closing',
    theme: 'dark',
    ms: 4500,
    logo: true,
    logoSmall: true,
    size: 'fta-big fta-closing-title',
    text: 'FlowTeams.',
    sub: 'Free workflow alerts for your team.',
    subDelay: 600,
    caption: 'FlowTeams. Free workflow alerts for your team.',
  },
];

const SCENES = RAW_SCENES.map((scene) => ({
  ...scene,
  tokens: scene.text ? parseWords(scene.text) : null,
  nameTokens: scene.name ? parseWords(scene.name) : null,
  subTokens: scene.sub ? parseWords(scene.sub) : null,
}));

const TOTAL = SCENES.reduce((sum, scene) => sum + scene.ms, 0);
const LAST_SCENE = SCENES.length - 1;
const STORY_LABEL = "Silent animated FlowTeams story. Don't have a Microsoft 365 license for workflows? Don't worry. FlowTeams. Free. Workflow alerts, right inside FlowTeams. Just add a webhook. FlowTeams. Free workflow alerts for your team.";

function sceneAt(elapsed) {
  let cursor = START_DELAY;
  if (elapsed < cursor) return -1;
  for (let i = 0; i < SCENES.length; i += 1) {
    if (elapsed < cursor + SCENES[i].ms) return i;
    cursor += SCENES[i].ms;
  }
  return LAST_SCENE;
}

function Words({ tokens, className = '' }) {
  if (!tokens) return null;
  return (
    <span className={className}>
      {tokens.map((token, i) => (
        <React.Fragment key={`${token.text}-${i}`}>
          {i > 0 ? ' ' : ''}
          <span
            className={`fta-w${token.hi ? ' fta-w-hi' : ''}`}
            style={{ '--i': token.i }}
          >
            {token.text}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}

function AdLogo({ small = false }) {
  return (
    <span className={`fta-logo${small ? ' fta-logo-sm' : ''}`} aria-hidden="true">
      <svg className="fta-logo-svg" viewBox="0 0 100 100">
        <path
          className="fta-logo-path"
          d="M18 30h34a14 14 0 0 1 0 28H34a14 14 0 0 0 0 28h48"
        />
      </svg>
    </span>
  );
}

export default function LoginAd() {
  const frameRef = useRef(null);
  const progRef = useRef(null);
  const phaseRef = useRef('paused');
  const sceneRef = useRef(-1);
  const timeRef = useRef(0);
  const rafRef = useRef(0);
  const lastTsRef = useRef(null);

  const [sceneIndex, setSceneIndex] = useState(-1);
  const [phase, setPhase] = useState('paused');
  const [reduced, setReduced] = useState(() => prefersReducedMotion());
  const [ready, setReady] = useState(false);
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(() => (typeof document === 'undefined' ? true : !document.hidden));
  const [userPaused, setUserPaused] = useState(false);
  const [playToken, setPlayToken] = useState(0);

  const setProgress = useCallback((value) => {
    if (progRef.current) {
      progRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, value))})`;
    }
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    lastTsRef.current = null;
  }, []);

  // Let the login form become interactive before the ad starts.
  useEffect(() => {
    let idleId = 0;
    let timeoutId = 0;
    const start = () => setReady(true);
    if (typeof window === 'undefined') return undefined;
    if ('requestIdleCallback' in window) {
      idleId = window.requestIdleCallback(start, { timeout: 300 });
    } else {
      timeoutId = window.setTimeout(start, 0);
    }
    return () => {
      if (idleId) window.cancelIdleCallback?.(idleId);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  // Pause when the player is off-screen.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      setInView(Boolean(entry && entry.isIntersecting));
    }, { threshold: 0.2 });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  // Pause when the tab is hidden.
  useEffect(() => {
    const onVisibility = () => setTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Follow the system reduced-motion setting.
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return undefined;
    const onChange = (event) => setReduced(event.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  const shouldRun = ready && inView && tabVisible && !userPaused && !reduced;

  useEffect(() => {
    if (reduced) {
      stopLoop();
      timeRef.current = TOTAL;
      if (sceneRef.current !== LAST_SCENE) {
        sceneRef.current = LAST_SCENE;
        setSceneIndex(LAST_SCENE);
      }
      if (phaseRef.current !== 'ended') {
        phaseRef.current = 'ended';
        setPhase('ended');
      }
      setProgress(1);
      return undefined;
    }

    if (!shouldRun || phaseRef.current === 'ended') {
      stopLoop();
      if (phaseRef.current === 'playing') {
        phaseRef.current = 'paused';
        setPhase('paused');
      }
      return undefined;
    }

    stopLoop();
    phaseRef.current = 'playing';
    setPhase('playing');
    lastTsRef.current = null;

    const tick = (now) => {
      if (phaseRef.current !== 'playing') return;
      if (lastTsRef.current == null) lastTsRef.current = now;
      const delta = Math.max(0, now - lastTsRef.current);
      lastTsRef.current = now;
      timeRef.current = Math.min(TOTAL, timeRef.current + delta);
      setProgress(timeRef.current / TOTAL);

      if (timeRef.current >= TOTAL) {
        if (sceneRef.current !== LAST_SCENE) {
          sceneRef.current = LAST_SCENE;
          setSceneIndex(LAST_SCENE);
        }
        phaseRef.current = 'ended';
        setPhase('ended');
        rafRef.current = 0;
        return;
      }

      const next = sceneAt(timeRef.current);
      if (next !== sceneRef.current) {
        sceneRef.current = next;
        setSceneIndex(next);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => stopLoop();
  }, [shouldRun, reduced, playToken, setProgress, stopLoop]);

  const replay = useCallback(() => {
    if (reduced) {
      stopLoop();
      timeRef.current = TOTAL;
      sceneRef.current = LAST_SCENE;
      phaseRef.current = 'ended';
      setSceneIndex(LAST_SCENE);
      setPhase('ended');
      setProgress(1);
      return;
    }
    stopLoop();
    timeRef.current = 0;
    sceneRef.current = -1;
    lastTsRef.current = null;
    phaseRef.current = 'paused';
    setSceneIndex(-1);
    setPhase('paused');
    setUserPaused(false);
    setProgress(0);
    setPlayToken((value) => value + 1);
  }, [reduced, setProgress, stopLoop]);

  const togglePlay = useCallback(() => {
    if (reduced) return;
    if (phaseRef.current === 'ended') {
      replay();
      return;
    }
    if (phaseRef.current === 'playing') {
      setUserPaused(true);
      return;
    }
    setUserPaused(false);
  }, [reduced, replay]);

  const activeIndex = sceneIndex >= 0 ? sceneIndex : -1;
  const stageTheme = activeIndex >= 0 ? SCENES[activeIndex].theme : 'dark';
  const playing = phase === 'playing';
  const ended = phase === 'ended';
  const caption = reduced || ended
    ? SCENES[LAST_SCENE].caption
    : SCENES[Math.max(0, activeIndex)].caption;

  return (
    <section
      ref={frameRef}
      className={`fta-frame${reduced ? ' fta-reduced' : ''}${phase === 'paused' ? ' fta-paused' : ''}${ended ? ' fta-ended' : ''}`}
      role="region"
      aria-roledescription="video"
      aria-label={STORY_LABEL}
      data-fta-phase={phase}
      data-fta-scene={sceneIndex}
    >
      <div className="fta-stage" data-fta-theme={stageTheme}>
        <div className="fta-prog" aria-hidden="true">
          <span ref={progRef} className="fta-prog-fill" />
        </div>

        {SCENES.map((scene, idx) => {
          const isOn = activeIndex === idx;
          return (
            <div
              key={scene.key}
              className={`fta-scene${isOn ? ' fta-on' : ''}${scene.dim ? ' fta-scene-dim' : ''}`}
              aria-hidden={!isOn}
            >
              {scene.logo && <AdLogo small={scene.logoSmall} />}
              {scene.nameTokens && (
                <p className="fta-name" style={{ '--d': '0ms' }}>
                  <Words tokens={scene.nameTokens} />
                </p>
              )}
              {scene.tokens && (
                <p className={`fta-title ${scene.size || ''}`}>
                  <Words tokens={scene.tokens} />
                </p>
              )}
              {scene.subTokens && (
                <p className="fta-sub" style={{ '--d': `${scene.subDelay || 0}ms` }}>
                  <Words tokens={scene.subTokens} />
                </p>
              )}
              {scene.demo && (
                <div className="fta-demo">
                  <span className="fta-node">POST /webhook</span>
                  <span className="fta-link" aria-hidden="true"><i className="fta-link-flow" /></span>
                  <span className="fta-card">
                    <span className="fta-dot" aria-hidden="true" />
                    <span className="fta-card-copy">
                      <b className="fta-card-title">Deploy finished</b>
                      <small className="fta-card-sub">FlowTeams · now</small>
                    </span>
                  </span>
                </div>
              )}
            </div>
          );
        })}

        <div className="fta-controls">
          <button
            type="button"
            className="fta-ctrl fta-pause"
            onClick={togglePlay}
            disabled={reduced}
            aria-label={reduced ? 'Pause and play are off with reduced motion' : playing ? 'Pause story' : 'Play story'}
            title={reduced ? 'Animations are off with reduced motion' : playing ? 'Pause' : 'Play'}
          >
            {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          </button>
          <p className="fta-caption" aria-live="off" data-testid="login-ad-caption">{caption}</p>
          <button
            type="button"
            className="fta-replay"
            onClick={replay}
            aria-label="Replay story from the start"
            title="Replay"
          >
            <RotateCcw size={15} aria-hidden="true" />
            <span>Replay</span>
          </button>
        </div>
      </div>
    </section>
  );
}
