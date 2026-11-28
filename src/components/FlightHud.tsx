import React, { useEffect, useRef, useState } from 'react';
import {
  Anchor,
  Camera,
  ChevronRight,
  ChevronsUp,
  Compass,
  Crosshair,
  Flame,
  Fuel,
  Maximize2,
  MessageSquare,
  Pause,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  Umbrella,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { ChatMessage, HudSnapshot, WeatherCondition } from '../types/flight';

interface FlightHudProps {
  hud: HudSnapshot;
  muted: boolean;
  fastMode: boolean;
  chatOpen: boolean;
  messages: ChatMessage[];
  mapExpanded: boolean;
  onSetMinimapCanvas: (el: HTMLCanvasElement | null) => void;
  onCycleMapZoom: () => void;
  onToggleMapExpanded: () => void;
  onToggleChat: () => void;
  onSendChat: (text: string) => void;
  onCycleCamera: () => void;
  onToggleAutoLevel: () => void;
  onCycleMission: () => void;
  onToggleMute: () => void;
  onToggleFastMode: () => void;
  onResetRunway: () => void;
  onOpenLobby: () => void;
  onResume: () => void;
  onPause: () => void;
  onToggleBoard: () => void;
  onFireMissile: () => void;
  onDropBomb: () => void;
  onDropNuke: () => void;
  onDeployFlares: () => void;
  onToggleTailhook: () => void;
  onDeployParachute: () => void;
  onVirtualKey: (code: string, down: boolean) => void;
  onAnalog: (x: number, y: number, on: boolean) => void;
  onRudderAnalog: (v: number) => void;
  onTouchThrottle: (thr: number) => void;
  onToggleMegatronTransform: () => void;
}

const QUICK_COMMANDS = [
  'اركب معي',
  'الحقني',
  'حلق بسوبر هورنت',
  'حلق بالصوخوي',
  'اهبط',
];

const PITCH_RUNGS = [-30, -25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25, 30];

const WEATHER_SHORT: Record<WeatherCondition, string> = {
  clear: 'CLR',
  breezy: 'BRZ',
  foggy: 'FOG',
  storm: 'STM',
};

function dmgColor(hp: number): string {
  if (hp >= 75) return '#22c55e';
  if (hp >= 40) return '#f59e0b';
  return '#ef4444';
}

function dmgTextClass(hp: number): string {
  if (hp >= 75) return 'text-emerald-400';
  if (hp >= 40) return 'text-amber-400';
  return 'text-red-400';
}

export const FlightHud: React.FC<FlightHudProps> = ({
  hud,
  muted,
  fastMode,
  chatOpen,
  messages,
  mapExpanded,
  onSetMinimapCanvas,
  onCycleMapZoom,
  onToggleMapExpanded,
  onToggleChat,
  onSendChat,
  onCycleCamera,
  onToggleAutoLevel,
  onCycleMission,
  onToggleMute,
  onToggleFastMode,
  onResetRunway,
  onOpenLobby,
  onResume,
  onPause,
  onToggleBoard,
  onFireMissile,
  onDropBomb,
  onDropNuke,
  onDeployFlares,
  onToggleTailhook,
  onDeployParachute,
  onVirtualKey,
  onAnalog,
  onRudderAnalog,
  onTouchThrottle,
  onToggleMegatronTransform,
}) => {
  const [inputText, setInputText] = useState('');
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [sprintOn, setSprintOn] = useState(false);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const chatListRef = useRef<HTMLDivElement>(null);
  const stickKnobRef = useRef<HTMLDivElement>(null);
  const rudKnobRef = useRef<HTMLDivElement>(null);
  const stickPtrId = useRef(-1);
  const thrPtrId = useRef(-1);
  const rudPtrId = useRef(-1);

  useEffect(() => {
    const coarse =
      window.matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
    setIsTouchDevice(coarse);
  }, []);

  useEffect(() => {
    if (hud.mode !== 'walk' || hud.boarding || hud.phase !== 'playing') {
      if (sprintOn) {
        setSprintOn(false);
        onVirtualKey('ShiftLeft', false);
      }
    }
  }, [hud.mode, hud.boarding, hud.phase, sprintOn, onVirtualKey]);

  useEffect(() => {
    if (!chatOpen) return;
    const focusTimer = window.setTimeout(() => chatInputRef.current?.focus(), 40);
    return () => window.clearTimeout(focusTimer);
  }, [chatOpen]);

  useEffect(() => {
    if (chatListRef.current) {
      chatListRef.current.scrollTop = chatListRef.current.scrollHeight;
    }
  }, [messages, chatOpen]);

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    onSendChat(trimmed);
    setInputText('');
  };

  const fly = hud.mode === 'fly';
  const skydive = hud.mode === 'skydive';
  const walk = hud.mode === 'walk';
  const isMegatron = hud.aircraftId === 'megatron';
  const isMegatronTank = isMegatron && hud.megatronTankMode;
  const missileReady = hud.missileCooldownPct >= 100;
  const bombReady = hud.bombCooldownPct >= 100;
  const nukeReady = hud.hasNuke && hud.nukesLeft > 0 && hud.nukeCooldownPct >= 100;
  const flaresReady = hud.flareCooldownPct >= 100 && hud.flaresCount > 0;
  const cockpitHudVisible = fly && hud.cameraMode === 'cockpit' && !hud.crashed && hud.phase === 'playing';
  const distLabel =
    hud.mission.distM >= 1000
      ? `${(hud.mission.distM / 1000).toFixed(1)} km`
      : `${hud.mission.distM} m`;

  const lwCol = dmgColor(hud.damage.leftWing * 100);
  const rwCol = dmgColor(hud.damage.rightWing * 100);
  const tlCol = dmgColor(hud.damage.tail * 100);
  const engCol = dmgColor(hud.damage.engine * 100);
  const grCol = dmgColor(hud.damage.gear * 100);
  const hullCol = dmgColor(hud.hullPct);

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none" dir="rtl">
      {/* Underwater Teal-Blue Immersion Vignette */}
      {hud.underwater && (
        <div
          className="fixed inset-0 pointer-events-none z-10"
          style={{
            background: hud.drowning
              ? 'radial-gradient(circle at 50% 50%, rgba(10, 58, 82, 0.42) 25%, rgba(127, 29, 29, 0.56) 100%)'
              : 'radial-gradient(circle at 50% 50%, rgba(8, 76, 108, 0.34) 22%, rgba(4, 38, 62, 0.62) 100%)',
          }}
        />
      )}

      {/* Light Volumetric Cloud Mist (60% reduced GPU fill-rate) */}
      {fly && hud.cloudMist > 0.04 && (
        <div
          className="fixed inset-0 pointer-events-none z-10"
          style={{
            opacity: Math.min(0.42, hud.cloudMist * 0.42),
            background:
              'radial-gradient(circle at 50% 50%, rgba(218, 230, 245, 0.08) 28%, rgba(190, 208, 228, 0.34) 74%, rgba(154, 176, 200, 0.56) 100%)',
          }}
        />
      )}

      {/* Sonic Boom Shockwave Screen Edge Pulse */}
      {fly && hud.sonicBoomFlash > 0.06 && (
        <div
          className={`fixed inset-0 pointer-events-none z-10 border-4 ${
            isMegatron ? 'border-fuchsia-400/90' : 'border-sky-200/80'
          }`}
          style={{
            opacity: hud.sonicBoomFlash,
            boxShadow: isMegatron
              ? 'inset 0 0 48px rgba(217, 70, 239, 0.52)'
              : 'inset 0 0 48px rgba(186, 230, 253, 0.48)',
          }}
        />
      )}

      {/* True Cockpit Phosphor-Green Fighter HUD */}
      {cockpitHudVisible && (
        <div className="fixed inset-0 pointer-events-none z-10 flex items-center justify-center" dir="ltr">
          <svg
            viewBox="0 0 600 440"
            className="w-[min(86vw,640px)] h-[min(64vh,460px)] overflow-visible"
            style={{ filter: 'drop-shadow(0 0 3px rgba(34,255,102,0.55))' }}
          >
            <defs>
              <clipPath id="cockpit-hud-ladder-clip">
                <rect x="145" y="70" width="310" height="290" rx="8" />
              </clipPath>
            </defs>

            <g transform="translate(300, 32)">
              <rect x="-34" y="-13" width="68" height="22" fill="none" stroke="#22ff66" strokeWidth="1.6" />
              <text
                x="0"
                y="3"
                textAnchor="middle"
                fill="#22ff66"
                fontSize="13"
                fontWeight="700"
                fontFamily="monospace"
              >
                {String(hud.headingDeg).padStart(3, '0')}°
              </text>
              <path d="M -5 14 L 0 9 L 5 14" fill="none" stroke="#22ff66" strokeWidth="1.5" />
            </g>

            <g transform="translate(300, 220)">
              <path
                d="M -92 -118 A 150 150 0 0 1 92 -118"
                fill="none"
                stroke="#22ff66"
                strokeWidth="1.3"
                strokeDasharray="3 8"
                opacity="0.7"
              />
              <polygon
                points="0,-148 -5,-139 5,-139"
                fill="#22ff66"
                transform={`rotate(${-hud.rollDeg})`}
              />
            </g>

            <g clipPath="url(#cockpit-hud-ladder-clip)">
              <g
                transform={`translate(300, 220) rotate(${hud.rollDeg}) translate(0, ${
                  hud.pitchDeg * 4.4
                })`}
              >
                {PITCH_RUNGS.map((deg) => {
                  const y = -deg * 4.4;
                  const isZero = deg === 0;
                  const halfW = isZero ? 105 : 44;
                  const gap = isZero ? 22 : 16;
                  const dash = deg < 0 ? '6 4' : undefined;
                  return (
                    <g key={deg} transform={`translate(0, ${y})`}>
                      <line
                        x1={-halfW}
                        y1="0"
                        x2={-gap}
                        y2="0"
                        stroke="#22ff66"
                        strokeWidth={isZero ? '2' : '1.4'}
                        strokeDasharray={dash}
                      />
                      <line
                        x1={gap}
                        y1="0"
                        x2={halfW}
                        y2="0"
                        stroke="#22ff66"
                        strokeWidth={isZero ? '2' : '1.4'}
                        strokeDasharray={dash}
                      />
                      {!isZero && (
                        <>
                          <line
                            x1={-halfW}
                            y1="0"
                            x2={-halfW}
                            y2={deg > 0 ? 6 : -6}
                            stroke="#22ff66"
                            strokeWidth="1.4"
                          />
                          <line
                            x1={halfW}
                            y1="0"
                            x2={halfW}
                            y2={deg > 0 ? 6 : -6}
                            stroke="#22ff66"
                            strokeWidth="1.4"
                          />
                          <text
                            x={-halfW - 6}
                            y="4"
                            textAnchor="end"
                            fill="#22ff66"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {Math.abs(deg)}
                          </text>
                          <text
                            x={halfW + 6}
                            y="4"
                            textAnchor="start"
                            fill="#22ff66"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {Math.abs(deg)}
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            </g>

            <path
              d="M 282 220 L 292 220 L 296 226 L 300 220 L 304 226 L 308 220 L 318 220"
              fill="none"
              stroke="#22ff66"
              strokeWidth="1.8"
            />

            <g
              transform={`translate(${300 + hud.fpmOffsetX * 260}, ${
                220 + hud.fpmOffsetY * 185
              })`}
            >
              <circle cx="0" cy="0" r="8" fill="none" stroke="#22ff66" strokeWidth="1.8" />
              <line x1="-18" y1="0" x2="-8" y2="0" stroke="#22ff66" strokeWidth="1.8" />
              <line x1="8" y1="0" x2="18" y2="0" stroke="#22ff66" strokeWidth="1.8" />
              <line x1="0" y1="-8" x2="0" y2="-16" stroke="#22ff66" strokeWidth="1.8" />
            </g>

            <g transform="translate(158, 198)">
              <rect x="-46" y="-15" width="66" height="23" fill="rgba(0,22,8,0.48)" stroke="#22ff66" strokeWidth="1.5" />
              <text x="-13" y="2" textAnchor="middle" fill="#22ff66" fontSize="13" fontWeight="700" fontFamily="monospace">
                {hud.iasKnots}
              </text>
              <rect x="-46" y="11" width="66" height="49" rx="3" fill="rgba(0,22,8,0.38)" />
              <text x="-42" y="24" fill="#22ff66" fontSize="9.5" fontFamily="monospace">
                KMH {hud.speedKmh}
              </text>
              <text x="-42" y="39" fill={hud.supersonic ? '#7dd3fc' : '#22ff66'} fontSize="10.5" fontWeight="700" fontFamily="monospace">
                M {hud.machNumber.toFixed(2)}
              </text>
              <text x="-42" y="54" fill={Math.abs(hud.gForce) > 5 ? '#facc15' : '#22ff66'} fontSize="10.5" fontWeight="700" fontFamily="monospace">
                G {hud.gForce.toFixed(1)}
              </text>
            </g>

            <g transform="translate(442, 198)">
              <rect x="-20" y="-15" width="68" height="23" fill="rgba(0,22,8,0.48)" stroke="#22ff66" strokeWidth="1.5" />
              <text x="14" y="2" textAnchor="middle" fill="#22ff66" fontSize="13" fontWeight="700" fontFamily="monospace">
                {hud.altitudeM}m
              </text>
              <rect x="-20" y="11" width="68" height="62" rx="3" fill="rgba(0,22,8,0.38)" />
              <text x="-16" y="24" fill="#22ff66" fontSize="9.5" fontFamily="monospace">
                V/S {hud.vsiMs}
              </text>
              <text x="-16" y="39" fill={hud.stall ? '#f87171' : '#22ff66'} fontSize="10.5" fontWeight="700" fontFamily="monospace">
                AOA {hud.aoaDeg.toFixed(1)}°
              </text>
              <text x="-16" y="54" fill={hud.fuelPct < 22 ? '#facc15' : '#22ff66'} fontSize="9.5" fontFamily="monospace">
                FUEL {hud.fuelPct}%
              </text>
              <text x="-16" y="68" fill={hud.tailhookDown ? '#facc15' : '#22ff66'} fontSize="9.5" fontWeight="700" fontFamily="monospace">
                {hud.tailhookDown ? 'HOOK DN' : 'HOOK UP'}
              </text>
            </g>
          </svg>
        </div>
      )}

      {/* 3D-Projected Target Lock Diamond Box */}
      {fly && hud.lockOnScreen && hud.lockTargetName && !hud.crashed && (
        <div
          className="fixed z-10 pointer-events-none -translate-x-1/2 -translate-y-1/2"
          style={{
            left: `${hud.lockScreenX * 100}%`,
            top: `${hud.lockScreenY * 100}%`,
          }}
          dir="ltr"
        >
          <div
            className={`w-12 h-12 border-2 ${
              hud.cameraMode === 'cockpit' ? 'border-[#22ff66]' : 'border-red-500'
            } flex items-center justify-center`}
          >
            <div
              className={`w-2 h-2 rounded-full ${
                hud.cameraMode === 'cockpit' ? 'bg-[#22ff66]' : 'bg-red-500'
              }`}
            />
          </div>
          <div
            className={`mt-1.5 text-center text-[10px] font-extrabold font-mono-num whitespace-nowrap ${
              hud.cameraMode === 'cockpit' ? 'text-[#22ff66]' : 'text-red-400'
            }`}
          >
            {hud.lockDistM}m
          </div>
        </div>
      )}

      {/* ============================================================
          WAR THUNDER STYLE TOP HUD
          Left: Unboxed Monospace Telemetry + Coordinates + Mission
          Right: Utility Icons + Circular Radar + Side Aircraft Damage Paperdoll
         ============================================================ */}
      <div
        className="fixed top-2.5 left-3 right-3 flex items-start justify-between gap-2 pointer-events-none"
        dir="ltr"
      >
        {/* TOP-LEFT: Video-Style Unboxed Monospace Telemetry & Coordinates */}
        <div className="flex flex-col items-start gap-2 min-w-0 max-w-[52vw] sm:max-w-[260px]">
          <div
            className="font-mono-num text-[11px] sm:text-xs leading-[1.35] font-bold tracking-tight text-[#4ade80] tabular-nums"
            style={{ textShadow: '0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.65)' }}
          >
            {fly ? (
              <>
                <div className="text-[11px] sm:text-xs text-slate-100 font-extrabold uppercase tracking-wider mb-0.5">
                  {hud.aircraftNameEn}
                  {isMegatron && (
                    <span className="ml-1.5 text-fuchsia-300">
                      [{hud.megatronTankMode ? 'TANK' : hud.megatronHoverMode ? 'HOVER' : 'JET'}]
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-[50px_1fr] gap-x-1.5">
                  <span className="text-slate-300">THR</span>
                  <span className={hud.afterburner ? 'text-amber-300' : 'text-[#4ade80]'}>
                    {hud.throttlePct}% {hud.afterburner ? 'AB' : ''}
                  </span>

                  <span className="text-slate-300">IAS</span>
                  <span className={hud.stall ? 'text-red-400' : 'text-[#4ade80]'}>
                    {hud.iasKnots} kt ({hud.speedKmh} km/h)
                  </span>

                  <span className="text-slate-300">TAS</span>
                  <span className="text-emerald-200">{hud.speedKnots} kt</span>

                  <span className="text-slate-300">ALT</span>
                  <span className={hud.altitudeM < 45 && !hud.onGround ? 'text-amber-300' : 'text-[#4ade80]'}>
                    {hud.altitudeM} m
                  </span>

                  <span className="text-slate-300">VSI</span>
                  <span className={hud.vsiMs < -25 ? 'text-amber-300' : 'text-emerald-200'}>
                    {hud.vsiMs >= 0 ? `+${hud.vsiMs}` : hud.vsiMs} m/s
                  </span>

                  <span className="text-slate-300">MACH</span>
                  <span className={hud.supersonic ? 'text-sky-300' : 'text-emerald-200'}>
                    {hud.machNumber.toFixed(2)}
                  </span>

                  <span className="text-slate-300">G / AOA</span>
                  <span
                    className={
                      hud.stall || Math.abs(hud.gForce) > 8
                        ? 'text-red-400'
                        : Math.abs(hud.gForce) > 5
                          ? 'text-amber-300'
                          : 'text-[#4ade80]'
                    }
                  >
                    {hud.gForce.toFixed(1)}G · {hud.aoaDeg.toFixed(1)}°
                  </span>

                  <span className="text-slate-300">FUEL</span>
                  <span
                    className={
                      hud.fuelPct < 15
                        ? 'text-red-400'
                        : hud.fuelPct < 30
                          ? 'text-amber-300'
                          : 'text-[#4ade80]'
                    }
                  >
                    {hud.fuelPct}%
                  </span>

                  <span className="text-slate-300">SYS</span>
                  <span className="text-slate-200 text-[10px]">
                    FLAP {hud.flapsActive ? 'DN' : 'UP'} · HOOK{' '}
                    <span className={hud.tailhookDown ? 'text-amber-300' : ''}>
                      {hud.tailhookDown ? 'DN' : 'UP'}
                    </span>
                  </span>
                </div>

                {/* Live Coordinates & Heading */}
                <div className="mt-1 pt-1 border-t border-white/15 text-[10.5px] sm:text-[11px] text-sky-300 font-bold flex items-center gap-1.5">
                  <Compass className="w-3 h-3 shrink-0 text-sky-300" />
                  <span>
                    X:{hud.posX} Z:{hud.posZ} · HDG {String(hud.headingDeg).padStart(3, '0')}°
                  </span>
                </div>

                <div className="text-[10px] text-slate-300">
                  FPS {hud.fps} · WX {WEATHER_SHORT[hud.weatherCondition]} {hud.windSpeedKmh}km/h
                </div>
              </>
            ) : (
              <>
                <div className="text-xs text-slate-100 font-extrabold uppercase tracking-wider mb-0.5">
                  {skydive ? (hud.parachuteOpen ? 'PARACHUTE' : 'FREEFALL') : 'ON FOOT'}
                </div>
                <div className="grid grid-cols-[44px_1fr] gap-x-1.5">
                  <span className="text-slate-300">SPD</span>
                  <span>{hud.speedKmh} km/h</span>
                  <span className="text-slate-300">ALT</span>
                  <span>{hud.altitudeM} m</span>
                  <span className="text-slate-300">HDG</span>
                  <span>{String(hud.headingDeg).padStart(3, '0')}°</span>
                  <span className="text-slate-300">FPS</span>
                  <span className="text-slate-200">{hud.fps}</span>
                </div>
                <div className="mt-1 pt-1 border-t border-white/15 text-[10.5px] text-sky-300 flex items-center gap-1.5">
                  <Compass className="w-3 h-3 shrink-0 text-sky-300" />
                  <span>
                    X:{hud.posX} Z:{hud.posZ}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Compact Main Mission Strip */}
          {hud.phase === 'playing' && (
            <button
              type="button"
              data-ui-interactive="true"
              onClick={onCycleMission}
              title="اضغط لتبديل المهمة الحالية"
              className="pointer-events-auto text-left w-[176px] sm:w-[228px] px-2.5 py-1.5 rounded-md bg-[#090d16]/76 border border-white/15 hover:border-amber-400/55 transition-colors shadow-lg cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-amber-400 tracking-wide">
                  MISSION · {hud.mission.progress}/{hud.mission.target}
                </span>
                <span className="text-[10px] font-mono-num text-slate-200 flex items-center gap-0.5">
                  {distLabel}
                  <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
                </span>
              </div>
              <div
                dir="rtl"
                className="mt-0.5 text-[11px] sm:text-xs font-semibold text-white truncate text-right"
              >
                {hud.mission.objectiveAr}
              </div>
            </button>
          )}
        </div>

        {/* TOP-RIGHT: Compact Utility Bar + Circular Radar + Side Aircraft Damage Paperdoll */}
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {/* Compact Utility Icons */}
          <div
            data-ui-interactive="true"
            className="pointer-events-auto flex items-center gap-1 sm:gap-1.5 flex-wrap justify-end"
          >
            <button
              type="button"
              onClick={onToggleChat}
              title="دردشة سامي (T)"
              aria-label="دردشة سامي"
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                chatOpen
                  ? 'bg-amber-500 border-amber-300 text-slate-950'
                  : 'bg-[#090d16]/78 border-white/15 hover:bg-white/15 text-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              onClick={onResetRunway}
              title="إعادة للمدرج (R)"
              aria-label="إعادة للمدرج"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-[#090d16]/78 border border-white/15 hover:bg-white/15 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
              aria-label={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-[#090d16]/78 border border-white/15 hover:bg-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            </button>

            <button
              type="button"
              onClick={onOpenLobby}
              title="اللوبي / اختيار الطائرة"
              aria-label="اللوبي"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-[#090d16]/78 border border-white/15 hover:bg-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleFastMode}
              title={fastMode ? 'وضع 60FPS: مفعل' : 'تفعيل وضع 60FPS'}
              aria-label="وضع الأداء"
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                fastMode
                  ? 'bg-emerald-500/85 border-emerald-300 text-slate-950'
                  : 'bg-[#090d16]/78 border-white/15 hover:bg-white/15 text-white'
              }`}
            >
              <svg viewBox="0 0 20 20" className="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="currentColor" aria-hidden="true">
                <rect x="2" y="13" width="3" height="5" rx="0.6" />
                <rect x="6.5" y="9.5" width="3" height="8.5" rx="0.6" />
                <rect x="11" y="6" width="3" height="12" rx="0.6" />
                <rect x="15.5" y="2.5" width="3" height="15.5" rx="0.6" />
              </svg>
            </button>

            <button
              type="button"
              onClick={onPause}
              title="إيقاف مؤقت"
              aria-label="إيقاف مؤقت"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-[#090d16]/78 border border-white/15 hover:bg-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          </div>

          {/* Circular N/E/S/W Radar Minimap */}
          <div className="relative flex flex-col items-end">
            <div
              className={
                mapExpanded
                  ? 'fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40'
                  : 'relative w-[96px] h-[96px] sm:w-[122px] sm:h-[122px]'
              }
            >
              <canvas
                ref={onSetMinimapCanvas}
                data-ui-interactive="true"
                width={mapExpanded ? 560 : 280}
                height={mapExpanded ? 560 : 280}
                onClick={onCycleMapZoom}
                title="اضغط لتغيير مقياس الرادار"
                className={`pointer-events-auto cursor-pointer shadow-2xl transition-all ${
                  mapExpanded
                    ? 'w-[min(82vw,82vh,420px)] h-[min(82vw,82vh,420px)] rounded-2xl border-2 border-white/35 bg-[#0a121a]'
                    : 'w-full h-full rounded-full border border-white/35 bg-[#0a121a]'
                }`}
              />
              {!mapExpanded && (
                <>
                  <span className="absolute top-1 left-1/2 -translate-x-1/2 text-[9px] font-bold text-white/90 pointer-events-none">
                    N
                  </span>
                  <span className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[9px] font-bold text-white/80 pointer-events-none">
                    S
                  </span>
                  <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-white/80 pointer-events-none">
                    W
                  </span>
                  <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-white/80 pointer-events-none">
                    E
                  </span>
                </>
              )}
              <button
                type="button"
                data-ui-interactive="true"
                onClick={onToggleMapExpanded}
                title={mapExpanded ? 'إغلاق الخريطة' : 'توسيع الخريطة'}
                aria-label="توسيع الخريطة"
                className="pointer-events-auto absolute -bottom-1 -right-1 w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-[#090d16]/90 border border-white/25 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer shadow"
              >
                {mapExpanded ? <X className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
              </button>
            </div>
          </div>

          {/* Side Aircraft / Tank Structural Damage Paperdoll (directly beneath Radar) */}
          {fly && (
            <div className="w-[146px] sm:w-[168px] rounded-md bg-[#090d16]/78 border border-white/15 px-2 py-1.5 shadow-lg pointer-events-none">
              <div className="flex items-center justify-between text-[10px] font-mono-num font-bold mb-1">
                <span className={isMegatronTank ? 'text-fuchsia-300' : 'text-slate-300'}>
                  {isMegatronTank ? 'CYBER-TANK' : 'AIRFRAME'}
                </span>
                <span className={dmgTextClass(hud.hullPct)}>HULL {hud.hullPct}%</span>
              </div>

              <div className="flex items-center gap-1.5">
                {isMegatronTank ? (
                  /* Top-Down Cybertronian Heavy Tank Damage Schematic SVG */
                  <svg viewBox="0 0 100 100" className="w-12 h-12 sm:w-14 sm:h-14 shrink-0" aria-hidden="true">
                    {/* Left Track Sponson */}
                    <rect
                      x="14"
                      y="20"
                      width="17"
                      height="64"
                      rx="3"
                      fill={lwCol}
                      fillOpacity="0.30"
                      stroke={lwCol}
                      strokeWidth="2"
                    />
                    <line x1="15" y1="30" x2="30" y2="30" stroke={lwCol} strokeWidth="1.2" />
                    <line x1="15" y1="42" x2="30" y2="42" stroke={lwCol} strokeWidth="1.2" />
                    <line x1="15" y1="54" x2="30" y2="54" stroke={lwCol} strokeWidth="1.2" />
                    <line x1="15" y1="66" x2="30" y2="66" stroke={lwCol} strokeWidth="1.2" />
                    <line x1="15" y1="76" x2="30" y2="76" stroke={lwCol} strokeWidth="1.2" />
                    {/* Right Track Sponson */}
                    <rect
                      x="69"
                      y="20"
                      width="17"
                      height="64"
                      rx="3"
                      fill={rwCol}
                      fillOpacity="0.30"
                      stroke={rwCol}
                      strokeWidth="2"
                    />
                    <line x1="70" y1="30" x2="85" y2="30" stroke={rwCol} strokeWidth="1.2" />
                    <line x1="70" y1="42" x2="85" y2="42" stroke={rwCol} strokeWidth="1.2" />
                    <line x1="70" y1="54" x2="85" y2="54" stroke={rwCol} strokeWidth="1.2" />
                    <line x1="70" y1="66" x2="85" y2="66" stroke={rwCol} strokeWidth="1.2" />
                    <line x1="70" y1="76" x2="85" y2="76" stroke={rwCol} strokeWidth="1.2" />
                    {/* Armored Main Tank Hull */}
                    <polygon
                      points="35,24 65,24 68,82 32,82"
                      fill={hullCol}
                      fillOpacity="0.28"
                      stroke={hullCol}
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    {/* Suspension / Reactor Core */}
                    <rect
                      x="38"
                      y="64"
                      width="24"
                      height="13"
                      rx="2"
                      fill={engCol}
                      fillOpacity="0.50"
                      stroke={engCol}
                      strokeWidth="1.5"
                    />
                    <circle cx="50" cy="70.5" r="3" fill={grCol} />
                    {/* Rotating Turret & Twin Fusion Cannon */}
                    <rect
                      x="46"
                      y="4"
                      width="8"
                      height="32"
                      rx="2"
                      fill={tlCol}
                      fillOpacity="0.48"
                      stroke={tlCol}
                      strokeWidth="1.7"
                    />
                    <polygon
                      points="39,34 61,34 63,56 56,62 44,62 37,56"
                      fill={tlCol}
                      fillOpacity="0.36"
                      stroke={tlCol}
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <circle cx="50" cy="48" r="4.5" fill={engCol} stroke={tlCol} strokeWidth="1.4" />
                  </svg>
                ) : (
                  /* Top-Down Fighter Damage Silhouette SVG */
                  <svg viewBox="0 0 100 100" className="w-12 h-12 sm:w-14 sm:h-14 shrink-0" aria-hidden="true">
                    {/* Left Wing */}
                    <polygon
                      points="45,35 7,62 10,69 44,58"
                      fill={lwCol}
                      fillOpacity="0.28"
                      stroke={lwCol}
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    {/* Right Wing */}
                    <polygon
                      points="55,35 93,62 90,69 56,58"
                      fill={rwCol}
                      fillOpacity="0.28"
                      stroke={rwCol}
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    {/* Tail Stabilizers */}
                    <polygon
                      points="46,74 27,89 31,93 47,85"
                      fill={tlCol}
                      fillOpacity="0.32"
                      stroke={tlCol}
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    <polygon
                      points="54,74 73,89 69,93 53,85"
                      fill={tlCol}
                      fillOpacity="0.32"
                      stroke={tlCol}
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    {/* Fuselage Spine */}
                    <polygon
                      points="50,6 56,28 56,82 50,89 44,82 44,28"
                      fill={hullCol}
                      fillOpacity="0.26"
                      stroke={hullCol}
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    {/* Engine Core */}
                    <rect
                      x="46.5"
                      y="61"
                      width="7"
                      height="21"
                      rx="1.5"
                      fill={engCol}
                      fillOpacity="0.55"
                      stroke={engCol}
                      strokeWidth="1.5"
                    />
                    {/* Landing Gear Struts */}
                    <line x1="50" y1="20" x2="50" y2="27" stroke={grCol} strokeWidth="2.4" strokeLinecap="round" />
                    <line x1="39" y1="53" x2="39" y2="61" stroke={grCol} strokeWidth="2.4" strokeLinecap="round" />
                    <line x1="61" y1="53" x2="61" y2="61" stroke={grCol} strokeWidth="2.4" strokeLinecap="round" />
                  </svg>
                )}

                {/* Component Percentages */}
                <div className="flex-1 grid grid-cols-2 gap-x-1 gap-y-0.5 text-[9.5px] font-mono-num font-bold tabular-nums">
                  <span className="text-slate-400">{isMegatronTank ? 'L-TRK' : 'LW'}</span>
                  <span className={`text-right ${dmgTextClass(hud.damage.leftWing * 100)}`}>
                    {Math.round(hud.damage.leftWing * 100)}%
                  </span>
                  <span className="text-slate-400">{isMegatronTank ? 'R-TRK' : 'RW'}</span>
                  <span className={`text-right ${dmgTextClass(hud.damage.rightWing * 100)}`}>
                    {Math.round(hud.damage.rightWing * 100)}%
                  </span>
                  <span className="text-slate-400">{isMegatronTank ? 'TUR' : 'TL'}</span>
                  <span className={`text-right ${dmgTextClass(hud.damage.tail * 100)}`}>
                    {Math.round(hud.damage.tail * 100)}%
                  </span>
                  <span className="text-slate-400">{isMegatronTank ? 'CORE' : 'ENG'}</span>
                  <span className={`text-right ${dmgTextClass(hud.damage.engine * 100)}`}>
                    {Math.round(hud.damage.engine * 100)}%
                  </span>
                  <span className="text-slate-400">{isMegatronTank ? 'SUSP' : 'GR'}</span>
                  <span className={`text-right ${dmgTextClass(hud.damage.gear * 100)}`}>
                    {Math.round(hud.damage.gear * 100)}%
                  </span>
                </div>
              </div>

              {(hud.engineOverheated || hud.gearBroken) && (
                <div className="mt-1 flex items-center gap-1 text-[9px] font-mono-num font-extrabold">
                  {hud.engineOverheated && (
                    <span className="px-1 py-0.5 rounded bg-red-600/85 text-white">ENG HOT</span>
                  )}
                  {hud.gearBroken && (
                    <span className="px-1 py-0.5 rounded bg-red-600/85 text-white">
                      {isMegatronTank ? 'TRK BRK' : 'GEAR BRK'}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ============================================================
          CONTEXTUAL TACTICAL ALERTS (RWR / Tanker Refuel / Wire)
         ============================================================ */}
      <div className="fixed top-[168px] md:top-3 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1.5 pointer-events-none w-[min(90vw,390px)]">
        {hud.inWater && (
          <div
            className={`px-3 py-1.5 rounded-md shadow-xl w-full max-w-[270px] border ${
              hud.drowning || hud.oxygenPct < 30
                ? 'bg-red-950/92 border-red-400 text-red-100'
                : 'bg-sky-950/90 border-cyan-400/60 text-cyan-50'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold mb-1">
              <span>
                {hud.drowning
                  ? 'تحذير الغرق! اصعد للسطح فوراً!'
                  : hud.underwater
                    ? 'تحت الماء — الأكسجين (O₂)'
                    : 'سباحة على سطح الماء'}
              </span>
              <span className="font-mono-num text-[11px]">{Math.round(hud.oxygenPct)}%</span>
            </div>
            <div className="h-1.5 rounded-sm bg-slate-950/80 border border-cyan-500/35 overflow-hidden">
              <div
                className={`h-full transition-[width] duration-75 ${
                  hud.oxygenPct < 30 ? 'bg-red-500' : 'bg-cyan-400'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, hud.oxygenPct))}%` }}
              />
            </div>
          </div>
        )}

        {fly && hud.missileAlert !== 'none' && (
          <button
            type="button"
            data-ui-interactive="true"
            onClick={onDeployFlares}
            className={`pointer-events-auto px-3.5 py-1.5 rounded-md border text-xs font-extrabold shadow-2xl flex items-center gap-2 cursor-pointer ${
              hud.missileAlert === 'incoming'
                ? 'bg-red-700/95 border-red-300 text-white'
                : 'bg-amber-600/92 border-amber-200 text-slate-950'
            }`}
          >
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              {hud.missileAlert === 'incoming'
                ? `صاروخ قادم (${hud.incomingMissileDistM}م) — اضغط لإطلاق المشاعل [G]`
                : 'إنذار قفل الرادار! (MISSILE LOCK)'}
            </span>
          </button>
        )}

        {fly && (hud.refuelConnected || hud.refuelAssist || hud.refuelDistanceM < 750 || hud.fuelPct < 30) && (
          <div
            className={`px-3 py-1.5 rounded-md shadow-xl w-full max-w-[290px] border transition-colors ${
              hud.refuelConnected
                ? 'bg-emerald-950/92 border-emerald-400 text-emerald-50'
                : hud.refuelAssist
                  ? 'bg-emerald-950/88 border-emerald-400/75 text-emerald-50'
                  : 'bg-[#090d16]/88 border-sky-400/50 text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-3 text-xs font-bold mb-1">
              <span className="flex items-center gap-1.5 text-sky-300">
                <Fuel className="w-3.5 h-3.5" />
                {hud.refuelConnected
                  ? 'التحام مكتمل — شحن الوقود'
                  : hud.refuelAssist
                    ? 'تثبيت تلقائي — مد الخرطوم'
                    : 'طائرة الصهريج KC-46'}
              </span>
              <span className="font-mono-num text-[11px] text-slate-200">{hud.refuelDistanceM}m</span>
            </div>
            {(hud.refuelConnected || hud.refuelAssist || hud.refuelDockPct > 0) && (
              <div className="h-1.5 rounded-sm bg-emerald-950/85 border border-emerald-500/40 overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-[width] duration-75"
                  style={{ width: `${hud.refuelConnected ? hud.fuelPct : hud.refuelDockPct}%` }}
                />
              </div>
            )}
          </div>
        )}

        {fly && hud.arrestedWire && (
          <div className="px-3.5 py-1.5 rounded-md bg-emerald-600/95 border border-emerald-200 text-white text-xs font-extrabold shadow-xl">
            تم الإمساك بكابل الإيقاف على الحاملة!
          </div>
        )}

        {fly && hud.bolterWarning && (
          <div className="px-3.5 py-1.5 rounded-md bg-red-600/95 border border-red-200 text-white text-xs font-extrabold shadow-xl">
            BOLTER! ارفع الدفع فوراً للتحليق!
          </div>
        )}

        {fly && hud.sonicBoomFlash > 0.2 && (
          <div
            className={`px-3.5 py-1.5 rounded-md border text-xs font-extrabold shadow-xl ${
              isMegatron
                ? 'bg-fuchsia-600/92 border-fuchsia-200 text-white'
                : 'bg-sky-500/90 border-white text-slate-950'
            }`}
          >
            اختراق حاجز الصوت! MACH {hud.machNumber.toFixed(2)}
          </div>
        )}
      </div>

      {/* Sami Speech Bubble */}
      {hud.bubble.visible && (
        <div
          className="fixed z-30 w-max max-w-[min(78vw,250px)] px-3.5 py-2 rounded-lg bg-white text-slate-900 text-xs sm:text-sm font-semibold shadow-xl text-center pointer-events-none"
          style={
            hud.bubble.onScreen
              ? {
                  left: `clamp(130px, ${hud.bubble.x}px, calc(100vw - 130px))`,
                  top: `${Math.max(105, hud.bubble.y)}px`,
                  transform: 'translate(-50%, -100%)',
                }
              : {
                  left: '50%',
                  bottom: '122px',
                  transform: 'translateX(-50%)',
                }
          }
        >
          {hud.bubble.text}
        </div>
      )}

      {/* Sami Chat Drawer */}
      {chatOpen && (
        <div
          data-ui-interactive="true"
          className="pointer-events-auto fixed top-16 left-1/2 -translate-x-1/2 w-[min(92vw,400px)] rounded-lg bg-[#090d16]/95 border border-white/15 shadow-2xl overflow-hidden z-40"
        >
          <div className="flex items-center justify-between px-4 py-2.5 bg-white/8 border-b border-white/10">
            <div>
              <span className="text-sm font-bold text-white">سامي</span>
              <span className="text-xs text-amber-300 mr-2">· {hud.samiMood}</span>
            </div>
            <button
              type="button"
              onClick={onToggleChat}
              className="text-slate-300 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            ref={chatListRef}
            className="max-h-52 overflow-y-auto p-3 flex flex-col gap-2 text-sm"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={`px-3 py-2 rounded-md max-w-[86%] leading-relaxed ${
                  m.sender === 'sami'
                    ? 'bg-white text-slate-900 self-start'
                    : 'bg-emerald-400 text-slate-950 font-semibold self-end'
                }`}
              >
                {m.text}
              </div>
            ))}
          </div>

          <div className="px-3 pb-2 flex items-center gap-1.5 flex-wrap">
            {QUICK_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => onSendChat(cmd)}
                className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                {cmd}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmitChat} className="flex items-center gap-2 p-2.5 border-t border-white/10">
            <input
              ref={chatInputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="اكتب أمراً أو رسالة لسامي..."
              className="flex-1 min-w-0 bg-white/10 text-white placeholder:text-slate-400 text-sm px-3 py-2 rounded-md border border-white/10 outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Center Action Prompt */}
      {hud.promptText && (
        <div className="fixed bottom-[114px] sm:bottom-[76px] left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-md bg-[#090d16]/85 border border-white/15 text-xs sm:text-sm font-bold text-white shadow-xl text-center max-w-[86vw] z-20">
          {hud.promptText}
        </div>
      )}

      {/* Crash Banner */}
      {hud.crashed && (
        <div className="fixed top-1/3 left-1/2 -translate-x-1/2 px-7 py-4 rounded-lg bg-red-900/92 border border-red-400/45 text-xl sm:text-2xl font-extrabold text-white shadow-2xl">
          انفجرت الطائرة — جارٍ إعادة التجهيز...
        </div>
      )}

      {/* ============================================================
          TOUCH-ONLY ANALOG FLIGHT CONTROLS (Tucked cleanly above hotbar corners)
         ============================================================ */}
      {hud.phase === 'playing' && isTouchDevice && (
        <>
          {/* Virtual Analog Joystick (Bottom-Left above hotbar) */}
          <div
            data-ui-interactive="true"
            className="fixed bottom-[96px] sm:bottom-[74px] left-3 pointer-events-auto"
            dir="ltr"
          >
            <div
              className="relative w-24 h-24 rounded-full bg-white/10 border border-white/35 touch-none shadow-lg"
              onPointerDown={(e) => {
                e.stopPropagation();
                stickPtrId.current = e.pointerId;
                e.currentTarget.setPointerCapture(e.pointerId);
                const rect = e.currentTarget.getBoundingClientRect();
                const R = rect.width / 2 - 14;
                let dx = (e.clientX - (rect.left + rect.width / 2)) / R;
                let dy = (e.clientY - (rect.top + rect.height / 2)) / R;
                const m = Math.hypot(dx, dy);
                if (m > 1) {
                  dx /= m;
                  dy /= m;
                }
                if (stickKnobRef.current) {
                  stickKnobRef.current.style.transform = `translate(${dx * R}px, ${dy * R}px)`;
                }
                onAnalog(dx, -dy, true);
              }}
              onPointerMove={(e) => {
                if (e.pointerId !== stickPtrId.current) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const R = rect.width / 2 - 14;
                let dx = (e.clientX - (rect.left + rect.width / 2)) / R;
                let dy = (e.clientY - (rect.top + rect.height / 2)) / R;
                const m = Math.hypot(dx, dy);
                if (m > 1) {
                  dx /= m;
                  dy /= m;
                }
                if (stickKnobRef.current) {
                  stickKnobRef.current.style.transform = `translate(${dx * R}px, ${dy * R}px)`;
                }
                onAnalog(dx, -dy, true);
              }}
              onPointerUp={(e) => {
                if (e.pointerId !== stickPtrId.current) return;
                stickPtrId.current = -1;
                if (stickKnobRef.current) stickKnobRef.current.style.transform = '';
                onAnalog(0, 0, false);
              }}
              onPointerCancel={() => {
                stickPtrId.current = -1;
                if (stickKnobRef.current) stickKnobRef.current.style.transform = '';
                onAnalog(0, 0, false);
              }}
            >
              <span className="absolute top-1.5 left-1/2 -translate-x-1/2 text-[9px] text-white/55 pointer-events-none">▲</span>
              <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[9px] text-white/55 pointer-events-none">▼</span>
              <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] text-white/55 pointer-events-none">◀</span>
              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] text-white/55 pointer-events-none">▶</span>
              <div
                ref={stickKnobRef}
                className="absolute left-1/2 top-1/2 w-9 h-9 -ml-[18px] -mt-[18px] rounded-full bg-white/42 border border-white/55 pointer-events-none shadow"
              />
            </div>
          </div>

          {/* Touch Throttle + Rudder Sliders (Bottom-Right above hotbar) */}
          {fly && (
            <div
              data-ui-interactive="true"
              className="fixed bottom-[96px] sm:bottom-[74px] right-3 flex flex-col items-end gap-2 pointer-events-auto"
              dir="ltr"
            >
              <div
                className="relative w-24 h-7 rounded-md bg-[#090d16]/76 border border-white/30 touch-none"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  rudPtrId.current = e.pointerId;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const r = e.currentTarget.getBoundingClientRect();
                  const half = r.width / 2 - 12;
                  const v = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / half));
                  if (rudKnobRef.current) rudKnobRef.current.style.transform = `translateX(${v * half}px)`;
                  onRudderAnalog(v);
                }}
                onPointerMove={(e) => {
                  if (e.pointerId !== rudPtrId.current) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const half = r.width / 2 - 12;
                  const v = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / half));
                  if (rudKnobRef.current) rudKnobRef.current.style.transform = `translateX(${v * half}px)`;
                  onRudderAnalog(v);
                }}
                onPointerUp={() => {
                  rudPtrId.current = -1;
                  if (rudKnobRef.current) rudKnobRef.current.style.transform = '';
                  onRudderAnalog(0);
                }}
                onPointerCancel={() => {
                  rudPtrId.current = -1;
                  if (rudKnobRef.current) rudKnobRef.current.style.transform = '';
                  onRudderAnalog(0);
                }}
              >
                <span className="absolute inset-0 flex items-center justify-center text-[8px] font-mono-num text-white/45 pointer-events-none">
                  RUDDER
                </span>
                <div
                  ref={rudKnobRef}
                  className="absolute left-1/2 top-1/2 w-5 h-5 -ml-2.5 -mt-2.5 rounded-sm bg-white/60 pointer-events-none"
                />
              </div>

              <div
                className="relative w-9 h-28 rounded-md bg-[#090d16]/76 border border-white/30 overflow-hidden touch-none"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  thrPtrId.current = e.pointerId;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const r = e.currentTarget.getBoundingClientRect();
                  onTouchThrottle(1 - (e.clientY - r.top) / r.height);
                }}
                onPointerMove={(e) => {
                  if (e.pointerId !== thrPtrId.current) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  onTouchThrottle(1 - (e.clientY - r.top) / r.height);
                }}
                onPointerUp={(e) => {
                  if (e.pointerId === thrPtrId.current) thrPtrId.current = -1;
                }}
                onPointerCancel={(e) => {
                  if (e.pointerId === thrPtrId.current) thrPtrId.current = -1;
                }}
              >
                <div
                  className="absolute left-0 right-0 bottom-0 bg-emerald-400/75 pointer-events-none"
                  style={{ height: `${hud.throttlePct}%` }}
                />
                <span className="absolute top-1 left-0 right-0 text-center text-[9px] font-mono-num font-bold text-white pointer-events-none">
                  THR
                </span>
              </div>
            </div>
          )}
        </>
      )}

      {/* ============================================================
          BOTTOM-CENTER: SINGLE NON-OVERLAPPING TACTICAL HOTBAR
          Clear labeled buttons with hotkey indicators
         ============================================================ */}
      {hud.phase === 'playing' && (
        <div
          data-ui-interactive="true"
          className="fixed bottom-2 sm:bottom-3.5 left-1/2 -translate-x-1/2 pointer-events-auto flex items-center justify-center flex-wrap gap-1 sm:gap-1.5 w-max max-w-[96vw] px-1.5 py-1 sm:px-2 sm:py-1.5 rounded-lg bg-[#090d16]/82 border border-white/15 shadow-2xl"
          dir="rtl"
        >
          {fly && (
            <>
              {/* Missiles [X] */}
              <button
                type="button"
                onClick={onFireMissile}
                disabled={!hud.hasMissiles || !missileReady}
                title="إطلاق صاروخ تتبعي (X)"
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-45 ${
                  hud.lockTargetName && missileReady
                    ? 'bg-red-600/90 border-red-300 text-white'
                    : 'bg-white/8 border-white/20 hover:bg-white/16 text-white'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>صاروخ</span>
                <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-slate-200" dir="ltr">
                  {missileReady ? 'X' : `${hud.missileCooldownPct}%`}
                </span>
              </button>

              {/* Bomb / Fusion Cannon [B] */}
              <button
                type="button"
                onClick={onDropBomb}
                disabled={!hud.hasBombs || !bombReady}
                title={isMegatron ? 'مدفع فيوجن (B)' : 'قصف أرضي (B)'}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-45 ${
                  isMegatron
                    ? 'bg-purple-900/65 border-purple-400/55 hover:bg-purple-800/75 text-purple-100'
                    : 'bg-white/8 border-white/20 hover:bg-white/16 text-white'
                }`}
              >
                <Zap className="w-3.5 h-3.5 shrink-0" />
                <span>{isMegatron ? 'فيوجن' : 'قصف'}</span>
                <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-slate-200" dir="ltr">
                  {bombReady ? 'B' : `${hud.bombCooldownPct}%`}
                </span>
              </button>

              {/* Nuclear Bomb [N] */}
              {hud.hasNuke && (
                <button
                  type="button"
                  onClick={onDropNuke}
                  disabled={!nukeReady}
                  title="إسقاط قنبلة نووية (N)"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-extrabold transition-colors cursor-pointer disabled:opacity-45 bg-amber-950/85 border-amber-400/75 hover:bg-amber-900/90 text-amber-200"
                >
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 shrink-0 fill-amber-400" aria-hidden="true">
                    <circle cx="12" cy="12" r="2.2" />
                    <path d="M12 2a10 10 0 0 0-8.66 5l4.33 2.5A5 5 0 0 1 12 7V2zm8.66 5A10 10 0 0 0 12 2v5a5 5 0 0 1 4.33 2.5L20.66 7zM12 17a5 5 0 0 1-4.33-2.5L3.34 17A10 10 0 0 0 20.66 17l-4.33-2.5A5 5 0 0 1 12 17z" />
                  </svg>
                  <span>نووية ({hud.nukesLeft})</span>
                  <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-amber-300" dir="ltr">
                    {nukeReady ? 'N' : `${hud.nukeCooldownPct}%`}
                  </span>
                </button>
              )}

              {/* Flares [G] */}
              {hud.flaresCount > 0 && (
                <button
                  type="button"
                  onClick={onDeployFlares}
                  disabled={!flaresReady}
                  title="إطلاق مشاعل حرارية (G)"
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-45 ${
                    hud.missileAlert !== 'none'
                      ? 'bg-amber-400 border-white text-slate-950'
                      : 'bg-white/8 border-white/20 hover:bg-white/16 text-amber-300'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5 shrink-0" />
                  <span>مشاعل ({hud.flaresCount})</span>
                  <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-slate-200" dir="ltr">
                    G
                  </span>
                </button>
              )}

              {/* Megatron Tank/Jet Transform [T] */}
              {isMegatron && (
                <button
                  type="button"
                  onClick={onToggleMegatronTransform}
                  title="التحول بين طائرة ودبابة (T)"
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer ${
                    hud.megatronTankMode
                      ? 'bg-purple-600/90 border-fuchsia-300 text-white'
                      : 'bg-purple-950/75 border-purple-400/55 hover:bg-purple-900/75 text-purple-100'
                  }`}
                >
                  <span>{hud.megatronTankMode ? 'وضع: دبابة' : 'تحوّل: طائرة'}</span>
                  <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-fuchsia-200" dir="ltr">
                    T
                  </span>
                </button>
              )}

              {/* Tailhook [H] */}
              <button
                type="button"
                onClick={onToggleTailhook}
                title="خطاف الهبوط للحاملة (H)"
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer ${
                  hud.tailhookDown
                    ? 'bg-emerald-500 border-emerald-200 text-slate-950'
                    : 'bg-white/8 border-white/20 hover:bg-white/16 text-white'
                }`}
              >
                <Anchor className="w-3.5 h-3.5 shrink-0" />
                <span>خطاف</span>
                <span className="font-mono-num text-[10px] px-1 rounded bg-black/35" dir="ltr">
                  H
                </span>
              </button>

              {/* Auto-Level [L] */}
              <button
                type="button"
                onClick={onToggleAutoLevel}
                title="توازن الأجنحة التلقائي (L)"
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer ${
                  hud.autoLevel
                    ? 'bg-sky-500/85 border-sky-200 text-slate-950'
                    : 'bg-white/8 border-white/20 hover:bg-white/16 text-white'
                }`}
              >
                <span>توازن</span>
                <span className="font-mono-num text-[10px] px-1 rounded bg-black/35" dir="ltr">
                  L
                </span>
              </button>

              {/* Afterburner / Boost [Shift] */}
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onVirtualKey('ShiftLeft', true);
                }}
                onPointerUp={() => onVirtualKey('ShiftLeft', false)}
                onPointerCancel={() => onVirtualKey('ShiftLeft', false)}
                title="دفع كامل وحارق لاحق (Shift)"
                className={`touch-none flex items-center gap-1 px-2 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer ${
                  hud.afterburner
                    ? 'bg-amber-500 border-amber-200 text-slate-950'
                    : 'bg-white/8 border-white/20 hover:bg-white/16 text-white'
                }`}
              >
                <ChevronsUp className="w-3.5 h-3.5 shrink-0" />
                <span>دفع</span>
              </button>
            </>
          )}

          {walk && (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = !sprintOn;
                  setSprintOn(next);
                  onVirtualKey('ShiftLeft', next);
                }}
                title={hud.inWater ? 'سباحة سريعة (Shift)' : 'جري سريع (Shift)'}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer ${
                  sprintOn
                    ? 'bg-amber-500 border-amber-200 text-slate-950'
                    : 'bg-white/8 border-white/20 hover:bg-white/16 text-white'
                }`}
              >
                <ChevronsUp className="w-3.5 h-3.5 shrink-0" />
                <span>{hud.inWater ? 'سباحة سريعة' : 'جري'}</span>
                <span className="font-mono-num text-[10px] px-1 rounded bg-black/35" dir="ltr">
                  Shift
                </span>
              </button>

              {hud.inWater && (
                <>
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onVirtualKey('Space', true);
                    }}
                    onPointerUp={() => onVirtualKey('Space', false)}
                    onPointerCancel={() => onVirtualKey('Space', false)}
                    className="touch-none flex items-center gap-1 px-2.5 py-1.5 rounded-md border bg-cyan-600/80 border-cyan-300 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <span>صعود للسطح</span>
                  </button>
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onVirtualKey('KeyC', true);
                    }}
                    onPointerUp={() => onVirtualKey('KeyC', false)}
                    onPointerCancel={() => onVirtualKey('KeyC', false)}
                    className="touch-none flex items-center gap-1 px-2.5 py-1.5 rounded-md border bg-slate-800/85 border-cyan-500/45 text-cyan-100 text-[11px] font-bold cursor-pointer"
                  >
                    <span>غوص</span>
                  </button>
                </>
              )}
            </>
          )}

          {skydive && (
            <button
              type="button"
              onClick={onDeployParachute}
              title="فتح المظلة (Space)"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-emerald-500 border-emerald-200 text-slate-950 text-[11px] font-extrabold cursor-pointer"
            >
              <Umbrella className="w-3.5 h-3.5 shrink-0" />
              <span>{hud.parachuteOpen ? 'مظلة مفتوحة' : 'فتح المظلة'}</span>
            </button>
          )}

          {/* Camera [V] */}
          {fly && (
            <button
              type="button"
              onClick={onCycleCamera}
              title="تبديل زاوية الكاميرا (V)"
              className="flex items-center gap-1.5 px-2 py-1.5 rounded-md border bg-white/8 border-white/20 hover:bg-white/16 text-white text-[11px] font-bold transition-colors cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>كاميرا</span>
              <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-slate-200" dir="ltr">
                V
              </span>
            </button>
          )}

          {/* Board / Exit / Eject [F] */}
          {!hud.boarding && !skydive && (
            <button
              type="button"
              onClick={onToggleBoard}
              title={fly ? (hud.onGround ? 'نزول من الطائرة (F)' : 'قفز بالمظلة (F)') : 'ركوب الطائرة (F)'}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border bg-white/8 border-white/20 hover:bg-white/16 text-white text-[11px] font-bold transition-colors cursor-pointer"
            >
              <span>{fly ? (hud.onGround ? 'نزول' : 'قفز') : 'ركوب'}</span>
              <span className="font-mono-num text-[10px] px-1 rounded bg-black/45 text-slate-200" dir="ltr">
                F
              </span>
            </button>
          )}
        </div>
      )}

      {/* Pause Modal */}
      {hud.phase === 'paused' && (
        <div
          data-ui-interactive="true"
          className="pointer-events-auto fixed inset-0 bg-slate-950/78 flex items-center justify-center p-4 z-50"
        >
          <div className="w-full max-w-md rounded-lg bg-[#090d16] border border-white/15 p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-white">إيقاف مؤقت</h2>
              <span className="text-xs text-amber-400 font-semibold">{hud.aircraftNameAr}</span>
            </div>

            <div className="rounded-md bg-white/5 border border-white/10 p-3.5 text-xs text-slate-300 space-y-1.5 leading-relaxed">
              <div><strong className="text-white">W / S:</strong> رفع وخفض الأنف (أو المشي وتوجيه المظلة)</div>
              <div><strong className="text-white">A / D:</strong> الميلان والالتفاف · <strong className="text-white">Q / E:</strong> توجيه الدفة</div>
              <div><strong className="text-white">Shift / C:</strong> زيادة وتقليل الدفع (أو جري سريع سيراً)</div>
              <div><strong className="text-white">X / B / N:</strong> صاروخ تتبعي / قصف / قنبلة نووية · <strong className="text-white">T:</strong> تحوّل</div>
              <div><strong className="text-white">G / H / V:</strong> مشاعل / خطاف الحاملة / تبديل القمرة · <strong className="text-white">L:</strong> توازن · <strong className="text-white">F:</strong> قفز · <strong className="text-white">Space / C:</strong> سباحة وغوص</div>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={onResume}
                className="w-full py-3 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm cursor-pointer"
              >
                متابعة الطيران
              </button>
              <button
                type="button"
                onClick={onToggleFastMode}
                className={`w-full py-2.5 rounded-md font-bold text-sm cursor-pointer ${
                  fastMode
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-white/10 hover:bg-white/15 text-white'
                }`}
              >
                {fastMode ? 'وضع الأداء الفائق (60 FPS): مفعل' : 'تفعيل وضع الأداء الفائق (إيقاف الظلال)'}
              </button>
              <button
                type="button"
                onClick={onResetRunway}
                className="w-full py-2.5 rounded-md bg-white/10 hover:bg-white/15 text-white font-bold text-sm cursor-pointer"
              >
                إعادة الإقلاع من المدرج
              </button>
              <button
                type="button"
                onClick={onOpenLobby}
                className="w-full py-2.5 rounded-md bg-white/10 hover:bg-white/15 text-amber-300 font-bold text-sm cursor-pointer"
              >
                العودة إلى لوبي الطائرات
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
