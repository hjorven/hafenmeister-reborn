import type { ThroughputLink } from './state';

export interface WorldPickPayload {
  kind: 'building' | 'slot' | 'vessel' | 'none';
  id: string | null;
}

export interface WorldPerfStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  dpr: number;
  qualityTier: 'eco' | 'balanced' | 'ultra';
}

/** Narrow imperative camera & visual bridge exposed by WorldEngine to the UI shell. */
export interface WorldBridgeHandle {
  focusSlot(slotId: string): void;
  focusVessel(vesselId: string): void;
  focusBottleneck(link: ThroughputLink): void;
  resetCamera(): void;
  setPlacementGhost(defId: string | null, hoveredSlotId?: string | null): void;
  setSelectedEntity(kind: 'building' | 'slot' | 'vessel' | 'none', id: string | null): void;
  setTutorialHighlight(kind: 'building' | 'slot' | 'vessel' | 'none', id: string | null): void;
  getPerfStats(): WorldPerfStats;
}
