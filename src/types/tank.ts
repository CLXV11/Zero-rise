export type GameMode = 'flight' | 'tank';

export type TankId =
  | 'm1a2'
  | 'leopard2a7'
  | 't90m'
  | 'challenger2'
  | 'merkava4'
  | 'leclerc'
  | 'type99a'
  | 'k2'
  | 't72b3'
  | 'm60';

export type AmmoType = 'apfsds' | 'he';

export type TankEngineType = 'turbine' | 'diesel';

export interface TankTrackWaypoint {
  y: number;
  z: number;
}

export interface TankConfig {
  id: TankId;
  countryAr: string;
  countryEn: string;
  nameAr: string;
  nameEn: string;
  eraLabel: string;
  description: string;
  colorHex: number;
  accentHex: number;
  eraColorHex: number;
  caliberMm: 105 | 120 | 125;
  engineType: TankEngineType;
  realSpecs: {
    massKg: number;
    engineHp: number;
    topSpeedKmh: number;
    reverseKmh: number;
    gunLabel: string;
    armorSummary: string;
  };
  simSpecs: {
    massKg: number;
    engineHp: number;
    maxForwardMs: number;
    maxReverseMs: number;
    turnRateRadS: number;
    turretTraverseDegS: number;
    elevationMinDeg: number;
    elevationMaxDeg: number;
    reloadSeconds: number;
    apfsdsSpeedMs: number;
    heSpeedMs: number;
    apfsdsPenMm: number;
    heBlastRadius: number;
    hullArmorFactor: number;
  };
  dims: {
    hullLength: number;
    hullWidth: number;
    hullHeight: number;
    groundClearance: number;
    trackGauge: number;
    trackWidth: number;
    wheelRadius: number;
    wheelStationsZ: number[];
    sprocketPos: [number, number]; // [y, z]
    idlerPos: [number, number]; // [y, z]
    returnRollers: [number, number][]; // [y, z][]
    trackLinkCount: number;
    turretPivotY: number;
    turretPivotZ: number;
    gunPivotY: number;
    gunPivotZ: number;
    barrelLength: number;
    recoilDist: number;
    camDist: number;
    camHeight: number;
    spawnPos: [number, number, number];
    spawnYaw: number;
  };
}

export interface TankDamageState {
  hull: number; // 0..1
  leftTrack: number; // 0..1 (<0.25 snapped)
  rightTrack: number; // 0..1 (<0.25 snapped)
  turret: number; // 0..1 (slows traverse)
  engine: number; // 0..1 (caps power + smoke)
  breech: number; // 0..1 (slows reload)
}

export interface TankHudSnapshot {
  tankId: TankId;
  tankNameAr: string;
  tankNameEn: string;
  countryAr: string;
  caliberMm: 105 | 120 | 125;
  ammoType: AmmoType;
  reloadPct: number;
  reloading: boolean;
  speedKmh: number;
  gearLabel: string;
  rpmPct: number;
  hullPct: number;
  damage: TankDamageState;
  hullHeadingDeg: number;
  turretRelYawDeg: number;
  elevationDeg: number;
  rangefinderM: number;
  aimHitType: 'terrain' | 'enemy' | 'sky';
  gunnerScope: boolean;
  kills: number;
  enemiesAlive: number;
  posX: number;
  posZ: number;
  inWater: boolean;
  crashed: boolean;
  repairPct: number;
  repairing: boolean;
  apfsdsLeft: number;
  heLeft: number;
}
