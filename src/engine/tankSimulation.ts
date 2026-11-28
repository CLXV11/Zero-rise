import * as THREE from 'three';
import { TANK_BY_ID, TANK_CONFIGS } from './tankConfigs';
import { buildTankModel, disposeTankModel, updateTankModelVisuals, type TankModelInstance } from './tankModels';
import { groundHeightAt, type BuildingCollider } from './worldBuilder';
import type { AmmoType, TankConfig, TankDamageState, TankHudSnapshot, TankId } from '../types/tank';

export interface TankVfxHooks {
  spawnParticle: (
    kind: 'smoke' | 'fire',
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    hex: number,
    s0: number,
    s1: number,
    life: number
  ) => void;
  spawnShockRing: (x: number, y: number, z: number, colorHex: number, maxR: number, maxAge: number) => void;
  spawnCrater: (x: number, y: number, z: number, scale: number) => void;
  playCannonFire: (caliberMm: 105 | 120 | 125, ammo: AmmoType, distScale?: number) => void;
  playArmorImpact: (isApfsds: boolean, penetrated: boolean, distScale?: number) => void;
  playExplosion: (intensity: number, distScale: number) => void;
  playReloadClack: () => void;
}

interface TankShell {
  active: boolean;
  isEnemy: boolean;
  ammo: AmmoType;
  caliber: 105 | 120 | 125;
  penMm: number;
  blastR: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  age: number;
  maxAge: number;
  mesh: THREE.Group;
  apCore: THREE.Mesh;
  heShell: THREE.Mesh;
}

interface TankEntity {
  id: number;
  isPlayer: boolean;
  config: TankConfig;
  model: TankModelInstance;
  p: THREE.Vector3;
  v: THREE.Vector3;
  yaw: number;
  angVelY: number;
  pitchTilt: number;
  rollTilt: number;
  weightPitch: number;
  weightRoll: number;
  trackDispL: number;
  trackDispR: number;
  turretRelYaw: number;
  gunElevRad: number;
  recoilRatio: number;
  flashAlpha: number;
  reloadTimer: number;
  ammo: AmmoType;
  apfsdsLeft: number;
  heLeft: number;
  damage: TankDamageState;
  wheelDropL: number[];
  wheelDropR: number[];
  smokeCd: number;
  dustCd: number;
  alive: boolean;
  respawnTimer: number;
  aiGoalX: number;
  aiGoalZ: number;
  aiTurnNoise: number;
  aiFireCd: number;
  spawnPos: [number, number, number];
  spawnYaw: number;
}

const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _qYaw = new THREE.Quaternion();
const _qTilt = new THREE.Quaternion();
const _eulerTilt = new THREE.Euler();
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _rayPt = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _shellDir = new THREE.Vector3();
const _localHit = new THREE.Vector3();

const ENEMY_PATROL_SITES: { tankId: TankId; pos: [number, number]; yaw: number }[] = [
  { tankId: 't90m', pos: [-920, -680], yaw: 1.2 },
  { tankId: 'leopard2a7', pos: [-1140, -1080], yaw: -0.6 },
  { tankId: 'type99a', pos: [-780, -1420], yaw: 2.3 },
  { tankId: 't72b3', pos: [-1320, -440], yaw: 0.4 },
  { tankId: 'challenger2', pos: [-960, -1950], yaw: -1.8 },
];

export class TankSimulationController {
  private scene: THREE.Scene;
  private hooks: TankVfxHooks;
  private group = new THREE.Group();
  private playerTank!: TankEntity;
  private enemies: TankEntity[] = [];
  private shells: TankShell[] = [];
  private selectedTankId: TankId = 'm1a2';
  private active = false;
  private lobbyShowcase = false;
  private gunnerScope = false;
  private kills = 0;
  private rangefinderM = 850;
  private aimHitType: 'terrain' | 'enemy' | 'sky' = 'terrain';
  private repairTimer = 0;
  private repairing = false;
  private renderOrigin = new THREE.Vector3();

  // Lobby showcase preview entity (reuses playerTank when same id or builds on demand)
  private lobbyPreviewModels = new Map<TankId, TankModelInstance>();

  constructor(scene: THREE.Scene, hooks: TankVfxHooks) {
    this.scene = scene;
    this.hooks = hooks;
    this.group.visible = false;
    this.scene.add(this.group);

    this.initShellPool();
    this.spawnAllEntities('m1a2');
  }

  private initShellPool(): void {
    const apGeo = new THREE.CylinderGeometry(0.038, 0.052, 2.8, 6).rotateX(Math.PI / 2);
    const apMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false });
    const heGeo = new THREE.SphereGeometry(0.16, 8, 6);
    heGeo.scale(1, 1, 2.2);
    const heMat = new THREE.MeshBasicMaterial({ color: 0xfb923c, toneMapped: false });

    for (let i = 0; i < 24; i++) {
      const mesh = new THREE.Group();
      mesh.visible = false;
      const apCore = new THREE.Mesh(apGeo, apMat);
      const heShell = new THREE.Mesh(heGeo, heMat);
      mesh.add(apCore, heShell);
      this.scene.add(mesh);
      this.shells.push({
        active: false,
        isEnemy: false,
        ammo: 'apfsds',
        caliber: 120,
        penMm: 600,
        blastR: 12,
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        age: 0,
        maxAge: 4.5,
        mesh,
        apCore,
        heShell,
      });
    }
  }

  private createTankEntity(
    id: number,
    isPlayer: boolean,
    tankId: TankId,
    spawnPos: [number, number, number],
    spawnYaw: number
  ): TankEntity {
    const cfg = TANK_BY_ID[tankId];
    let model = this.lobbyPreviewModels.get(tankId);
    if (!isPlayer || !model) {
      model = buildTankModel(cfg);
      if (isPlayer) this.lobbyPreviewModels.set(tankId, model);
    }
    this.group.add(model.root);

    const gy = groundHeightAt(spawnPos[0], spawnPos[2]);
    return {
      id,
      isPlayer,
      config: cfg,
      model,
      p: new THREE.Vector3(spawnPos[0], gy, spawnPos[2]),
      v: new THREE.Vector3(),
      yaw: spawnYaw,
      angVelY: 0,
      pitchTilt: 0,
      rollTilt: 0,
      weightPitch: 0,
      weightRoll: 0,
      trackDispL: 0,
      trackDispR: 0,
      turretRelYaw: 0,
      gunElevRad: 0.02,
      recoilRatio: 0,
      flashAlpha: 0,
      reloadTimer: 0,
      ammo: 'apfsds',
      apfsdsLeft: 24,
      heLeft: 18,
      damage: { hull: 1, leftTrack: 1, rightTrack: 1, turret: 1, engine: 1, breech: 1 },
      wheelDropL: new Array(cfg.dims.wheelStationsZ.length).fill(0),
      wheelDropR: new Array(cfg.dims.wheelStationsZ.length).fill(0),
      smokeCd: 0,
      dustCd: 0,
      alive: true,
      respawnTimer: 0,
      aiGoalX: spawnPos[0] + (Math.random() - 0.5) * 420,
      aiGoalZ: spawnPos[2] + (Math.random() - 0.5) * 420,
      aiTurnNoise: Math.random() * 6.28,
      aiFireCd: 4 + Math.random() * 5,
      spawnPos: [spawnPos[0], gy, spawnPos[2]],
      spawnYaw,
    };
  }

  private spawnAllEntities(playerTankId: TankId): void {
    this.selectedTankId = playerTankId;
    if (this.playerTank) {
      this.group.remove(this.playerTank.model.root);
    }
    for (const e of this.enemies) {
      this.group.remove(e.model.root);
      disposeTankModel(e.model);
    }
    this.enemies = [];

    const pCfg = TANK_BY_ID[playerTankId];
    this.playerTank = this.createTankEntity(0, true, playerTankId, pCfg.dims.spawnPos, pCfg.dims.spawnYaw);

    ENEMY_PATROL_SITES.forEach((site, idx) => {
      const gy = groundHeightAt(site.pos[0], site.pos[1]);
      this.enemies.push(this.createTankEntity(idx + 1, false, site.tankId, [site.pos[0], gy, site.pos[1]], site.yaw));
    });
  }

  public setLobbyShowcase(enabled: boolean, tankId: TankId): void {
    this.lobbyShowcase = enabled;
    this.selectTank(tankId);
    this.group.visible = this.active || enabled;
    for (const e of this.enemies) {
      e.model.root.visible = this.active;
    }
    if (enabled) {
      this.playerTank.model.root.visible = true;
      const gy = groundHeightAt(-285, 220);
      this.playerTank.p.set(-285, gy, 220);
      this.playerTank.yaw = -Math.PI * 0.42;
      this.playerTank.turretRelYaw = 0.25;
      this.playerTank.gunElevRad = 0.04;
      this.syncEntityTransform(this.playerTank);
    }
  }

  public selectTank(tankId: TankId): void {
    if (this.selectedTankId === tankId && this.playerTank) return;
    this.selectedTankId = tankId;
    if (this.playerTank) {
      this.group.remove(this.playerTank.model.root);
    }
    const cfg = TANK_BY_ID[tankId];
    this.playerTank = this.createTankEntity(0, true, tankId, cfg.dims.spawnPos, cfg.dims.spawnYaw);
  }

  public startTankBattle(tankId: TankId): void {
    this.active = true;
    this.lobbyShowcase = false;
    this.gunnerScope = false;
    this.kills = 0;
    this.repairTimer = 0;
    this.repairing = false;
    for (const s of this.shells) {
      s.active = false;
      s.mesh.visible = false;
    }
    this.spawnAllEntities(tankId);
    this.group.visible = true;
    for (const e of this.enemies) {
      e.model.root.visible = true;
    }
    this.playerTank.model.root.visible = true;
    this.resetPlayerPosition();
  }

  public stopTankBattle(): void {
    this.active = false;
    this.gunnerScope = false;
    for (const s of this.shells) {
      s.active = false;
      s.mesh.visible = false;
    }
    this.group.visible = this.lobbyShowcase;
  }

  public resetPlayerPosition(): void {
    const t = this.playerTank;
    const [sx, , sz] = t.config.dims.spawnPos;
    const gy = groundHeightAt(sx, sz);
    t.p.set(sx, gy, sz);
    t.v.set(0, 0, 0);
    t.yaw = t.config.dims.spawnYaw;
    t.angVelY = 0;
    t.weightPitch = 0;
    t.weightRoll = 0;
    t.turretRelYaw = 0;
    t.gunElevRad = 0.02;
    t.reloadTimer = 0;
    t.apfsdsLeft = 24;
    t.heLeft = 18;
    t.alive = true;
    t.damage = { hull: 1, leftTrack: 1, rightTrack: 1, turret: 1, engine: 1, breech: 1 };
    this.repairing = false;
    this.repairTimer = 0;
    this.syncEntityTransform(t);
  }

  public isActive(): boolean {
    return this.active;
  }

  public isGunnerScope(): boolean {
    return this.gunnerScope;
  }

  public toggleGunnerScope(): boolean {
    this.gunnerScope = !this.gunnerScope;
    return this.gunnerScope;
  }

  public setAmmoType(ammo: AmmoType): void {
    if (this.playerTank.ammo !== ammo) {
      this.playerTank.ammo = ammo;
      if (this.playerTank.reloadTimer <= 0) {
        this.playerTank.reloadTimer = this.playerTank.config.simSpecs.reloadSeconds * 0.45;
        this.hooks.playReloadClack();
      }
    }
  }

  public startRepair(): void {
    const t = this.playerTank;
    if (!t.alive || this.repairing) return;
    if (t.v.lengthSq() > 4.0) return;
    const needsRepair =
      t.damage.hull < 0.99 ||
      t.damage.leftTrack < 0.99 ||
      t.damage.rightTrack < 0.99 ||
      t.damage.turret < 0.99 ||
      t.damage.engine < 0.99 ||
      t.damage.breech < 0.99;
    if (needsRepair) {
      this.repairing = true;
      this.repairTimer = 4.5;
    }
  }

  public getPlayerPosition(): THREE.Vector3 {
    return this.playerTank.p;
  }

  public getPlayerConfig(): TankConfig {
    return this.playerTank.config;
  }

  public getPlayerTurretWorldPos(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, this.playerTank.config.dims.turretPivotY + 0.55, 0).add(this.playerTank.p);
    return out;
  }

  public getPlayerTurretWorldQuat(out: THREE.Quaternion): THREE.Quaternion {
    this.playerTank.model.turretYawPivot.getWorldQuaternion(out);
    return out;
  }

  public getPlayerGunWorldPosAndDir(outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    this.playerTank.model.root.updateMatrixWorld(true);
    this.playerTank.model.gunElevationPivot.getWorldPosition(outPos);
    outPos.add(this.renderOrigin);
    this.playerTank.model.gunElevationPivot.getWorldQuaternion(_qTilt);
    outDir.set(0, 0, -1).applyQuaternion(_qTilt).normalize();
  }

  public getEnemyMinimapPoints(): { x: number; z: number; alive: boolean; name: string }[] {
    return this.enemies.map((e) => ({
      x: e.p.x,
      z: e.p.z,
      alive: e.alive,
      name: e.config.nameAr,
    }));
  }

  public firePlayerCannon(): boolean {
    const t = this.playerTank;
    if (!this.active || !t.alive || t.reloadTimer > 0) return false;
    if (t.ammo === 'apfsds' && t.apfsdsLeft <= 0) return false;
    if (t.ammo === 'he' && t.heLeft <= 0) return false;

    if (t.ammo === 'apfsds') t.apfsdsLeft--;
    else t.heLeft--;

    this.launchShell(t, false);
    const breechPenalty = t.damage.breech < 0.5 ? 1.65 : 1.0;
    t.reloadTimer = t.config.simSpecs.reloadSeconds * breechPenalty;
    return true;
  }

  private launchShell(t: TankEntity, isEnemy: boolean): void {
    const slot = this.shells.find((s) => !s.active);
    if (!slot) return;

    t.model.root.updateMatrixWorld(true);
    _muzzleWorld.set(0, 0, -t.config.dims.barrelLength - 0.15);
    t.model.barrelRecoilGroup.localToWorld(_muzzleWorld);
    _muzzleWorld.add(this.renderOrigin);

    t.model.gunElevationPivot.getWorldQuaternion(_qTilt);
    _shellDir.set(0, 0, -1).applyQuaternion(_qTilt).normalize();

    const speed =
      t.ammo === 'apfsds' ? t.config.simSpecs.apfsdsSpeedMs : t.config.simSpecs.heSpeedMs;
    slot.active = true;
    slot.isEnemy = isEnemy;
    slot.ammo = t.ammo;
    slot.caliber = t.config.caliberMm;
    slot.penMm = t.config.simSpecs.apfsdsPenMm;
    slot.blastR = t.config.simSpecs.heBlastRadius;
    slot.p.copy(_muzzleWorld);
    slot.v.copy(_shellDir).multiplyScalar(speed);
    slot.age = 0;
    slot.maxAge = 4.8;
    slot.apCore.visible = t.ammo === 'apfsds';
    slot.heShell.visible = t.ammo === 'he';
    slot.mesh.position.copy(slot.p).sub(this.renderOrigin);
    slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), _shellDir);
    slot.mesh.visible = true;

    t.recoilRatio = 1.0;
    t.flashAlpha = 1.0;
    t.weightPitch += Math.cos(t.turretRelYaw) * 0.045;
    t.weightRoll -= Math.sin(t.turretRelYaw) * 0.045;

    for (let i = 0; i < 6; i++) {
      this.hooks.spawnParticle(
        'smoke',
        _muzzleWorld.x + _shellDir.x * i * 0.4,
        _muzzleWorld.y + _shellDir.y * i * 0.4,
        _muzzleWorld.z + _shellDir.z * i * 0.4,
        _shellDir.x * 16 + (Math.random() - 0.5) * 4,
        1.2 + Math.random() * 2,
        _shellDir.z * 16 + (Math.random() - 0.5) * 4,
        0xcbd5e1,
        0.55,
        2.9,
        0.75
      );
    }
    const distScale = isEnemy
      ? THREE.MathUtils.clamp(1 - t.p.distanceTo(this.playerTank.p) / 2200, 0.08, 0.9)
      : 1.0;
    this.hooks.playCannonFire(t.config.caliberMm, t.ammo, distScale);
  }

  public setRenderOrigin(origin: THREE.Vector3): void {
    this.renderOrigin.copy(origin);
    this.group.position.set(-origin.x, 0, -origin.z);
  }

  public step(
    dt: number,
    throttleInput: number,
    steerInput: number,
    aimWorldDir: THREE.Vector3,
    aimCamPosSim: THREE.Vector3,
    colliders: BuildingCollider[]
  ): { speedMs: number; engineLoad: number; trackSpeed: number; turretSlewing: boolean; recoilShake: number } {
    let recoilShake = 0;
    if (this.lobbyShowcase) {
      this.syncEntityTransform(this.playerTank);
      return { speedMs: 0, engineLoad: 0.12, trackSpeed: 0, turretSlewing: false, recoilShake: 0 };
    }
    if (!this.active) {
      return { speedMs: 0, engineLoad: 0, trackSpeed: 0, turretSlewing: false, recoilShake: 0 };
    }

    // Repair progress if player is stationary
    if (this.repairing) {
      if (this.playerTank.v.lengthSq() > 4.5 || !this.playerTank.alive) {
        this.repairing = false;
      } else {
        this.repairTimer = Math.max(0, this.repairTimer - dt);
        if (this.repairTimer <= 0) {
          this.repairing = false;
          this.playerTank.damage = { hull: 1, leftTrack: 1, rightTrack: 1, turret: 1, engine: 1, breech: 1 };
        }
      }
    }

    // Update rangefinder along camera aim ray
    this.updateAimRangefinder(aimCamPosSim, aimWorldDir);

    // Step player tank
    const prevReload = this.playerTank.reloadTimer;
    const turretSlewing = this.stepTankEntity(
      this.playerTank,
      dt,
      throttleInput,
      steerInput,
      aimWorldDir,
      colliders
    );
    if (prevReload > 0 && this.playerTank.reloadTimer <= 0) {
      this.hooks.playReloadClack();
    }
    if (this.playerTank.flashAlpha > 0.7) {
      recoilShake = 0.55;
    }

    // Step enemy tanks
    for (const enemy of this.enemies) {
      if (!enemy.alive) {
        enemy.respawnTimer -= dt;
        if (enemy.respawnTimer <= 0) {
          enemy.p.set(enemy.spawnPos[0], groundHeightAt(enemy.spawnPos[0], enemy.spawnPos[2]), enemy.spawnPos[2]);
          enemy.v.set(0, 0, 0);
          enemy.yaw = enemy.spawnYaw;
          enemy.damage = { hull: 1, leftTrack: 1, rightTrack: 1, turret: 1, engine: 1, breech: 1 };
          enemy.alive = true;
          enemy.model.root.visible = true;
        }
        continue;
      }

      const toP = _rayDir.copy(this.playerTank.p).sub(enemy.p);
      const distToP = toP.length();
      if (distToP < 1200 && this.playerTank.alive) {
        toP.y += Math.min(8, distToP * 0.008);
        toP.normalize();
        enemy.aiFireCd -= dt;
        if (enemy.aiFireCd <= 0 && distToP < 850) {
          enemy.aiFireCd = 5.2 + Math.random() * 3.5;
          enemy.ammo = Math.random() > 0.45 ? 'apfsds' : 'he';
          if (Math.abs(this.angleDiff(enemy.turretRelYaw, Math.atan2(-toP.x, -toP.z) - enemy.yaw)) < 0.25) {
            this.launchShell(enemy, true);
          }
        }
      } else {
        toP.set(-Math.sin(enemy.yaw), 0, -Math.cos(enemy.yaw));
      }

      // Patrol waypoint steering
      const gx = enemy.aiGoalX - enemy.p.x;
      const gz = enemy.aiGoalZ - enemy.p.z;
      if (gx * gx + gz * gz < 45 * 45) {
        enemy.aiGoalX = enemy.spawnPos[0] + (Math.random() - 0.5) * 520;
        enemy.aiGoalZ = enemy.spawnPos[2] + (Math.random() - 0.5) * 520;
      }
      const goalYaw = Math.atan2(-gx, -gz);
      const yawErr = this.angleDiff(enemy.yaw, goalYaw);
      const aiSteer = THREE.MathUtils.clamp(-yawErr * 1.4, -0.85, 0.85);
      const aiThr = distToP < 180 ? 0.15 : 0.65;
      this.stepTankEntity(enemy, dt, aiThr, aiSteer, toP, colliders);
    }

    // Tank-vs-Tank solid collisions
    this.resolveTankCollisions();

    // Step ballistic APFSDS & HE shells
    this.stepShells(dt, colliders);

    const pSpd = this.playerTank.v.length();
    const pFwd = pSpd;
    const engineLoad = THREE.MathUtils.clamp(
      Math.abs(throttleInput) * 0.72 + (pFwd / this.playerTank.config.simSpecs.maxForwardMs) * 0.28,
      0.1,
      1.0
    );

    return {
      speedMs: pSpd,
      engineLoad,
      trackSpeed: pSpd + Math.abs(this.playerTank.angVelY) * 2.2,
      turretSlewing,
      recoilShake,
    };
  }

  private angleDiff(from: number, to: number): number {
    let d = (to - from) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  private updateAimRangefinder(camPos: THREE.Vector3, camDir: THREE.Vector3): void {
    _rayOrigin.copy(camPos);
    let hitDist = 1800;
    let hitType: 'terrain' | 'enemy' | 'sky' = 'sky';

    for (const e of this.enemies) {
      if (!e.alive) continue;
      _rayPt.copy(e.p).addScaledVector(_up, 1.3).sub(_rayOrigin);
      const proj = _rayPt.dot(camDir);
      if (proj > 5 && proj < hitDist) {
        const perpSq = _rayPt.lengthSq() - proj * proj;
        if (perpSq < 3.5 * 3.5) {
          hitDist = proj;
          hitType = 'enemy';
        }
      }
    }

    for (let d = 15; d < Math.min(hitDist, 1400); d += 18) {
      _rayPt.copy(_rayOrigin).addScaledVector(camDir, d);
      const gy = groundHeightAt(_rayPt.x, _rayPt.z);
      if (_rayPt.y <= gy + 0.5) {
        hitDist = d;
        if (hitType !== 'enemy') hitType = 'terrain';
        break;
      }
    }

    this.rangefinderM = Math.round(hitDist);
    this.aimHitType = hitType;
  }

  private stepTankEntity(
    t: TankEntity,
    dt: number,
    throttleInput: number,
    steerInput: number,
    aimWorldDir: THREE.Vector3,
    colliders: BuildingCollider[]
  ): boolean {
    const specs = t.config.simSpecs;
    if (t.reloadTimer > 0) t.reloadTimer = Math.max(0, t.reloadTimer - dt);
    if (t.recoilRatio > 0) t.recoilRatio = Math.max(0, t.recoilRatio - dt * 3.8);
    if (t.flashAlpha > 0) t.flashAlpha = Math.max(0, t.flashAlpha - dt * 11.5);

    if (!t.alive) {
      if (Math.random() < dt * 14) {
        this.hooks.spawnParticle(
          'smoke',
          t.p.x + (Math.random() - 0.5) * 1.4,
          t.p.y + 1.6,
          t.p.z + (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.5) * 1.5,
          3.4 + Math.random() * 2,
          (Math.random() - 0.5) * 1.5,
          0x1e293b,
          0.9,
          4.2,
          1.4
        );
      }
      this.syncEntityTransform(t);
      return false;
    }

    const leftBroken = t.damage.leftTrack < 0.25;
    const rightBroken = t.damage.rightTrack < 0.25;
    const engineFactor = 0.28 + 0.72 * t.damage.engine;
    const powerScale = leftBroken && rightBroken ? 0 : leftBroken || rightBroken ? 0.32 : engineFactor;

    let effSteer = steerInput;
    if (leftBroken && !rightBroken) effSteer += 0.55 * Math.sign(throttleInput || 1);
    else if (rightBroken && !leftBroken) effSteer -= 0.55 * Math.sign(throttleInput || 1);

    _fwd.set(-Math.sin(t.yaw), 0, -Math.cos(t.yaw));
    _right.set(Math.cos(t.yaw), 0, -Math.sin(t.yaw));

    const curFwd = t.v.dot(_fwd);
    const maxSpd = throttleInput >= 0 ? specs.maxForwardMs * powerScale : specs.maxReverseMs * powerScale;
    const accelForce = ((specs.engineHp * 745) / specs.massKg) * 0.95 * powerScale;
    const targetFwd = throttleInput * maxSpd;
    const nextFwd =
      Math.abs(throttleInput) > 0.04
        ? curFwd + THREE.MathUtils.clamp(targetFwd - curFwd, -accelForce * dt, accelForce * dt)
        : curFwd * Math.exp(-3.4 * dt);

    // Differential track angular velocity + neutral pivot turning
    const targetAngVel = -effSteer * specs.turnRateRadS * (leftBroken && rightBroken ? 0 : 0.75 + 0.25 * engineFactor);
    t.angVelY += (targetAngVel - t.angVelY) * Math.min(1, 7.5 * dt);
    t.yaw += t.angVelY * dt;

    // Recompute forward and lateral slip damping
    _fwd.set(-Math.sin(t.yaw), 0, -Math.cos(t.yaw));
    _right.set(Math.cos(t.yaw), 0, -Math.sin(t.yaw));
    const latVel = t.v.dot(_right) * Math.exp(-12.0 * dt);
    t.v.copy(_fwd).multiplyScalar(nextFwd).addScaledVector(_right, latVel);

    // Slope resistance
    const hFront = groundHeightAt(t.p.x + _fwd.x * 2.8, t.p.z + _fwd.z * 2.8);
    const hRear = groundHeightAt(t.p.x - _fwd.x * 2.8, t.p.z - _fwd.z * 2.8);
    const hRight = groundHeightAt(t.p.x + _right.x * 1.45, t.p.z + _right.z * 1.45);
    const hLeft = groundHeightAt(t.p.x - _right.x * 1.45, t.p.z - _right.z * 1.45);
    const slopePitch = Math.atan2(hFront - hRear, 5.6);
    const slopeRoll = Math.atan2(hLeft - hRight, 2.9);

    if (Math.sin(slopePitch) > 0.15) {
      t.v.multiplyScalar(Math.max(0.75, 1 - Math.sin(slopePitch) * 0.45 * dt));
    }

    t.p.x += t.v.x * dt;
    t.p.z += t.v.z * dt;
    t.p.y = groundHeightAt(t.p.x, t.p.z);

    // Building & structure colliders
    const tankRad = Math.max(t.config.dims.hullWidth, t.config.dims.hullLength) * 0.45;
    for (let ci = 0; ci < colliders.length; ci++) {
      const c = colliders[ci];
      if (t.p.y > c.h) continue;
      const dx = t.p.x - c.x;
      const dz = t.p.z - c.z;
      const ox = c.hw + tankRad - Math.abs(dx);
      const oz = c.hd + tankRad - Math.abs(dz);
      if (ox > 0 && oz > 0) {
        if (ox < oz) {
          t.p.x += Math.sign(dx || 1) * ox;
          t.v.x *= -0.15;
        } else {
          t.p.z += Math.sign(dz || 1) * oz;
          t.v.z *= -0.15;
        }
      }
    }

    // Track displacements from linear velocity +/- differential steering track arc
    const halfGauge = t.config.dims.trackGauge * 0.5;
    const vTrackL = nextFwd + t.angVelY * halfGauge;
    const vTrackR = nextFwd - t.angVelY * halfGauge;
    if (!leftBroken) t.trackDispL += vTrackL * dt;
    if (!rightBroken) t.trackDispR += vTrackR * dt;

    // Suspension chassis pitch/roll + weight transfer
    const accelSigned = (nextFwd - curFwd) / Math.max(1e-4, dt);
    const targetWeightPitch = THREE.MathUtils.clamp(-accelSigned * 0.0045, -0.055, 0.055);
    const targetWeightRoll = THREE.MathUtils.clamp(t.angVelY * nextFwd * 0.0022, -0.045, 0.045);
    t.weightPitch += (targetWeightPitch - t.weightPitch) * Math.min(1, 6.5 * dt);
    t.weightRoll += (targetWeightRoll - t.weightRoll) * Math.min(1, 6.5 * dt);
    t.pitchTilt += (slopePitch + t.weightPitch - t.pitchTilt) * Math.min(1, 10.0 * dt);
    t.rollTilt += (slopeRoll + t.weightRoll - t.rollTilt) * Math.min(1, 10.0 * dt);

    // Individual road wheel terrain deflection
    const stations = t.config.dims.wheelStationsZ;
    for (let wi = 0; wi < stations.length; wi++) {
      const sz = stations[wi];
      const wlX = t.p.x - _right.x * halfGauge - _fwd.x * sz;
      const wlZ = t.p.z - _right.z * halfGauge - _fwd.z * sz;
      const wrX = t.p.x + _right.x * halfGauge - _fwd.x * sz;
      const wrZ = t.p.z + _right.z * halfGauge - _fwd.z * sz;
      const planeYL = t.p.y - sz * Math.sin(t.pitchTilt) - halfGauge * Math.sin(t.rollTilt);
      const planeYR = t.p.y - sz * Math.sin(t.pitchTilt) + halfGauge * Math.sin(t.rollTilt);
      t.wheelDropL[wi] = THREE.MathUtils.clamp(groundHeightAt(wlX, wlZ) - planeYL, -0.22, 0.24);
      t.wheelDropR[wi] = THREE.MathUtils.clamp(groundHeightAt(wrX, wrZ) - planeYR, -0.22, 0.24);
    }

    // Independent turret traverse & gun elevation toward aimWorldDir
    const targetWorldYaw = Math.atan2(-aimWorldDir.x, -aimWorldDir.z);
    const desiredRelYaw = this.angleDiff(t.yaw, targetWorldYaw);
    const yawDiff = this.angleDiff(t.turretRelYaw, desiredRelYaw);
    const maxTrav = ((specs.turretTraverseDegS * Math.PI) / 180) * (0.22 + 0.78 * t.damage.turret) * dt;
    const turretSlewing = Math.abs(yawDiff) > 0.025;
    t.turretRelYaw += THREE.MathUtils.clamp(yawDiff, -maxTrav, maxTrav);

    const horizLen = Math.hypot(aimWorldDir.x, aimWorldDir.z) || 1e-4;
    const worldPitchAim = Math.atan2(aimWorldDir.y, horizLen);
    const localElev = worldPitchAim - t.pitchTilt * Math.cos(t.turretRelYaw) - t.rollTilt * Math.sin(t.turretRelYaw);
    const minEl = (specs.elevationMinDeg * Math.PI) / 180;
    const maxEl = (specs.elevationMaxDeg * Math.PI) / 180;
    const targetElev = THREE.MathUtils.clamp(localElev, minEl, maxEl);
    t.gunElevRad += (targetElev - t.gunElevRad) * Math.min(1, 9.0 * dt);

    // Track dust plumes & damaged engine smoke
    const absSpd = Math.abs(nextFwd) + Math.abs(t.angVelY) * 1.5;
    if (absSpd > 3.5 && t.p.y > 0.1) {
      t.dustCd -= dt;
      if (t.dustCd <= 0) {
        t.dustCd = 0.085;
        for (const s of [-1, 1] as const) {
          const dx = t.p.x + _right.x * (s * halfGauge) - _fwd.x * 2.8;
          const dz = t.p.z + _right.z * (s * halfGauge) - _fwd.z * 2.8;
          this.hooks.spawnParticle(
            'smoke',
            dx,
            groundHeightAt(dx, dz) + 0.35,
            dz,
            (Math.random() - 0.5) * 2.4 - _fwd.x * 1.8,
            0.8 + Math.random() * 1.2,
            (Math.random() - 0.5) * 2.4 - _fwd.z * 1.8,
            0xa89b86,
            0.45,
            2.3 + Math.min(2.0, absSpd * 0.12),
            0.95
          );
        }
      }
    }
    if (t.damage.engine < 0.72) {
      t.smokeCd -= dt;
      if (t.smokeCd <= 0) {
        t.smokeCd = 0.09;
        this.hooks.spawnParticle(
          'smoke',
          t.p.x - _fwd.x * 2.4,
          t.p.y + 1.4,
          t.p.z - _fwd.z * 2.4,
          (Math.random() - 0.5) * 1.2,
          2.6,
          (Math.random() - 0.5) * 1.2,
          t.damage.engine < 0.35 ? 0x1e293b : 0x64748b,
          0.55,
          2.6,
          1.0
        );
      }
    }

    this.syncEntityTransform(t);
    return turretSlewing;
  }

  private resolveTankCollisions(): void {
    const all: TankEntity[] = [this.playerTank, ...this.enemies];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const minD = (a.config.dims.hullWidth + b.config.dims.hullWidth) * 0.54;
        const dx = b.p.x - a.p.x;
        const dz = b.p.z - a.p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 1e-5 && dSq < minD * minD) {
          const d = Math.sqrt(dSq);
          const overlap = (minD - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          a.p.x -= nx * overlap;
          a.p.z -= nz * overlap;
          b.p.x += nx * overlap;
          b.p.z += nz * overlap;
          a.v.multiplyScalar(0.5);
          b.v.multiplyScalar(0.5);
        }
      }
    }
  }

  private stepShells(dt: number, colliders: BuildingCollider[]): void {
    const allTanks: TankEntity[] = [this.playerTank, ...this.enemies];
    for (const s of this.shells) {
      if (!s.active) continue;
      s.age += dt;
      // Ballistic gravity: APFSDS stays ultra-flat, HE arcs naturally
      s.v.y -= (s.ammo === 'apfsds' ? 4.2 : 12.5) * dt;
      s.p.addScaledVector(s.v, dt);

      s.mesh.position.copy(s.p).sub(this.renderOrigin);
      _shellDir.copy(s.v).normalize();
      s.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), _shellDir);

      let exploded = false;
      let hitTank: TankEntity | null = null;

      // Tank hull/turret hit test
      for (const tk of allTanks) {
        if (!tk.alive) continue;
        if ((s.isEnemy && !tk.isPlayer) || (!s.isEnemy && tk.isPlayer)) continue;
        const dx = s.p.x - tk.p.x;
        const dy = s.p.y - (tk.p.y + 1.25);
        const dz = s.p.z - tk.p.z;
        if (dx * dx + dy * dy + dz * dz < 3.4 * 3.4) {
          hitTank = tk;
          exploded = true;
          break;
        }
      }

      // Ground & Building impact
      if (!exploded) {
        const gy = groundHeightAt(s.p.x, s.p.z);
        if (s.p.y <= gy) {
          s.p.y = gy;
          exploded = true;
        } else {
          for (let ci = 0; ci < colliders.length; ci++) {
            const c = colliders[ci];
            if (s.p.y <= c.h && Math.abs(s.p.x - c.x) <= c.hw && Math.abs(s.p.z - c.z) <= c.hd) {
              exploded = true;
              break;
            }
          }
        }
      }

      if (exploded) {
        this.detonateShell(s, hitTank, allTanks);
        s.active = false;
        s.mesh.visible = false;
      } else if (s.age >= s.maxAge) {
        s.active = false;
        s.mesh.visible = false;
      }
    }
  }

  private detonateShell(s: TankShell, hitTank: TankEntity | null, allTanks: TankEntity[]): void {
    const distScale = THREE.MathUtils.clamp(1 - s.p.distanceTo(this.playerTank.p) / 2200, 0.12, 1.0);
    const isApfsds = s.ammo === 'apfsds';

    if (isApfsds) {
      // Penetrator tungsten spark burst
      for (let i = 0; i < 14; i++) {
        this.hooks.spawnParticle(
          'fire',
          s.p.x,
          s.p.y + 0.3,
          s.p.z,
          (Math.random() - 0.5) * 28,
          6 + Math.random() * 14,
          (Math.random() - 0.5) * 28,
          i % 2 === 0 ? 0xfef08a : 0xf97316,
          0.42,
          1.4,
          0.32
        );
      }
      this.hooks.spawnParticle('smoke', s.p.x, s.p.y + 0.5, s.p.z, 0, 3.2, 0, 0x94a3b8, 0.65, 3.8, 0.9);
      this.hooks.playArmorImpact(true, !!hitTank, distScale);
    } else {
      // Huge HE blast fireball + crater + shockwave ring
      this.hooks.spawnShockRing(s.p.x, s.p.y + 0.25, s.p.z, 0xfb923c, s.blastR * 1.4, 0.72);
      this.hooks.spawnCrater(s.p.x, s.p.y, s.p.z, 3.6);
      for (let i = 0; i < 18; i++) {
        this.hooks.spawnParticle(
          i < 10 ? 'fire' : 'smoke',
          s.p.x + (Math.random() - 0.5) * 2.5,
          s.p.y + 0.6,
          s.p.z + (Math.random() - 0.5) * 2.5,
          (Math.random() - 0.5) * 18,
          5 + Math.random() * 16,
          (Math.random() - 0.5) * 18,
          i < 10 ? 0xf97316 : 0x334155,
          1.4,
          6.8,
          i < 10 ? 0.55 : 1.4
        );
      }
      this.hooks.playArmorImpact(false, !!hitTank, distScale);
      this.hooks.playExplosion(0.92, distScale);
    }

    if (hitTank) {
      this.applyComponentDamage(hitTank, s);
    } else if (!isApfsds) {
      // HE splash radius damage
      for (const tk of allTanks) {
        if (!tk.alive) continue;
        const d = tk.p.distanceTo(s.p);
        if (d < s.blastR) {
          const factor = 1 - d / s.blastR;
          tk.damage.leftTrack = Math.max(0.1, tk.damage.leftTrack - 0.45 * factor);
          tk.damage.rightTrack = Math.max(0.1, tk.damage.rightTrack - 0.45 * factor);
          tk.damage.hull = Math.max(0, tk.damage.hull - 0.35 * factor);
          if (tk.damage.hull <= 0.05) this.destroyTank(tk, !s.isEnemy);
        }
      }
    }
  }

  private applyComponentDamage(tk: TankEntity, s: TankShell): void {
    const armor = tk.config.simSpecs.hullArmorFactor;
    const baseDmg = (s.ammo === 'apfsds' ? 0.42 : 0.32) / armor;
    _localHit.copy(s.p).sub(tk.p).applyAxisAngle(_up, -tk.yaw);

    if (_localHit.y < 0.88 && Math.abs(_localHit.x) > 1.05) {
      // Track / suspension hit!
      if (_localHit.x < 0) tk.damage.leftTrack = Math.max(0.1, tk.damage.leftTrack - 0.55);
      else tk.damage.rightTrack = Math.max(0.1, tk.damage.rightTrack - 0.55);
      tk.damage.hull = Math.max(0, tk.damage.hull - baseDmg * 0.4);
    } else if (_localHit.y > 1.45) {
      // Turret / breech hit!
      tk.damage.turret = Math.max(0.15, tk.damage.turret - 0.42);
      tk.damage.breech = Math.max(0.2, tk.damage.breech - 0.38);
      tk.damage.hull = Math.max(0, tk.damage.hull - baseDmg * 0.9);
    } else if (_localHit.z > 1.35) {
      // Rear engine bay hit!
      tk.damage.engine = Math.max(0.15, tk.damage.engine - 0.55);
      tk.damage.hull = Math.max(0, tk.damage.hull - baseDmg * 1.1);
    } else {
      tk.damage.hull = Math.max(0, tk.damage.hull - baseDmg);
    }

    if (tk.damage.hull <= 0.05 && tk.alive) {
      this.destroyTank(tk, !s.isEnemy);
    }
  }

  private destroyTank(tk: TankEntity, creditedToPlayer: boolean): void {
    tk.alive = false;
    tk.damage.hull = 0;
    tk.respawnTimer = 18.0;
    if (creditedToPlayer && !tk.isPlayer) {
      this.kills++;
    }
    this.hooks.spawnShockRing(tk.p.x, tk.p.y + 0.5, tk.p.z, 0xf97316, 16, 0.85);
    this.hooks.playExplosion(1.15, THREE.MathUtils.clamp(1 - tk.p.distanceTo(this.playerTank.p) / 2200, 0.15, 1));
    for (let i = 0; i < 20; i++) {
      this.hooks.spawnParticle(
        i < 12 ? 'fire' : 'smoke',
        tk.p.x + (Math.random() - 0.5) * 2.4,
        tk.p.y + 1.4,
        tk.p.z + (Math.random() - 0.5) * 2.4,
        (Math.random() - 0.5) * 14,
        6 + Math.random() * 14,
        (Math.random() - 0.5) * 14,
        i < 12 ? 0xf97316 : 0x1e293b,
        1.5,
        6.5,
        i < 12 ? 0.65 : 1.8
      );
    }
  }

  private syncEntityTransform(t: TankEntity): void {
    t.model.root.position.copy(t.p);
    _qYaw.setFromAxisAngle(_up, t.yaw);
    _eulerTilt.set(t.pitchTilt, 0, t.rollTilt, 'XYZ');
    _qTilt.setFromEuler(_eulerTilt);
    t.model.root.quaternion.copy(_qYaw).multiply(_qTilt);

    updateTankModelVisuals(
      t.model,
      t.trackDispL,
      t.trackDispR,
      t.turretRelYaw,
      t.gunElevRad,
      t.recoilRatio,
      t.flashAlpha,
      t.damage,
      t.wheelDropL,
      t.wheelDropR
    );
  }

  public getHudSnapshot(): TankHudSnapshot {
    const t = this.playerTank;
    const spdMs = t.v.length();
    const fwdSign = t.v.dot(_fwd.set(-Math.sin(t.yaw), 0, -Math.cos(t.yaw))) >= -0.2 ? 1 : -1;
    const speedKmh = Math.round(spdMs * 3.6);
    const maxF = t.config.simSpecs.maxForwardMs;
    let gearLabel = 'N';
    if (spdMs > 0.6) {
      if (fwdSign < 0) gearLabel = 'R1';
      else {
        const g = Math.min(6, Math.max(1, Math.ceil((spdMs / maxF) * 6)));
        gearLabel = `${g}`;
      }
    }
    const rpmPct = Math.round(
      THREE.MathUtils.clamp(22 + ((spdMs % (maxF / 5)) / (maxF / 5)) * 68 + (spdMs > 0.5 ? 10 : 0), 20, 100)
    );
    const reloadSec = t.config.simSpecs.reloadSeconds * (t.damage.breech < 0.5 ? 1.65 : 1.0);
    const reloadPct = t.reloadTimer <= 0 ? 100 : Math.round((1 - t.reloadTimer / reloadSec) * 100);
    const hullHeadingDeg = ((Math.round((-t.yaw * 180) / Math.PI) % 360) + 360) % 360;
    const turretRelYawDeg = Math.round((-t.turretRelYaw * 180) / Math.PI);
    const elevationDeg = Math.round((t.gunElevRad * 180) / Math.PI);
    const inWater = t.p.y < -0.5;

    return {
      tankId: t.config.id,
      tankNameAr: t.config.nameAr,
      tankNameEn: t.config.nameEn,
      countryAr: t.config.countryAr,
      caliberMm: t.config.caliberMm,
      ammoType: t.ammo,
      reloadPct,
      reloading: t.reloadTimer > 0,
      speedKmh: fwdSign < 0 ? -speedKmh : speedKmh,
      gearLabel,
      rpmPct,
      hullPct: Math.round(t.damage.hull * 100),
      damage: { ...t.damage },
      hullHeadingDeg,
      turretRelYawDeg,
      elevationDeg,
      rangefinderM: this.rangefinderM,
      aimHitType: this.aimHitType,
      gunnerScope: this.gunnerScope,
      kills: this.kills,
      enemiesAlive: this.enemies.filter((e) => e.alive).length,
      posX: Math.round(t.p.x),
      posZ: Math.round(t.p.z),
      inWater,
      crashed: !t.alive,
      repairPct: this.repairing ? Math.round((1 - this.repairTimer / 4.5) * 100) : 0,
      repairing: this.repairing,
      apfsdsLeft: t.apfsdsLeft,
      heLeft: t.heLeft,
    };
  }

  public dispose(): void {
    this.lobbyPreviewModels.forEach((m) => disposeTankModel(m));
    this.lobbyPreviewModels.clear();
    for (const e of this.enemies) {
      disposeTankModel(e.model);
    }
    this.enemies = [];
  }
}

export { TANK_CONFIGS };
