import { StrictMode, useCallback, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/styles/tokens.css';
import './ui/styles/base.css';
import { AudioManager } from './audio/AudioManager';
import { subscribeSimEvents, useGameStore } from './store/gameStore';
import { AppShell } from './ui/AppShell';
import { WorldEngine } from './world/WorldEngine';

function BootstrapApp() {
  const audioRef = useRef<AudioManager | null>(null);
  const worldRef = useRef<WorldEngine | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const store = useGameStore.getState();

    // 1. Initialize 3-bus Web Audio manager (unlocks on first user gesture)
    const audio = new AudioManager(store.state.settings);
    audioRef.current = audio;

    const unsubAudioSettings = useGameStore.subscribe(
      (s) => s.state.settings,
      (settings) => {
        audio.applySettings(settings);
      },
    );

    const unsubAudioEvents = subscribeSimEvents((events) => {
      audio.handleSimEvents(events);
    });

    // 2. Hydrate persisted save (IndexedDB + offline progress) and start 1 Hz simulation loop
    void store.hydrateFromStorage();
    const stopLoop = store.startRuntimeLoop();

    return () => {
      stopLoop();
      unsubAudioEvents();
      unsubAudioSettings();
      if (worldRef.current) {
        useGameStore.getState().registerWorldBridge(null);
        worldRef.current.dispose();
        worldRef.current = null;
      }
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  const handleCanvasContainerChange = useCallback((el: HTMLDivElement | null) => {
    if (containerRef.current === el) return;
    containerRef.current = el;

    if (worldRef.current) {
      useGameStore.getState().registerWorldBridge(null);
      worldRef.current.dispose();
      worldRef.current = null;
    }

    if (!el) return;

    try {
      const engine = new WorldEngine({
        container: el,
        getState: () => useGameStore.getState().state,
        subscribe: (listener) => useGameStore.subscribe((s) => s.state, listener),
        onPick: (payload) => {
          const store = useGameStore.getState();
          store.setSelectedEntity(payload);
          if (payload.kind !== 'none') {
            audioRef.current?.playSfx('click');
          }
          if (
            (payload.kind === 'building' || payload.kind === 'vessel') &&
            store.activeView !== 'construction'
          ) {
            store.setActiveView('harbor');
          }
        },
        onNightFactorChange: (nightFactor) => {
          audioRef.current?.setDiurnalMood(nightFactor);
        },
      });

      worldRef.current = engine;
      useGameStore.getState().registerWorldBridge(engine);
    } catch {
      // Gracefully keep HUD functional if WebGL context cannot be initialized
      useGameStore.getState().registerWorldBridge(null);
    }
  }, []);

  return <AppShell onCanvasContainerChange={handleCanvasContainerChange} />;
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <BootstrapApp />
    </StrictMode>,
  );
}
