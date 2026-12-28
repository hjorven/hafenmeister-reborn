import { useCallback, useEffect, useRef, useState } from 'react';
import { getAvailableSlotsForBuilding } from '../sim/gridGraph';
import { subscribeSimEvents, useGameStore } from '../store/gameStore';
import type { GameViewId, ThroughputLink } from '../types/state';
import { detectBrowserLocale, getDayPhaseKey, translate } from '../i18n';
import { BlueprintDock } from './components/BlueprintDock';
import { BottomGameDock, type TutorialUiStep } from './components/BottomGameDock';
import { FloatingHudBar } from './components/FloatingHudBar';
import { CloseIcon } from './components/Icons';
import { ManagerSkillDock } from './components/ManagerSkillDock';
import { ToastBanner, type ToastItem } from './components/ToastBanner';
import { TutorialOverlay } from './components/TutorialOverlay';
import { BuildingInspector } from './inspectors/BuildingInspector';
import { SlotInspector } from './inspectors/SlotInspector';
import { VesselInspector } from './inspectors/VesselInspector';
import { OfflineModal } from './modals/OfflineModal';
import { SettingsModal } from './modals/SettingsModal';
import { isHelpSeen, markHelpSeen, resetSeenHelp, type HelpViewKey } from './utils/helpStorage';
import { formatEventToast } from './utils/toastFormatter';
import { EconomyView } from './views/EconomyView';
import { LogisticsView } from './views/LogisticsView';
import { ManagementView } from './views/ManagementView';
import { WorldMapView } from './views/WorldMapView';
import shellStyles from './styles/shell.module.css';

interface AppShellProps {
  onCanvasContainerChange?: (el: HTMLDivElement | null) => void;
}

const SPEED_CYCLE: Record<0 | 1 | 2 | 4, 0 | 1 | 2 | 4> = {
  1: 2,
  2: 4,
  4: 0,
  0: 1,
};

export function AppShell({ onCanvasContainerChange }: AppShellProps) {
  const state = useGameStore((s) => s.state);
  const activeView = useGameStore((s) => s.activeView);
  const selectedEntity = useGameStore((s) => s.selectedEntity);
  const placementDefId = useGameStore((s) => s.placementDefId);
  const buyMode = useGameStore((s) => s.buyMode);
  const offlineSummary = useGameStore((s) => s.offlineSummary);
  const worldBridge = useGameStore((s) => s.worldBridge);
  const hydrated = useGameStore((s) => s.hydrated);

  const dispatch = useGameStore((s) => s.dispatch);
  const setActiveView = useGameStore((s) => s.setActiveView);
  const setSelectedEntity = useGameStore((s) => s.setSelectedEntity);
  const setPlacementDefId = useGameStore((s) => s.setPlacementDefId);
  const setBuyMode = useGameStore((s) => s.setBuyMode);
  const dismissOfflineSummary = useGameStore((s) => s.dismissOfflineSummary);
  const exportToString = useGameStore((s) => s.exportToString);
  const importFromString = useGameStore((s) => s.importFromString);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cameraTipDone, setCameraTipDone] = useState(false);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [selectedBuildSlotId, setSelectedBuildSlotId] = useState<string | null>(null);
  const [openHelpViews, setOpenHelpViews] = useState<Record<HelpViewKey, boolean>>(() => ({
    economy: !isHelpSeen('economy'),
    logistics: !isHelpSeen('logistics'),
    management: !isHelpSeen('management'),
    world: !isHelpSeen('world'),
    construction: !isHelpSeen('construction'),
  }));

  const handleDismissHelp = useCallback((view: HelpViewKey) => {
    markHelpSeen(view);
    setOpenHelpViews((prev) => ({ ...prev, [view]: false }));
  }, []);

  const handleToggleHelp = useCallback((view: HelpViewKey) => {
    setOpenHelpViews((prev) => {
      const nextOpen = !prev[view];
      if (!nextOpen) {
        markHelpSeen(view);
      }
      return { ...prev, [view]: nextOpen };
    });
  }, []);

  const localeBootSynced = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const lastFocusedTutorialStep = useRef<number>(-1);
  const prevTutorialStep = useRef<number>(0);

  const locale = state.settings.locale;
  const port = state.ports.nordhafen;
  const ob = state.onboarding;

  // Derive crisp 5-step interactive tutorial progression:
  // 0 = Prioritize First Boat, 1 = Upgrade Pier, 2 = Build First Facility, 3 = Camera Tip, 4 = Hire Lukas / Free Play, 5 = Complete
  let tutorialStep: TutorialUiStep = 5;
  if (ob.step < 5) {
    if (!ob.dockedFirstPriority) {
      tutorialStep = 0;
    } else if (!ob.upgradedFirstBuilding) {
      tutorialStep = 1;
    } else if (!ob.builtSecondBuilding) {
      tutorialStep = 2;
    } else if (!cameraTipDone) {
      tutorialStep = 3;
    } else if (!ob.hiredFirstManager) {
      tutorialStep = 4;
    } else {
      tutorialStep = 5;
    }
  }

  // Reset local camera tip gate if player starts a fresh new game
  useEffect(() => {
    if (ob.step === 0 && !ob.builtSecondBuilding) {
      setCameraTipDone(false);
      lastFocusedTutorialStep.current = -1;
    }
  }, [ob.step, ob.builtSecondBuilding]);

  const showToastMessage = useCallback((message: string, tone: ToastItem['tone'] = 'gold') => {
    setToast({ id: Date.now(), message, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  // Celebrate tutorial completion once
  useEffect(() => {
    if (prevTutorialStep.current < 5 && tutorialStep === 5) {
      showToastMessage(translate(locale, 'toast.tutorialDone'), 'gold');
    }
    prevTutorialStep.current = tutorialStep;
  }, [tutorialStep, locale, showToastMessage]);

  // Apply browser locale on a truly brand-new session
  useEffect(() => {
    if (!hydrated || localeBootSynced.current) return;
    localeBootSynced.current = true;
    if (state.simClockSec === 0 && state.telemetry.totalPlayTimeSec === 0) {
      const detected = detectBrowserLocale();
      if (detected !== state.settings.locale) {
        dispatch({ type: 'UPDATE_SETTINGS', patch: { locale: detected } });
      }
    }
  }, [hydrated, state.simClockSec, state.telemetry.totalPlayTimeSec, state.settings.locale, dispatch]);

  // Sync Crisp Daylight Paper (default) / Night Bridge theme, lang, reduced-motion, colorblind
  useEffect(() => {
    const root = document.documentElement;
    root.lang = state.settings.locale;

    const phase = getDayPhaseKey(state.dayTimeSec);
    const resolvedTheme: 'daylight' | 'night' =
      state.settings.theme === 'auto'
        ? phase === 'night'
          ? 'night'
          : 'daylight'
        : state.settings.theme;

    root.dataset.theme = resolvedTheme;
    root.dataset.colorblind = state.settings.colorblindMode;
    root.dataset.reducedMotion = state.settings.reducedMotion ? 'true' : 'false';
  }, [
    state.settings.locale,
    state.settings.theme,
    state.settings.colorblindMode,
    state.settings.reducedMotion,
    state.dayTimeSec,
  ]);

  // Drive 3D Golden Spotlight Ring & Camera Focus automatically for each tutorial step!
  useEffect(() => {
    if (!worldBridge) return;

    if (tutorialStep === 0) {
      const vessels = Object.values(port.vessels);
      const target =
        vessels.find((v) => !v.priority && v.phase !== 'departing') ?? vessels[0] ?? null;
      if (target) {
        worldBridge.setTutorialHighlight('vessel', target.id);
        if (lastFocusedTutorialStep.current !== 0) {
          lastFocusedTutorialStep.current = 0;
          worldBridge.focusVessel(target.id);
        }
      } else {
        worldBridge.setTutorialHighlight('none', null);
      }
    } else if (tutorialStep === 1) {
      const pier =
        Object.values(port.buildings).find((b) => b.defId === 'timber_pier') ??
        Object.values(port.buildings)[0] ??
        null;
      if (pier) {
        worldBridge.setTutorialHighlight('building', pier.id);
        if (lastFocusedTutorialStep.current !== 1) {
          lastFocusedTutorialStep.current = 1;
          worldBridge.focusSlot(pier.slotId);
        }
      } else {
        worldBridge.setTutorialHighlight('none', null);
      }
    } else if (tutorialStep === 2) {
      if (activeView === 'construction' && placementDefId) {
        const openSlots = getAvailableSlotsForBuilding(port, placementDefId);
        const slotId = selectedBuildSlotId ?? openSlots[0]?.id ?? null;
        worldBridge.setTutorialHighlight(slotId ? 'slot' : 'none', slotId);
      } else {
        worldBridge.setTutorialHighlight('none', null);
      }
      lastFocusedTutorialStep.current = 2;
    } else {
      worldBridge.setTutorialHighlight('none', null);
      lastFocusedTutorialStep.current = tutorialStep;
    }
  }, [
    worldBridge,
    tutorialStep,
    port.vessels,
    port.buildings,
    activeView,
    placementDefId,
    selectedBuildSlotId,
    port,
  ]);

  // Single-banner localized toast from discrete simulation events
  useEffect(() => {
    return subscribeSimEvents((events) => {
      const currentState = useGameStore.getState().state;
      for (const ev of events) {
        const nextToast = formatEventToast(ev, currentState.settings.locale, currentState);
        if (nextToast) {
          showToastMessage(nextToast.message, nextToast.tone);
          break;
        }
      }
    });
  }, [showToastMessage]);

  // When a slot is tapped in 3D during Build mode, preview placement right there
  useEffect(() => {
    if (activeView === 'construction' && placementDefId && selectedEntity.kind === 'slot' && selectedEntity.id) {
      const valid = getAvailableSlotsForBuilding(port, placementDefId);
      if (valid.some((s) => s.id === selectedEntity.id)) {
        setSelectedBuildSlotId(selectedEntity.id);
        worldBridge?.setPlacementGhost(placementDefId, selectedEntity.id);
      }
    }
  }, [activeView, placementDefId, selectedEntity, port, worldBridge]);

  const handleSelectView = useCallback(
    (view: GameViewId) => {
      setActiveView(view);
      if (view !== 'construction') {
        setPlacementDefId(null);
        setSelectedBuildSlotId(null);
      }
      if (view !== 'harbor') {
        setSelectedEntity({ kind: 'none', id: null });
      }
    },
    [setActiveView, setPlacementDefId, setSelectedEntity],
  );

  const handleCloseAllOverlays = useCallback(() => {
    if (activeView !== 'harbor') {
      handleSelectView('harbor');
    } else if (selectedEntity.kind !== 'none') {
      setSelectedEntity({ kind: 'none', id: null });
    }
  }, [activeView, selectedEntity.kind, handleSelectView, setSelectedEntity]);

  const handleCycleSpeed = useCallback(() => {
    const cur = useGameStore.getState().state.speed;
    dispatch({ type: 'SET_SPEED', speed: SPEED_CYCLE[cur] });
  }, [dispatch]);

  const handleFocusLink = useCallback(
    (link: ThroughputLink) => {
      setActiveView('harbor');
      worldBridge?.focusBottleneck(link);
    },
    [setActiveView, worldBridge],
  );

  const handleFocusVessel = useCallback(
    (vesselId: string) => {
      setSelectedEntity({ kind: 'vessel', id: vesselId });
      setActiveView('harbor');
      worldBridge?.focusVessel(vesselId);
    },
    [setSelectedEntity, setActiveView, worldBridge],
  );

  const handleSelectBuilding = useCallback(
    (buildingId: string, slotId: string) => {
      setSelectedEntity({ kind: 'building', id: buildingId });
      setActiveView('harbor');
      worldBridge?.focusSlot(slotId);
    },
    [setSelectedEntity, setActiveView, worldBridge],
  );

  const handleSelectEmptySlot = useCallback(
    (slotId: string) => {
      setSelectedEntity({ kind: 'slot', id: slotId });
      setActiveView('harbor');
      worldBridge?.focusSlot(slotId);
    },
    [setSelectedEntity, setActiveView, worldBridge],
  );

  const handleSelectBlueprint = useCallback(
    (defId: string | null) => {
      setPlacementDefId(defId);
      if (!defId) {
        setSelectedBuildSlotId(null);
        worldBridge?.setPlacementGhost(null, null);
        return;
      }
      const openSlots = getAvailableSlotsForBuilding(useGameStore.getState().state.ports.nordhafen, defId);
      const firstSlot = openSlots[0]?.id ?? null;
      setSelectedBuildSlotId(firstSlot);
      worldBridge?.setPlacementGhost(defId, firstSlot);
      if (firstSlot) {
        worldBridge?.focusSlot(firstSlot);
      }
    },
    [setPlacementDefId, worldBridge],
  );

  const handleSelectBuildSlot = useCallback(
    (slotId: string) => {
      setSelectedBuildSlotId(slotId);
      if (placementDefId) {
        worldBridge?.setPlacementGhost(placementDefId, slotId);
      }
      worldBridge?.focusSlot(slotId);
    },
    [placementDefId, worldBridge],
  );

  const handleConfirmBuild = useCallback(
    (defId: string, slotId: string) => {
      const res = dispatch({ type: 'BUILD_STRUCTURE', defId, slotId });
      if (res.ok) {
        setSelectedBuildSlotId(null);
        setActiveView('harbor');
      }
    },
    [dispatch, setActiveView],
  );

  // Tutorial quick-select helpers
  const handleTutorialSelectBoat = useCallback(() => {
    const vessels = Object.values(useGameStore.getState().state.ports.nordhafen.vessels);
    const target = vessels.find((v) => !v.priority && v.phase !== 'departing') ?? vessels[0];
    if (target) {
      handleFocusVessel(target.id);
    }
  }, [handleFocusVessel]);

  const handleTutorialSelectPier = useCallback(() => {
    const buildings = Object.values(useGameStore.getState().state.ports.nordhafen.buildings);
    const pier = buildings.find((b) => b.defId === 'timber_pier') ?? buildings[0];
    if (pier) {
      handleSelectBuilding(pier.id, pier.slotId);
    }
  }, [handleSelectBuilding]);

  // Clean Esc / Space / R desktop keyboard convenience
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen || offlineSummary !== null) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        e.preventDefault();
        handleCloseAllOverlays();
      } else if (e.key === ' ') {
        e.preventDefault();
        const curSpeed = useGameStore.getState().state.speed;
        dispatch({ type: 'SET_SPEED', speed: curSpeed === 0 ? 1 : 0 });
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        worldBridge?.resetCamera();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, offlineSummary, dispatch, worldBridge, handleCloseAllOverlays]);

  const getPerfStats = useCallback(() => worldBridge?.getPerfStats() ?? null, [worldBridge]);

  // Resolve active secondary sheet modal (Team / Money / Ships / Goals)
  let sheetTitle: string | null = null;
  let sheetHelpKey: HelpViewKey | null = null;
  let sheetContent: React.ReactNode = null;

  if (activeView === 'management') {
    sheetTitle = translate(locale, 'mgmt.title');
    sheetHelpKey = 'management';
    sheetContent = (
      <ManagementView
        state={state}
        showHelp={openHelpViews.management}
        onDismissHelp={() => handleDismissHelp('management')}
        onHireManager={(managerId) => {
          const res = dispatch({ type: 'HIRE_MANAGER', managerId });
          if (res.ok && tutorialStep === 4) {
            setActiveView('harbor');
          }
        }}
        onUpgradeManager={(managerId) => dispatch({ type: 'UPGRADE_MANAGER', managerId })}
        onActivateSkill={(managerId) => dispatch({ type: 'ACTIVATE_MANAGER_SKILL', managerId })}
        onSetShiftPolicy={(policy) => dispatch({ type: 'SET_SHIFT_POLICY', policy })}
      />
    );
  } else if (activeView === 'economy') {
    sheetTitle = translate(locale, 'econ.title');
    sheetHelpKey = 'economy';
    sheetContent = (
      <EconomyView
        state={state}
        showHelp={openHelpViews.economy}
        onDismissHelp={() => handleDismissHelp('economy')}
        onUnlockProcessing={() => dispatch({ type: 'UNLOCK_PROCESSING' })}
        onAcceptContract={(contractId) => dispatch({ type: 'ACCEPT_CONTRACT', contractId })}
        onClaimBridgeGrant={() => dispatch({ type: 'CLAIM_BRIDGE_GRANT' })}
      />
    );
  } else if (activeView === 'logistics') {
    sheetTitle = translate(locale, 'log.title');
    sheetHelpKey = 'logistics';
    sheetContent = (
      <LogisticsView
        state={state}
        showHelp={openHelpViews.logistics}
        onDismissHelp={() => handleDismissHelp('logistics')}
        onFocusLink={handleFocusLink}
        onFocusVessel={handleFocusVessel}
        onPrioritizeVessel={(vesselId) => dispatch({ type: 'PRIORITIZE_VESSEL', vesselId })}
        onSelectBuilding={handleSelectBuilding}
        onSelectEmptySlot={handleSelectEmptySlot}
      />
    );
  } else if (activeView === 'world') {
    sheetTitle = translate(locale, 'world.title');
    sheetHelpKey = 'world';
    sheetContent = (
      <WorldMapView
        state={state}
        showHelp={openHelpViews.world}
        onDismissHelp={() => handleDismissHelp('world')}
      />
    );
  }

  // Resolve compact bottom inspector (Harbor view only)
  const selectedBuilding =
    activeView === 'harbor' && selectedEntity.kind === 'building' && selectedEntity.id
      ? port.buildings[selectedEntity.id] ?? null
      : null;
  const selectedVessel =
    activeView === 'harbor' && selectedEntity.kind === 'vessel' && selectedEntity.id
      ? port.vessels[selectedEntity.id] ?? null
      : null;
  const selectedEmptySlotId =
    activeView === 'harbor' && selectedEntity.kind === 'slot' && selectedEntity.id
      ? selectedEntity.id
      : null;

  const hasInspectorOpen = Boolean(selectedBuilding || selectedVessel || selectedEmptySlotId);
  const isBuildOpen = activeView === 'construction';
  const dockVisible = tutorialStep >= 2;
  const isSheetOpen = Boolean(sheetTitle && sheetContent);

  const hasContractOffer = port.contracts.some((c) => c.status === 'offered');
  const hasStage2Ready = port.stage2ReadyNotified;

  return (
    <div className={shellStyles.shellRoot}>
      {/* Full-bleed 3D Harbor WebGL Canvas */}
      <div
        ref={onCanvasContainerChange}
        className={shellStyles.canvasHost}
        aria-label="3D Harbor Viewport"
      />

      {/* Minimal Floating Top HUD Pills (88-92% Open 3D Harbor!) */}
      <div className={shellStyles.hudLayer}>
        <FloatingHudBar
          state={state}
          tutorialFinished={tutorialStep >= 5}
          onTapCashPill={() => {
            if (tutorialStep >= 5) {
              handleSelectView(activeView === 'economy' ? 'harbor' : 'economy');
            }
          }}
          onCycleSpeed={handleCycleSpeed}
          onOpenSettings={() => setSettingsOpen(true)}
          onFocusBottleneck={handleFocusLink}
        />
      </div>

      {/* Floating Circular Manager Skill Buttons (Bottom-Right, only when hired & no sheet blocking) */}
      {!isBuildOpen && !isSheetOpen && (
        <ManagerSkillDock
          state={state}
          onActivateSkill={(managerId) => dispatch({ type: 'ACTIVATE_MANAGER_SKILL', managerId })}
        />
      )}

      {/* Compact Bottom Inspector Card (Leaves 70%+ 3D Harbor Open!) */}
      {hasInspectorOpen && (
        <div
          className={`${shellStyles.bottomOverlayAnchor} ${
            !dockVisible ? shellStyles.bottomOverlayAnchorNoDock : ''
          }`}
        >
          {selectedBuilding && (
            <BuildingInspector
              state={state}
              building={selectedBuilding}
              buyMode={buyMode}
              highlightUpgrade={tutorialStep === 1}
              onChangeBuyMode={setBuyMode}
              onUpgrade={(buildingId, mode) => {
                const res = dispatch({ type: 'UPGRADE_BUILDING', buildingId, mode });
                if (res.ok && tutorialStep === 1) {
                  setSelectedEntity({ kind: 'none', id: null });
                }
              }}
              onToggle={(buildingId) => dispatch({ type: 'TOGGLE_BUILDING', buildingId })}
              onDemolish={(buildingId) => {
                const res = dispatch({ type: 'DEMOLISH_BUILDING', buildingId });
                if (res.ok) setSelectedEntity({ kind: 'none', id: null });
              }}
              onClose={() => setSelectedEntity({ kind: 'none', id: null })}
            />
          )}

          {selectedVessel && (
            <VesselInspector
              state={state}
              vessel={selectedVessel}
              highlightPrioritize={tutorialStep === 0}
              onPrioritize={(vesselId) => {
                const res = dispatch({ type: 'PRIORITIZE_VESSEL', vesselId });
                if (res.ok && tutorialStep === 0) {
                  setSelectedEntity({ kind: 'none', id: null });
                }
              }}
              onFollow={(vesselId) => worldBridge?.focusVessel(vesselId)}
              onClose={() => setSelectedEntity({ kind: 'none', id: null })}
            />
          )}

          {selectedEmptySlotId && (
            <SlotInspector
              locale={locale}
              slotId={selectedEmptySlotId}
              onOpenBuild={() => handleSelectView('construction')}
              onClose={() => setSelectedEntity({ kind: 'none', id: null })}
            />
          )}
        </div>
      )}

      {/* Single-Row Horizontal Build Strip */}
      {isBuildOpen && (
        <div className={shellStyles.bottomBuildAnchor}>
          <BlueprintDock
            state={state}
            selectedDefId={placementDefId}
            selectedSlotId={selectedBuildSlotId}
            showHelp={openHelpViews.construction}
            onToggleHelp={() => handleToggleHelp('construction')}
            onDismissHelp={() => handleDismissHelp('construction')}
            onSelectBlueprint={handleSelectBlueprint}
            onSelectSlot={handleSelectBuildSlot}
            onConfirmBuild={handleConfirmBuild}
            onClose={() => handleSelectView('harbor')}
          />
        </div>
      )}

      {/* Unified Floating Bottom Game Dock (Progressive Tutorial Disclosure) */}
      <BottomGameDock
        locale={locale}
        activeView={activeView}
        tutorialStep={tutorialStep}
        hasContractOffer={hasContractOffer}
        hasStage2Ready={hasStage2Ready}
        onSelectView={handleSelectView}
      />

      {/* World-Class 5-Step Interactive Harbor Master Tutorial Card */}
      {!isSheetOpen && (
        <TutorialOverlay
          state={state}
          step={tutorialStep}
          dockVisible={dockVisible}
          inspectorOrBuildOpen={hasInspectorOpen || isBuildOpen}
          onSelectFirstBoat={handleTutorialSelectBoat}
          onSelectTimberPier={handleTutorialSelectPier}
          onOpenBuild={() => handleSelectView('construction')}
          onConfirmCameraTip={() => setCameraTipDone(true)}
          onOpenStaff={() => handleSelectView('management')}
          onSkipTutorial={() => dispatch({ type: 'SKIP_ONBOARDING' })}
        />
      )}

      {/* Crisp Centered Game Sheet Modal for Team / Money / Ships / Goals */}
      {isSheetOpen && sheetTitle && (
        <div
          className={shellStyles.sheetScrim}
          onClick={(e) => {
            if (e.target === e.currentTarget) handleSelectView('harbor');
          }}
        >
          <section className={shellStyles.sheetModal} aria-label={sheetTitle}>
            <header className={shellStyles.sheetHeader}>
              <h2 className={shellStyles.sheetTitle}>{sheetTitle}</h2>
              <div className={shellStyles.sheetHeaderActions}>
                {sheetHelpKey && (
                  <button
                    type="button"
                    className={`${shellStyles.helpCircle} ${
                      openHelpViews[sheetHelpKey] ? shellStyles.helpCircleActive : ''
                    }`}
                    onClick={() => handleToggleHelp(sheetHelpKey)}
                    aria-pressed={openHelpViews[sheetHelpKey]}
                    aria-label={translate(locale, 'help.toggleLabel')}
                    title={translate(locale, 'help.toggleLabel')}
                  >
                    ?
                  </button>
                )}
                <button
                  type="button"
                  className={shellStyles.closeCircle}
                  onClick={() => handleSelectView('harbor')}
                  aria-label={translate(locale, 'nav.closePanel')}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            </header>
            <div className={shellStyles.sheetBody}>{sheetContent}</div>
          </section>
        </div>
      )}

      {/* Crisp Zero-Blur Floating Toast Banner (hidden while tutorial card is anchored at top) */}
      <ToastBanner toast={tutorialStep < 5 && (hasInspectorOpen || isBuildOpen) ? null : toast} />

      {/* Native <dialog> Modals */}
      <OfflineModal
        open={offlineSummary !== null}
        locale={locale}
        summary={offlineSummary}
        onDismiss={dismissOfflineSummary}
      />

      <SettingsModal
        open={settingsOpen}
        settings={state.settings}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={(patch) => dispatch({ type: 'UPDATE_SETTINGS', patch })}
        onExportSave={exportToString}
        onImportSave={importFromString}
        onResetNewGame={() => {
          resetSeenHelp();
          setOpenHelpViews({
            economy: true,
            logistics: true,
            management: true,
            world: true,
            construction: true,
          });
          dispatch({ type: 'RESET_NEW_GAME' });
        }}
        getPerfStats={getPerfStats}
      />
    </div>
  );
}
