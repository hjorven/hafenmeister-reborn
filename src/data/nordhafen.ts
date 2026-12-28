import type { ZoneType } from '../types/state';

export interface HarborSlotDef {
  id: string;
  zone: ZoneType;
  /** World coordinates in meters (Y-up; sea=0, quay deck=2.0) */
  position: [number, number, number];
  /** Rotation in radians around Y axis */
  rotationY: number;
  /** Footprint [widthM, depthM] */
  footprint: [number, number];
  /** Neighboring slot IDs that trigger spatial adjacency synergies */
  adjacentSlots: string[];
  /** Haul efficiency factor derived from slot distance to quay & gate */
  haulEfficiency: number;
  /** Optional spline berth bay index (0..3) for WATER_BERTH slots */
  berthBayIndex?: number;
}

export interface SplineWaypoint {
  x: number;
  z: number;
}

/**
 * Nordhafen — Zone 1: Historic Inner Basin (Coastal Marina)
 * Layout geometry (Y=0 water, Y=2.0 limestone quay deck):
 * - Water basin sits at Z > 0 (South / Seaward toward Z = +90m)
 * - Straight timber/granite quay wall runs along Z = 0 from X = -40m to +40m
 * - Backland Marina Promenade sits at Z = -4m to -32m
 * - Hinterland Coastal Road runs along Z = -36m
 */
export const NORDHAFEN_STAGE1_SLOTS: HarborSlotDef[] = [
  // Approach Basin Slot (1)
  {
    id: 'basin_approach',
    zone: 'WATER_BASIN',
    position: [0, 0, 38],
    rotationY: 0,
    footprint: [16, 16],
    adjacentSlots: ['yard_office', 'berth_2', 'berth_3'],
    haulEfficiency: 1.0,
  },

  // 4 Linear Quayfront WATER_BERTH Slots (Z = +7m projecting into protected cove)
  {
    id: 'berth_1',
    zone: 'WATER_BERTH',
    position: [-27, 0, 7],
    rotationY: 0,
    footprint: [14, 14],
    adjacentSlots: ['berth_2', 'yard_seafood', 'yard_office'],
    haulEfficiency: 1.08,
    berthBayIndex: 0,
  },
  {
    id: 'berth_2',
    zone: 'WATER_BERTH',
    position: [-9, 0, 7],
    rotationY: 0,
    footprint: [14, 14],
    adjacentSlots: ['berth_1', 'berth_3', 'yard_seafood', 'yard_bistro', 'basin_approach'],
    haulEfficiency: 1.12,
    berthBayIndex: 1,
  },
  {
    id: 'berth_3',
    zone: 'WATER_BERTH',
    position: [9, 0, 7],
    rotationY: 0,
    footprint: [14, 14],
    adjacentSlots: ['berth_2', 'berth_4', 'yard_bistro', 'yard_chandlery', 'basin_approach'],
    haulEfficiency: 1.12,
    berthBayIndex: 2,
  },
  {
    id: 'berth_4',
    zone: 'WATER_BERTH',
    position: [27, 0, 7],
    rotationY: 0,
    footprint: [14, 14],
    adjacentSlots: ['berth_3', 'yard_chandlery', 'yard_east'],
    haulEfficiency: 1.05,
    berthBayIndex: 3,
  },

  // 5 Backland Marina Promenade LAND_YARD Slots (Z = -13m)
  {
    id: 'yard_office',
    zone: 'LAND_YARD',
    position: [-30, 2, -13],
    rotationY: 0,
    footprint: [12, 12],
    adjacentSlots: ['berth_1', 'yard_seafood', 'basin_approach'],
    haulEfficiency: 1.06,
  },
  {
    id: 'yard_seafood',
    zone: 'LAND_YARD',
    position: [-15, 2, -13],
    rotationY: 0,
    footprint: [12, 12],
    adjacentSlots: ['berth_1', 'berth_2', 'yard_office', 'yard_bistro', 'corridor_gate'],
    haulEfficiency: 1.12,
  },
  {
    id: 'yard_bistro',
    zone: 'LAND_YARD',
    position: [0, 2, -13],
    rotationY: 0,
    footprint: [12, 12],
    adjacentSlots: ['berth_2', 'berth_3', 'yard_seafood', 'yard_chandlery', 'corridor_gate', 'corridor_parking'],
    haulEfficiency: 1.14,
  },
  {
    id: 'yard_chandlery',
    zone: 'LAND_YARD',
    position: [15, 2, -13],
    rotationY: 0,
    footprint: [12, 12],
    adjacentSlots: ['berth_3', 'berth_4', 'yard_bistro', 'yard_east', 'corridor_parking'],
    haulEfficiency: 1.08,
  },
  {
    id: 'yard_east',
    zone: 'LAND_YARD',
    position: [30, 2, -13],
    rotationY: 0,
    footprint: [12, 12],
    adjacentSlots: ['berth_4', 'yard_chandlery', 'corridor_parking'],
    haulEfficiency: 1.0,
  },

  // 2 Hinterland CORRIDOR Slots along Coastal Road (Z = -29m)
  {
    id: 'corridor_gate',
    zone: 'CORRIDOR',
    position: [-12, 2, -29],
    rotationY: 0,
    footprint: [14, 10],
    adjacentSlots: ['yard_seafood', 'yard_bistro', 'corridor_parking'],
    haulEfficiency: 1.1,
  },
  {
    id: 'corridor_parking',
    zone: 'CORRIDOR',
    position: [12, 2, -29],
    rotationY: 0,
    footprint: [14, 10],
    adjacentSlots: ['yard_bistro', 'yard_chandlery', 'yard_east', 'corridor_gate'],
    haulEfficiency: 1.08,
  },
];

export const NORDHAFEN_SLOT_MAP: Record<string, HarborSlotDef> = Object.fromEntries(
  NORDHAFEN_STAGE1_SLOTS.map((slot) => [slot.id, slot]),
);

/**
 * Pre-validated, one-way Directed Maritime Spline-Lane Graph for Nordhafen Stage 1.
 * Inbound lane runs starboard (East side X=+16..+24); Outbound runs port (West side X=-22..-30).
 * Guaranteed clear of breakwater arms (X<-46 / X>+46) and quay wall (Z<=0).
 */
export const NORDHAFEN_SPLINES = {
  // Inbound channel from open sea to outer roadstead waiting line (strictly seaward of channel buoys)
  inboundApproach: [
    { x: 24, z: 96 },
    { x: 24, z: 76 },
    { x: 22, z: 62 },
    { x: 18, z: 54 },
  ] as SplineWaypoint[],

  // Discrete outer anchorage holding spots positioned seamlessly forward/east of approach end (zero backward jump!)
  anchorageBuoys: [
    { x: 24, z: 50 },
    { x: 35, z: 52 },
    { x: 28, z: 60 },
    { x: 40, z: 60 },
  ] as SplineWaypoint[],

  // Exact tangent berthing arcs from turning basin into each berth slot (0..3) — centered cleanly in the 8.6m slip between pier fingers
  berthEntryArcs: [
    [
      { x: 14, z: 42 },
      { x: -10, z: 32 },
      { x: -24, z: 22 },
      { x: -27, z: 10.5 },
    ],
    [
      { x: 14, z: 42 },
      { x: -1, z: 30 },
      { x: -9, z: 21 },
      { x: -9, z: 10.5 },
    ],
    [
      { x: 14, z: 42 },
      { x: 11, z: 29 },
      { x: 9, z: 20 },
      { x: 9, z: 10.5 },
    ],
    [
      { x: 14, z: 42 },
      { x: 22, z: 30 },
      { x: 27, z: 21 },
      { x: 27, z: 10.5 },
    ],
  ] as SplineWaypoint[][],

  // Clean one-way departure arcs backing out toward port-west outbound lane
  berthExitArcs: [
    [
      { x: -27, z: 10.5 },
      { x: -29, z: 26 },
      { x: -24, z: 48 },
      { x: -22, z: 96 },
    ],
    [
      { x: -9, z: 10.5 },
      { x: -12, z: 27 },
      { x: -19, z: 48 },
      { x: -22, z: 96 },
    ],
    [
      { x: 9, z: 10.5 },
      { x: 4, z: 28 },
      { x: -14, z: 50 },
      { x: -22, z: 96 },
    ],
    [
      { x: 27, z: 10.5 },
      { x: 20, z: 30 },
      { x: -10, z: 54 },
      { x: -22, z: 96 },
    ],
  ] as SplineWaypoint[][],
};
