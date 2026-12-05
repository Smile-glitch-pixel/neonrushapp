import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  BarChart3,
  Crown,
  Gamepad2,
  Gift,
  Globe2,
  Handshake,
  HelpCircle,
  UserRound,
  Play,
  RotateCcw,
  Settings2,
  Share2,
  ShoppingBag,
  Sparkles,
  Target,
} from "lucide-react";
import { LANGS, type Lang, t } from "@/lib/i18n";
import {
  MODES,
  SKINS,
  PASS_TIERS,
  PASS_XP_PER_TIER,
  PASS_REWARDS,
  REWARD_MULT,
  loadProg,
  saveProg,
  defaultProg,
  refreshMissionsIfNeeded,
  findTemplate,
  RARITY_FX,
  RARITY_COLOR,
  DAILY_LOGIN_REWARDS,
  HALLOWEEN_EVENT_END,
  HALLOWEEN_EVENT_START,
  HALLOWEEN_REWARDS,
  SKIN_POWER_BALANCE,
  skinPowerFor,
  rollChestReward,
  CHEST_COST,
  type GameMode,
  type Progression,
  type SkinId,
  type MissionStat,
  type Rarity,
  type SkinPowerId,
  type BackgroundStyleId,
  type OrbStyleId,
  type SpikeStyleId,
  type VisualCategory,
  VISUAL_SHOP_ITEMS,
} from "@/lib/neon-progression";
import { supabase } from "@/integrations/supabase/client";
import { pullPlayerState, pushPlayerState } from "@/lib/player-sync.functions";
import { createBackground, drawBackground } from "@/lib/render";
import { useDuo } from "@/hooks/useDuo";
import DuoLobby from "@/components/DuoLobby";
import DuoPartnerCard from "@/components/DuoPartnerCard";
import { duoMsUntilGo } from "@/lib/duo-timing";
import { mergeProg, progToRemote } from "@/lib/prog-sync";
import {
  submitScore,
  fetchLeaderboard,
  fetchMyRank,
  fetchMyBests,
  type LeaderboardMode,
} from "@/lib/leaderboard.functions";
import {
  fetchPublicProfile,
  getMyProfile,
  setDisplayName,
  NAME_RE,
  type PublicPlayerProfile,
} from "@/lib/profile.functions";
import {
  POWERS,
  POWER_MAP,
  POWER_IDS,
  rollPower,
  emptyTimers,
  type PowerId,
  type PowerTimers,
} from "@/lib/powerups";
import {
  emptyLoadout,
  DAILY_CHEST_LIMIT,
  chestDayKey,
  msUntilChestReset,
  type Loadout,
} from "@/lib/perks";
import { useNotifications } from "@/hooks/useNotifications";
import NeonNotifications from "@/components/NeonNotifications";
import NicknameGate from "@/components/NicknameGate";
import NotifBadge from "@/components/NotifBadge";
import { useBadges, type BadgeSignal } from "@/hooks/useBadges";
import { getDeviceId } from "@/lib/guest";
import { guestClaimName, guestSubmitScore, guestBests, guestMyRank } from "@/lib/guest.functions";

/** Statistiques de carrière : `best*` prend le maximum, le reste s'accumule. */
const bumpStats = (
  cur: Record<string, number> | undefined,
  delta: Record<string, number>,
): Record<string, number> => {
  const st: Record<string, number> = { ...(cur ?? {}) };
  for (const [k, v] of Object.entries(delta)) {
    if (!v) continue;
    st[k] = k.startsWith("best") ? Math.max(st[k] ?? 0, v) : (st[k] ?? 0) + v;
  }
  return st;
};

const formatPlayTime = (milliseconds: number): string => {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m`
    : minutes > 0
      ? `${minutes}m ${seconds}s`
      : `${seconds}s`;
};

const RIFT_PERIOD_MS = 26_000;
const RIFT_WARNING_MS = 3_000;
const RIFT_ACTIVE_MS = 9_000;
const RIFT_WARNING_START_MS = RIFT_PERIOD_MS - RIFT_ACTIVE_MS - RIFT_WARNING_MS;
const RIFT_ACTIVE_START_MS = RIFT_PERIOD_MS - RIFT_ACTIVE_MS;

const isSurgeWave = (elapsedMs: number) => {
  return elapsedMs % RIFT_PERIOD_MS >= RIFT_ACTIVE_START_MS;
};

const isSurgeTelegraph = (elapsedMs: number) => {
  const phase = elapsedMs % RIFT_PERIOD_MS;
  return phase >= RIFT_WARNING_START_MS && phase < RIFT_ACTIVE_START_MS;
};

/* ----------------------------- Audio Engine ----------------------------- */
class AudioEngine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  musicGain: GainNode | null = null;
  sfxGain: GainNode | null = null;
  started = false;
  muted = false;
  private musicTimer: number | null = null;
  private step = 0;
  private nextMusicTime = 0;
  private starting: Promise<void> | null = null;

  ensure() {
    if (this.ctx) return;
    const AC =
      (
        window as unknown as {
          AudioContext: typeof AudioContext;
          webkitAudioContext?: typeof AudioContext;
        }
      ).AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.42;
    this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.5;
    this.sfxGain.connect(this.master);
  }
  async start() {
    this.ensure();
    if (!this.ctx) return;
    if (this.started) {
      if (this.ctx.state === "suspended") await this.ctx.resume();
      return;
    }
    if (this.starting) return this.starting;
    this.starting = (async () => {
      if (this.ctx?.state === "suspended") await this.ctx.resume();
      if (!this.started) {
        this.started = true;
        this.scheduleMusic();
      }
    })();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }
  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
  }
  private scheduleMusic() {
    if (!this.ctx || !this.musicGain) return;
    const sixteenth = 60 / 120 / 4;
    const roots = [110, 87.31, 130.81, 98];
    const hook = [12, 15, 19, 22, 24, 22, 19, 15, 12, 15, 19, 24, 22, 19, 15, 10];
    const scheduler = () => {
      if (!this.ctx || !this.musicGain) return;
      const horizon = this.ctx.currentTime + 0.12;
      while (this.nextMusicTime < horizon) {
        const at = this.nextMusicTime;
        const beat = this.step % 16;
        const bar = Math.floor(this.step / 16);
        const root = roots[bar % roots.length];
        const note = hook[beat];

        if (beat % 4 === 0) {
          this.playTone({
            freq: root / 2,
            dur: 0.34,
            type: "triangle",
            gain: 0.24,
            dest: this.musicGain,
            at,
            filter: 320,
          });
          this.playTone({
            freq: root,
            dur: beat === 0 ? 1.35 : 0.25,
            type: "sine",
            gain: beat === 0 ? 0.045 : 0.025,
            dest: this.musicGain,
            at,
            filter: 700,
          });
        }

        if ([0, 3, 6, 8, 11, 14].includes(beat)) {
          const octave = beat === 0 || beat === 8 ? 2 : 3;
          this.playTone({
            freq: root * Math.pow(2, octave) * Math.pow(2, note / 12),
            dur: beat % 4 === 3 ? 0.16 : 0.22,
            type: "triangle",
            gain: beat === 0 || beat === 8 ? 0.105 : 0.075,
            dest: this.musicGain,
            at,
            filter: 2600,
          });
        }

        if (beat === 0 || beat === 8) {
          this.playTone({
            freq: 125,
            dur: 0.16,
            type: "sine",
            gain: 0.28,
            dest: this.musicGain,
            at,
            slideTo: 42,
            filter: 500,
          });
        } else if (beat === 4 || beat === 12) {
          this.noiseHit(0.09, 0.09, this.musicGain, at);
        } else if (beat % 4 === 2) {
          this.noiseHit(0.025, 0.025, this.musicGain, at);
        }

        this.step++;
        this.nextMusicTime += sixteenth;
      }
    };
    this.nextMusicTime = this.ctx.currentTime + 0.04;
    scheduler();
    this.musicTimer = window.setInterval(scheduler, 25);
  }
  private playTone(o: {
    freq: number;
    dur: number;
    type?: OscillatorType;
    gain?: number;
    dest?: AudioNode;
    at?: number;
    filter?: number;
    slideTo?: number;
  }) {
    if (!this.ctx) return;
    const tt = o.at ?? this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(o.freq, tt);
    if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideTo), tt + o.dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, tt);
    g.gain.linearRampToValueAtTime(o.gain ?? 0.2, tt + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, tt + o.dur);
    if (o.filter) {
      const f = this.ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = o.filter;
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(o.dest ?? this.sfxGain ?? this.master!);
    osc.start(tt);
    osc.stop(tt + o.dur + 0.02);
  }
  private noiseHit(dur: number, gain: number, dest: AudioNode, at?: number) {
    if (!this.ctx) return;
    const tt = at ?? this.ctx.currentTime;
    const buffer = this.ctx.createBuffer(
      1,
      Math.floor(this.ctx.sampleRate * dur),
      this.ctx.sampleRate,
    );
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 6000;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(hp);
    hp.connect(g);
    g.connect(dest);
    src.start(tt);
  }
  pickup(combo: number) {
    if (!this.ctx) return;
    const base = 660 + Math.min(combo, 20) * 40;
    this.playTone({ freq: base, dur: 0.12, type: "triangle", gain: 0.25 });
    this.playTone({
      freq: base * 1.5,
      dur: 0.14,
      type: "sine",
      gain: 0.18,
      at: this.ctx.currentTime + 0.02,
    });
  }
  power() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    for (let i = 0; i < 6; i++)
      this.playTone({
        freq: 300 + i * 180,
        dur: 0.09,
        type: "square",
        gain: 0.15,
        at: tt + i * 0.04,
      });
  }
  legendarySound() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    // Rising majestic arpeggio + sparkle
    const notes = [261, 329, 392, 523, 659, 784, 1046];
    notes.forEach((f, i) => {
      this.playTone({ freq: f, dur: 0.35, type: "triangle", gain: 0.28, at: tt + i * 0.07 });
      this.playTone({ freq: f * 2, dur: 0.25, type: "sine", gain: 0.15, at: tt + i * 0.07 + 0.02 });
    });
    this.noiseHit(0.4, 0.18, this.sfxGain ?? this.master!, tt + 0.5);
  }
  mythicSound() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    // Deep boom + shimmering ascending pad + bell
    this.playTone({ freq: 55, dur: 1.2, type: "sawtooth", gain: 0.5, at: tt, filter: 400 });
    this.playTone({ freq: 82, dur: 1.2, type: "square", gain: 0.3, at: tt, filter: 500 });
    const notes = [523, 659, 784, 1046, 1318, 1568, 2093];
    notes.forEach((f, i) => {
      this.playTone({ freq: f, dur: 0.6, type: "sine", gain: 0.22, at: tt + 0.15 + i * 0.09 });
      this.playTone({
        freq: f * 1.5,
        dur: 0.4,
        type: "triangle",
        gain: 0.12,
        at: tt + 0.2 + i * 0.09,
      });
    });
    // Bell hits
    [0.1, 0.55, 1.0].forEach((d) => {
      this.playTone({ freq: 1568, dur: 0.5, type: "sine", gain: 0.35, at: tt + d });
      this.playTone({ freq: 2093, dur: 0.5, type: "sine", gain: 0.25, at: tt + d });
    });
    this.noiseHit(0.8, 0.25, this.sfxGain ?? this.master!, tt + 0.05);
  }
  hit() {
    if (!this.ctx) return;
    this.playTone({ freq: 220, dur: 0.35, type: "sawtooth", gain: 0.35, slideTo: 55, filter: 900 });
    this.noiseHit(0.25, 0.4, this.sfxGain ?? this.master!);
  }
  gameover() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    [440, 330, 262, 196].forEach((f, i) =>
      this.playTone({ freq: f, dur: 0.35, type: "sawtooth", gain: 0.25, at: tt + i * 0.12 }),
    );
  }
  /** Power-up spécifique : timbre différent selon l'identité */
  powerUp(id: string) {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    const map: Record<string, number[]> = {
      shield: [392, 523, 659],
      slow: [659, 523, 392, 330],
      x2: [523, 659, 784, 1046],
      magnet: [440, 554, 660],
      boost: [330, 494, 740, 988],
      second: [262, 392, 523, 784, 1046],
    };
    (map[id] ?? [440, 660]).forEach((f, i) =>
      this.playTone({
        freq: f,
        dur: 0.16,
        type: id === "boost" ? "square" : "triangle",
        gain: 0.22,
        at: tt + i * 0.05,
      }),
    );
  }
  /** Fin d'un effet : descente courte */
  expire() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    this.playTone({ freq: 520, dur: 0.22, type: "sine", gain: 0.16, at: tt, slideTo: 180 });
  }
  countBeep(last: boolean) {
    if (!this.ctx) return;
    this.playTone({ freq: last ? 880 : 520, dur: last ? 0.35 : 0.14, type: "square", gain: 0.22 });
  }
  record() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    [784, 988, 1175, 1568].forEach((f, i) => {
      this.playTone({ freq: f, dur: 0.3, type: "triangle", gain: 0.26, at: tt + i * 0.08 });
      this.playTone({ freq: f * 2, dur: 0.2, type: "sine", gain: 0.12, at: tt + i * 0.08 + 0.02 });
    });
  }
  reviveTick(p: number) {
    if (!this.ctx) return;
    this.playTone({ freq: 300 + p * 500, dur: 0.06, type: "sine", gain: 0.14 });
  }
  reviveDone() {
    if (!this.ctx) return;
    const tt = this.ctx.currentTime;
    this.playTone({ freq: 110, dur: 0.5, type: "sawtooth", gain: 0.3, filter: 600 });
    [523, 784, 1046, 1568].forEach((f, i) =>
      this.playTone({ freq: f, dur: 0.45, type: "triangle", gain: 0.26, at: tt + 0.08 + i * 0.07 }),
    );
    this.noiseHit(0.35, 0.2, this.sfxGain ?? this.master!, tt);
  }
  dispose() {
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.musicTimer = null;
    this.ctx?.close();
    this.ctx = null;
    this.started = false;
  }
}

/* ----------------------------- Types ----------------------------- */
type Vec = { x: number; y: number };
type Entity = Vec & {
  id: string;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  kind: "orb" | "bonusOrb" | "hazard" | "power" | "particle" | "pumpkin" | "ghost" | "vault";
  color: string;
  power?: PowerId;
  angle?: number;
  spin?: number;
};
/** Onde de choc (activation, impact, réanimation) */
type Wave = {
  x: number;
  y: number;
  r: number;
  maxR: number;
  life: number;
  maxLife: number;
  color: string;
  width: number;
};
/** Texte flottant (score, combo, power-up) */
type Popup = {
  x: number;
  y: number;
  text: string;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  vy: number;
};
const vibrate = (pattern: number | number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* noop */
  }
};
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const dist2 = (a: Vec, b: Vec) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const visualStyle = (category: VisualCategory, id: string) =>
  VISUAL_SHOP_ITEMS[category].find((item) => item.id === id) ?? VISUAL_SHOP_ITEMS[category][0]!;
const colorWithAlpha = (hex: string, alpha: number) => {
  const value = hex.slice(1);
  const number = Number.parseInt(value, 16);
  return `rgba(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}, ${alpha})`;
};
const tracePolygon = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  sides: number,
  rotation = 0,
) => {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = rotation + (i / sides) * Math.PI * 2;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
};
const traceStar = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerRadius: number,
  innerRadius: number,
  points: number,
  rotation = 0,
) => {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = rotation + (i / (points * 2)) * Math.PI * 2;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
};

const LANG_KEY = "neon-rush-lang";
const TUTORIAL_KEY = "neon-rush-tutorial-seen";
const TUTORIAL_STEPS = [
  { icon: "⌖", title: "tutorialMovementTitle", body: "tutorialMovementBody" },
  { icon: "✦", title: "tutorialOrbsTitle", body: "tutorialOrbsBody" },
  { icon: "⚠", title: "tutorialHazardsTitle", body: "tutorialHazardsBody" },
  { icon: "✧", title: "tutorialPickupsTitle", body: "tutorialPickupsBody" },
  { icon: "⚡", title: "tutorialSkinPowerTitle", body: "tutorialSkinPowerBody" },
  { icon: "🎮", title: "tutorialModesTitle", body: "tutorialModesBody" },
  { icon: "◈", title: "tutorialSkinsTitle", body: "tutorialSkinsBody" },
  { icon: "🎁", title: "tutorialProgressTitle", body: "tutorialProgressBody" },
  { icon: "🛍", title: "tutorialShopTitle", body: "tutorialShopBody" },
  { icon: "🌍", title: "tutorialRankTitle", body: "tutorialRankBody" },
  { icon: "👤", title: "tutorialProfileTitle", body: "tutorialProfileBody" },
  { icon: "🤝", title: "tutorialDuoTitle", body: "tutorialDuoBody" },
  { icon: "🎃", title: "tutorialEventTitle", body: "tutorialEventBody" },
  { icon: "⚙", title: "tutorialSettingsTitle", body: "tutorialSettingsBody" },
] as const;
const SKIN_POWER_UI: Record<SkinPowerId, { key: string; icon: string }> = {
  magnet: { key: "skinPowerMagnet", icon: "✥" },
  combo: { key: "skinPowerCombo", icon: "✦" },
  lucky: { key: "skinPowerLucky", icon: "✧" },
  guardian: { key: "skinPowerShield", icon: "⬡" },
  score: { key: "skinPowerScore", icon: "◇" },
  cosmetic: { key: "skinPowerCosmetic", icon: "✨" },
};
/* ----------------------------- Component ----------------------------- */
export default function NeonRush() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<AudioEngine>(new AudioEngine());

  const [lang, setLang] = useState<Lang>("fr");
  const [utcDay, setUtcDay] = useState(() => chestDayKey());
  const [introVisible, setIntroVisible] = useState(true);
  const [tutorialVisible, setTutorialVisible] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const tutorialPendingRef = useRef(false);
  const [prog, setProg] = useState<Progression>(() => defaultProg());
  const [mode, setMode] = useState<GameMode>("classic");
  const [halloweenRun, setHalloweenRun] = useState(false);
  const [halloweenRunPumpkins, setHalloweenRunPumpkins] = useState(0);
  const [running, setRunning] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [skinPowerCooldownUi, setSkinPowerCooldownUi] = useState(0);
  const [skinPowerActiveUi, setSkinPowerActiveUi] = useState(0);
  const [muted, setMuted] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [relicsCarried, setRelicsCarried] = useState(0);
  const [relicsDelivered, setRelicsDelivered] = useState(0);
  const [rewardEarned, setRewardEarned] = useState<{
    coins: number;
    xp: number;
    skin?: SkinId;
  } | null>(null);
  const [toast, setToast] = useState<string>("");
  const [panel, setPanel] = useState<
    | null
    | "modes"
    | "skins"
    | "pass"
    | "profile"
    | "settings"
    | "leaderboard"
    | "missions"
    | "duo"
    | "shop"
    | "halloween"
  >(null);
  const [powers, setPowers] = useState<PowerTimers>(() => emptyTimers());
  const [secondCharges, setSecondCharges] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const [recordFlash, setRecordFlash] = useState(false);
  const [chestFx, setChestFx] = useState<null | {
    stage: "shake" | "reveal";
    rarity: Rarity;
    name: string;
    colors: [string, string, string];
  }>(null);
  const [reviveHold, setReviveHold] = useState(0); // 0..1
  const { list: notifs, notify, dismiss: dismissNotif, clear: clearNotifs } = useNotifications();
  const [user, setUser] = useState<{ id: string; email: string | null } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const pullFn = useServerFn(pullPlayerState);
  const pushFn = useServerFn(pushPlayerState);
  const submitScoreFn = useServerFn(submitScore);
  const fetchLbFn = useServerFn(fetchLeaderboard);
  const fetchRankFn = useServerFn(fetchMyRank);
  const fetchMyBestsFn = useServerFn(fetchMyBests);
  const pushTimer = useRef<number | null>(null);
  const skinPowerRequestRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const today = chestDayKey();
      setUtcDay((current) => (current === today ? current : today));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const finishIntro = useCallback(() => {
    setIntroVisible(false);
    if (tutorialPendingRef.current) {
      setTutorialStep(0);
      setTutorialVisible(true);
    }
  }, []);

  const completeTutorial = () => {
    if (tutorialPendingRef.current && user) {
      try {
        localStorage.setItem(`${TUTORIAL_KEY}:${user.id}`, "1");
      } catch (error) {
        console.error("Could not save the account tutorial preference.", error);
      }
    }
    tutorialPendingRef.current = false;
    setTutorialVisible(false);
  };

  useEffect(() => {
    if (!user) {
      tutorialPendingRef.current = false;
      return;
    }
    let tutorialSeen = false;
    try {
      tutorialSeen = localStorage.getItem(`${TUTORIAL_KEY}:${user.id}`) === "1";
    } catch (error) {
      console.error("Could not read the account tutorial preference.", error);
    }
    tutorialPendingRef.current = !tutorialSeen;
    if (!tutorialSeen && !introVisible) {
      setTutorialStep(0);
      setTutorialVisible(true);
    }
  }, [user, introVisible]);

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timeout = window.setTimeout(finishIntro, reducedMotion ? 1200 : 4600);
    return () => window.clearTimeout(timeout);
  }, [finishIntro]);

  useEffect(() => {
    const startMusicOnFirstGesture = () => {
      void audioRef.current.start().catch((error: unknown) => {
        console.error("Could not start game audio after user interaction.", error);
      });
      window.removeEventListener("pointerdown", startMusicOnFirstGesture);
      window.removeEventListener("keydown", startMusicOnFirstGesture);
    };
    window.addEventListener("pointerdown", startMusicOnFirstGesture);
    window.addEventListener("keydown", startMusicOnFirstGesture);
    return () => {
      window.removeEventListener("pointerdown", startMusicOnFirstGesture);
      window.removeEventListener("keydown", startMusicOnFirstGesture);
    };
  }, []);

  const passListRef = useRef<HTMLDivElement>(null);
  const [lbMode, setLbMode] = useState<LeaderboardMode>("classic");
  type LbRow = {
    user_id: string | null;
    mode: string;
    score: number;
    display_name: string | null;
    equipped_skin: string | null;
    guest: boolean;
  };
  const [lbRows, setLbRows] = useState<LbRow[]>([]);
  const [myRank, setMyRank] = useState<{
    score: number;
    rank: number | null;
    total: number;
  } | null>(null);
  const [lbLoading, setLbLoading] = useState(false);
  const [lbError, setLbError] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState("");
  const [profileNamePassword, setProfileNamePassword] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [publicProfileName, setPublicProfileName] = useState<string | null>(null);
  const [publicProfile, setPublicProfile] = useState<PublicPlayerProfile | null>(null);
  const [publicProfileLoading, setPublicProfileLoading] = useState(false);
  const [publicProfileLoadError, setPublicProfileLoadError] = useState(false);
  const publicProfileRef = useRef<HTMLElement>(null);
  const fetchPublicProfileFn = useServerFn(fetchPublicProfile);

  // ---- DUO COOP (2 joueurs, une équipe, un objectif commun) ----
  const DUO_DOWN_MS = 10000;
  const [duoCode, setDuoCode] = useState("");
  const [duoDownMs, setDuoDownMs] = useState(0);
  const duoEndRef = useRef<(score: number) => void>(() => {
    /* set below */
  });
  const duoDownRef = useRef<() => void>(() => {
    /* set below */
  });
  const duoDoneRef = useRef<string | null>(null);
  const duoRewardedRef = useRef<string | null>(null);

  // Progression : portée = APPAREIL (invité) quand personne n'est connecté, COMPTE sinon.
  const scope = user?.id ?? null;
  const [progEpoch, setProgEpoch] = useState(0);
  const loadedRef = useRef<{ scope: string | null; epoch: number }>({ scope: null, epoch: 0 });

  useEffect(() => {
    const l =
      (localStorage.getItem(LANG_KEY) as Lang) ||
      (navigator.language.startsWith("es")
        ? "es"
        : navigator.language.startsWith("fr")
          ? "fr"
          : "en");
    setLang(l);
    setProg(loadProg(null));
    setHydrated(true);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      /* noop */
    }
  }, [lang]);
  useEffect(() => {
    if (!hydrated) return;
    if (loadedRef.current.scope !== scope || loadedRef.current.epoch !== progEpoch) return;
    saveProg(prog, scope);
  }, [prog, hydrated, scope, progEpoch]);

  // Refresh missions when day/week rolls over (checked every minute)
  useEffect(() => {
    if (!hydrated) return;
    const tick = () =>
      setProg((p) => {
        const next = refreshMissionsIfNeeded(p.missions);
        if (next === p.missions) return p;
        return { ...p, missions: next };
      });
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [hydrated]);

  // Apply a finished run's stats to missions.
  // Per-run stats (orbs, powers, score, combo, hardcoreScore) use MAX(progress, thisRun)
  // so a mission target must be reached WITHIN A SINGLE RUN — not by adding up runs.
  // Cumulative stats (runs, blitzRuns) still add across the day/week.
  const applyRunToMissions = useCallback(
    (runStats: Partial<Record<MissionStat, number>>, finalMode: GameMode) => {
      setProg((p) => {
        const bump = (list: typeof p.missions.daily.list) =>
          list.map((m) => {
            if (m.claimed) return m;
            const tpl = findTemplate(m.id);
            if (!tpl) return m;
            const v = runStats[tpl.stat];
            if (v == null || v <= 0) return m;
            if (tpl.stat === "blitzRuns" && finalMode !== "blitz") return m;
            if (tpl.stat === "hardcoreScore" && finalMode !== "hardcore") return m;
            const cumulative = tpl.stat === "runs" || tpl.stat === "blitzRuns";
            const next = cumulative ? m.progress + v : Math.max(m.progress, v);
            return { ...m, progress: Math.min(tpl.target, next) };
          });
        return {
          ...p,
          missions: {
            daily: { ...p.missions.daily, list: bump(p.missions.daily.list) },
            weekly: { ...p.missions.weekly, list: bump(p.missions.weekly.list) },
          },
        };
      });
    },
    [],
  );
  const applyRunRef = useRef(applyRunToMissions);
  useEffect(() => {
    applyRunRef.current = applyRunToMissions;
  }, [applyRunToMissions]);

  // Auth: track session
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const s = data.session;
      setUser(s ? { id: s.user.id, email: s.user.email ?? null } : null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setUser(s ? { id: s.user.id, email: s.user.email ?? null } : null);
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  // Changement de compte / déconnexion : on bascule IMMÉDIATEMENT sur la bonne progression
  // (cache local du compte, ou progression de l'appareil quand personne n'est connecté).
  useEffect(() => {
    if (!hydrated) return;
    if (loadedRef.current.scope === scope) return;
    const local = loadProg(scope);
    loadedRef.current = { scope, epoch: progEpoch + 1 };
    setProg(local);
    setProgEpoch((e) => e + 1);
    if (pushTimer.current) {
      window.clearTimeout(pushTimer.current);
      pushTimer.current = null;
    }
    if (!scope) return;
    let cancel = false;
    (async () => {
      try {
        const remote = await pullFn();
        if (cancel) return;
        setProg((cur) => {
          const merged = mergeProg(cur, remote as never);
          pushFn({ data: progToRemote(merged) }).catch(() => {
            /* noop */
          });
          return merged;
        });
      } catch {
        /* noop */
      }
    })();
    return () => {
      cancel = true;
    };
  }, [scope, hydrated, progEpoch, pullFn, pushFn]);

  // Debounced push on prog changes when signed-in
  useEffect(() => {
    if (!user || !hydrated) return;
    if (loadedRef.current.scope !== scope || loadedRef.current.epoch !== progEpoch) return;
    if (pushTimer.current) window.clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(() => {
      pushFn({ data: progToRemote(prog) }).catch(() => {
        /* noop */
      });
    }, 900);
    return () => {
      if (pushTimer.current) window.clearTimeout(pushTimer.current);
    };
  }, [prog, user, hydrated, scope, progEpoch, pushFn]);

  // ---- PSEUDO OBLIGATOIRE (comptes ET invités) ----
  const getProfileFn = useServerFn(getMyProfile);
  const setNameFn = useServerFn(setDisplayName);
  const claimGuestNameFn = useServerFn(guestClaimName);
  const guestSubmitFn = useServerFn(guestSubmitScore);
  const guestBestsFn = useServerFn(guestBests);
  const guestRankFn = useServerFn(guestMyRank);
  const [profileName, setProfileName] = useState<string | null>(null);
  const [needNick, setNeedNick] = useState(false);
  /** Identifiant d'appareil stable (invités) : réserve le pseudo à vie. */
  const [deviceId, setDeviceId] = useState<string | null>(null);
  useEffect(() => {
    setDeviceId(getDeviceId());
  }, []);
  const duo = useDuo({
    userId: user?.id ?? null,
    deviceId,
    displayName: prog.displayName ?? null,
    equippedSkin: prog.equipped,
  });

  useEffect(() => {
    if (!user) {
      setProfileName(null);
      return;
    }
    let cancel = false;
    (async () => {
      try {
        const p = await getProfileFn();
        if (cancel) return;
        const name = p?.display_name ?? null;
        const emailLocal = user.email?.split("@")[0] ?? null;
        // Un nom auto-généré depuis l'email n'est PAS un pseudo choisi.
        const smileNameFromOAuth =
          user.app_metadata?.provider !== "email" && name && /smile/i.test(name);
        const chosen = name && name !== emailLocal && !smileNameFromOAuth ? name : null;
        setProfileName(chosen);
        setNeedNick(!chosen);
        if (chosen)
          setProg((pr) => (pr.displayName === chosen ? pr : { ...pr, displayName: chosen }));
      } catch {
        /* noop */
      }
    })();
    return () => {
      cancel = true;
    };
  }, [user, getProfileFn]);

  // Invité : pseudo obligatoire lui aussi (sinon pas de classement possible).
  useEffect(() => {
    if (user) return;
    if (!hydrated) return;
    setNeedNick(!(prog.displayName && NAME_RE.test(prog.displayName)));
  }, [user, hydrated, prog.displayName]);

  const saveNickname = useCallback(
    async (raw: string, smilePassword?: string) => {
      const name = raw.trim();
      if (!user) {
        if (!deviceId) return { ok: false as const, reason: "INVALID" as const };
        const r = await claimGuestNameFn({ data: { deviceId, name, smilePassword } });
        if (r.ok) {
          setNeedNick(false);
          setProg((p) => ({ ...p, displayName: name }));
        }
        return r;
      }
      const r = await setNameFn({ data: { name, smilePassword } });
      if (r.ok) {
        setProfileName(r.name);
        setNeedNick(false);
        setProg((p) => ({ ...p, displayName: r.name }));
      }
      return r;
    },
    [setNameFn, claimGuestNameFn, user, deviceId],
  );

  const saveProfileNickname = async () => {
    setProfileError("");
    setProfileSaving(true);
    try {
      const result = await saveNickname(profileNameDraft, profileNamePassword);
      if (!result.ok) {
        setProfileError(
          tr(
            result.reason === "TAKEN"
              ? "nickTaken"
              : result.reason === "PASSWORD"
                ? "smilePasswordInvalid"
                : "nickInvalid",
          ),
        );
      } else showToast(tr("profileSaved"));
    } catch (error) {
      console.error("Could not update the player nickname.", error);
      setProfileError(
        tr(/smile/i.test(profileNameDraft) ? "smilePasswordUnavailable" : "profileSaveError"),
      );
    } finally {
      setProfileSaving(false);
    }
  };

  useEffect(() => {
    if (panel === "profile") {
      setProfileNameDraft(prog.displayName ?? "");
      setProfileNamePassword("");
      setProfileError("");
    }
  }, [panel, prog.displayName]);

  useEffect(() => {
    if (!publicProfileName) {
      setPublicProfile(null);
      setPublicProfileLoadError(false);
      return;
    }
    let cancel = false;
    setPublicProfileLoading(true);
    setPublicProfileLoadError(false);
    fetchPublicProfileFn({ data: { name: publicProfileName } })
      .then((result) => {
        if (!cancel) setPublicProfile(result);
      })
      .catch((error) => {
        console.error("Could not load the public player profile.", error);
        if (!cancel) {
          setPublicProfile(null);
          setPublicProfileLoadError(true);
        }
      })
      .finally(() => {
        if (!cancel) setPublicProfileLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [publicProfileName, fetchPublicProfileFn]);

  useEffect(() => {
    if (!publicProfileName) return;
    const timeout = window.setTimeout(
      () => publicProfileRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
      60,
    );
    return () => window.clearTimeout(timeout);
  }, [publicProfileName]);

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const tr = useCallback((k: string) => t(lang, k), [lang]);

  const equippedSkin = SKINS.find((s) => s.id === prog.equipped) || SKINS[0];
  const equippedFx = RARITY_FX[equippedSkin.rarity];
  const best = prog.bestByMode[mode] || 0;
  const lifetimeRuns = prog.stats.runs ?? 0;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2200);
  };

  // Game state
  const stateRef = useRef({
    player: { x: 0, y: 0, r: 14, tx: 0, ty: 0, trail: [] as Vec[] },
    entities: [] as Entity[],
    particles: [] as Entity[],
    waves: [] as Wave[],
    popups: [] as Popup[],
    t: 0,
    lastSpawn: 0,
    lastPower: 0,
    shake: 0,
    combo: 0,
    comboTimer: 0,
    score: 0,
    maxCombo: 0,
    powers: emptyTimers(),
    secondCharges: 0,
    invuln: 0,
    /** qualité adaptative des effets (1 = plein, 0.5 = mobile en difficulté) */
    q: 1,
    fpsAcc: 0,
    fpsFrames: 0,
    bestAtStart: 0,
    recordFired: false,
    dpr: 1,
    w: 0,
    h: 0,
    over: false,
    running: false,
    difficulty: 1,
    mode: "classic" as GameMode,
    skinColors: equippedSkin.colors as [string, string, string],
    backgroundStyle: prog.backgroundStyle,
    orbStyle: prog.orbStyle,
    spikeStyle: prog.spikeStyle,
    skinId: equippedSkin.id,
    skinFx: equippedFx,
    skinRarity: equippedSkin.rarity as Rarity,
    skinPower: skinPowerFor(equippedSkin.id),
    skinPowerTimer: 0,
    skinPowerCooldown: 0,
    skinPowerUiTimer: 0,
    duration: 0,
    runOrbs: 0,
    runPowers: 0,
    runPumpkins: 0,
    runBonusCoins: 0,
    carriedRelics: 0,
    deliveredRelics: 0,
    lastVaultSpawn: 0,
    nextSurvivalMilestone: 30_000,
    lastPumpkinSpawn: 0,
    halloween: false,
    halloweenBossSpawned: false,
    duo: false,
    lo: emptyLoadout() as Loadout,
    background: null as ReturnType<typeof createBackground> | null,
  });

  useEffect(() => {
    const s = stateRef.current;
    s.backgroundStyle = prog.backgroundStyle;
    s.orbStyle = prog.orbStyle;
    s.spikeStyle = prog.spikeStyle;
  }, [prog.backgroundStyle, prog.orbStyle, prog.spikeStyle]);

  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);
  const trRef = useRef((k: string) => t(lang, k));
  useEffect(() => {
    trRef.current = (k: string) => t(lang, k);
  }, [lang]);

  const start = useCallback(
    (m: GameMode, opts?: { duo?: boolean; durationMs?: number; halloween?: boolean }) => {
      try {
        void audioRef.current.start().catch((error: unknown) => {
          console.error("Could not start game audio.", error);
        });
      } catch (error) {
        console.error("Could not initialize game audio.", error);
      }
      const s = stateRef.current;
      s.entities = [];
      s.particles = [];
      s.waves = [];
      s.popups = [];
      s.player.x = s.w / 2;
      s.player.y = s.h / 2;
      s.player.tx = s.player.x;
      s.player.ty = s.player.y;
      s.player.trail = [];
      s.t = 0;
      s.lastSpawn = 0;
      s.lastPower = 0;
      s.combo = 0;
      s.comboTimer = 0;
      s.score = 0;
      s.shake = 0;
      s.maxCombo = 0;
      s.runOrbs = 0;
      s.runPowers = 0;
      s.runPumpkins = 0;
      s.runBonusCoins = 0;
      s.carriedRelics = 0;
      s.deliveredRelics = 0;
      s.lastVaultSpawn = 0;
      s.nextSurvivalMilestone = 30_000;
      s.lastPumpkinSpawn = 0;
      s.halloween = !!opts?.halloween;
      s.halloweenBossSpawned = false;
      s.powers = emptyTimers();
      s.lo = emptyLoadout();
      if (s.lo.startShield) s.powers.shield = 8000;
      s.secondCharges = s.lo.secondWind ? 1 : 0;
      s.invuln = 0;
      s.q = 1;
      s.fpsAcc = 0;
      s.fpsFrames = 0;
      s.bestAtStart = prog.bestByMode[m] || 0;
      s.recordFired = false;
      s.over = false;
      s.difficulty = m === "hardcore" ? 1.5 : 1;
      s.mode = m;
      s.duo = !!opts?.duo;
      const sk = SKINS.find((k) => k.id === prog.equipped) || SKINS[0];
      s.skinColors = sk.colors as [string, string, string];
      s.backgroundStyle = prog.backgroundStyle;
      s.orbStyle = prog.orbStyle;
      s.spikeStyle = prog.spikeStyle;
      s.skinId = sk.id;
      s.skinFx = RARITY_FX[sk.rarity];
      s.skinRarity = sk.rarity;
      s.skinPower = skinPowerFor(sk.id);
      s.skinPowerTimer = 0;
      s.skinPowerCooldown = 0;
      s.skinPowerUiTimer = 0;
      skinPowerRequestRef.current = false;
      s.duration =
        opts?.durationMs ??
        (m === "blitz" ? 60_000 : m === "surge" ? 90_000 : m === "treasure" ? 75_000 : 0);
      setMode(m);
      setHalloweenRun(!!opts?.halloween);
      setHalloweenRunPumpkins(0);
      setScore(0);
      setCombo(0);
      setSkinPowerCooldownUi(0);
      setSkinPowerActiveUi(0);
      setPowers({ ...s.powers });
      setSecondCharges(s.secondCharges);
      setRecordFlash(false);
      setReviveHold(0);
      clearNotifs();
      setTimeLeft(s.duration > 0 ? Math.ceil(s.duration / 1000) : 0);
      setRelicsCarried(0);
      setRelicsDelivered(0);
      setGameOver(false);
      setRunning(true);
      setPanel(null);
      setRewardEarned(null);
      // Compte à rebours arcade (le Duo démarre sur le chrono serveur, sans délai)
      if (opts?.duo) {
        s.running = true;
        setCountdown(0);
      } else {
        s.running = false;
        setCountdown(3);
      }
    },
    [
      prog.equipped,
      prog.bestByMode,
      prog.backgroundStyle,
      prog.orbStyle,
      prog.spikeStyle,
      clearNotifs,
    ],
  );

  // Compte à rebours 3 · 2 · 1 · GO
  useEffect(() => {
    if (countdown <= 0) return;
    audioRef.current.countBeep(countdown === 1);
    const id = window.setTimeout(() => {
      setCountdown((c) => {
        const n = c - 1;
        if (n <= 0) {
          const s = stateRef.current;
          if (!s.over) {
            s.running = true;
            s.waves.push({
              x: s.w / 2,
              y: s.h / 2,
              r: 10,
              maxR: Math.max(s.w, s.h) * 0.7,
              life: 0,
              maxLife: 520,
              color: s.skinColors[1],
              width: 4,
            });
          }
          audioRef.current.countBeep(true);
        }
        return Math.max(0, n);
      });
    }, 620);
    return () => window.clearTimeout(id);
  }, [countdown]);

  /* ---- Duo COOP orchestration: the network never touches the render loop ---- */
  const duoActive = !!duo.room && duo.room.status === "playing";
  const duoTeamScore = Math.max(duo.teamScore, score + (duo.partner?.score ?? 0));

  // Les deux alliés partent ENSEMBLE : compte à rebours commun (voir lib/duo-timing.ts),
  // puis chrono serveur partagé = ends_at.
  useEffect(() => {
    const r = duo.room;
    if (!r || r.status !== "playing" || running) return;
    if (duoDoneRef.current === r.id) return;
    const launch = () => {
      const left = r.ends_at ? new Date(r.ends_at).getTime() - Date.now() : r.duration_s * 1000;
      if (left <= 800) return;
      duo.beginRun();
      setDuoDownMs(0);
      start("classic", { duo: true, durationMs: left });
    };
    const wait = duoMsUntilGo(r.started_at);
    if (wait <= 0) {
      launch();
      return;
    }
    const id = window.setTimeout(launch, wait);
    return () => window.clearTimeout(id);
  }, [duo.room, duo.beginRun, running, start]);

  // Contribution au score d'équipe (validée serveur, throttlée — aucun impact FPS)
  const duoPush = duo.pushScore;
  useEffect(() => {
    if (!duoActive || !running) return;
    const id = window.setInterval(() => duoPush(stateRef.current.score), 1200);
    return () => window.clearInterval(id);
  }, [duoActive, running, duoPush]);

  // Le joueur tombe à terre : la partie continue, l'allié peut le réanimer
  duoDownRef.current = () => {
    const s = stateRef.current;
    s.running = false;
    setDuoDownMs(DUO_DOWN_MS);
    duo.goDown(DUO_DOWN_MS);
  };

  // Fin de vie définitive : le serveur ne clôture que si toute l'équipe est éliminée
  duoEndRef.current = (finalScore: number) => {
    duoDoneRef.current = duo.room?.id ?? null;
    setDuoDownMs(0);
    setRunning(false);
    setPanel("duo");
    duo.endRun(finalScore);
  };

  // Compte à rebours de réanimation (affichage local, l'autorité reste au serveur)
  const meState = duo.me?.state ?? "alive";
  const meDownUntil = duo.me?.down_until ?? null;
  useEffect(() => {
    if (!duoActive || meState !== "down") return;
    const id = window.setInterval(() => {
      const left = meDownUntil ? new Date(meDownUntil).getTime() - Date.now() : 0;
      setDuoDownMs(Math.max(0, left));
    }, 200);
    return () => window.clearInterval(id);
  }, [duoActive, meState, meDownUntil]);

  // Réanimé par l'allié → retour en jeu, spectaculaire
  useEffect(() => {
    if (!duoActive) return;
    const s = stateRef.current;
    if (meState === "alive" && !s.running && !s.over && duoDoneRef.current !== duo.room?.id) {
      s.entities = s.entities.filter((e) => e.kind !== "hazard");
      s.powers.shield = 3000;
      setPowers({ ...s.powers });
      s.running = true;
      setDuoDownMs(0);
      audioRef.current.power();
      navigator.vibrate?.([25, 40, 25]);
      showToast(tr("duoRevived"));
    }
    if (meState === "dead" && !s.over) {
      s.over = true;
      s.running = false;
      duoEndRef.current(Math.floor(s.score));
    }
  }, [duoActive, meState, duo.room?.id, tr]);

  // Récompenses coop : basées sur la performance de l'ÉQUIPE (validées côté serveur)
  useEffect(() => {
    const res = duo.result;
    const room = duo.room;
    if (!res || !room || !res.settled) return;
    if (duoRewardedRef.current === room.id) return;
    duoRewardedRef.current = room.id;
    const secs = Math.floor(res.survivedMs / 1000);
    const coins =
      100 +
      Math.floor(res.teamScore / 40) +
      res.revives * 40 +
      Math.floor(secs / 10) * 5 +
      stateRef.current.runBonusCoins;
    const xp = 150 + Math.floor(res.teamScore / 25) + res.revives * 60 + Math.floor(secs / 10) * 8;
    setProg((p) => ({
      ...p,
      coins: p.coins + coins,
      xp: p.xp + xp,
      duoBest: Math.max(p.duoBest ?? 0, res.teamScore),
      duoRevives: (p.duoRevives ?? 0) + res.revives,
      stats: bumpStats(p.stats, {
        duoRuns: 1,
        revives: res.revives,
        runs: 1,
        orbs: stateRef.current.runOrbs || 0,
        powers: stateRef.current.runPowers || 0,
        scoreTotal: res.teamScore,
        playTimeMs: res.survivedMs,
        trackedRuns: 1,
        bestCombo: stateRef.current.maxCombo,
        bestSurvivalMs: res.survivedMs,
      }),
    }));
    const s = stateRef.current;
    applyRunRef.current(
      {
        runs: 1,
        blitzRuns: 0,
        score: res.teamScore,
        hardcoreScore: 0,
        combo: s.maxCombo,
        orbs: s.runOrbs || 0,
        powers: s.runPowers || 0,
      },
      "classic",
    );
    setToast(`🤝 +${coins} 🪙 · +${xp} XP`);
    setTimeout(() => setToast(""), 2600);
  }, [duo.result, duo.room]);

  // Orb sync: receive orbs from host via Realtime broadcast
  useEffect(() => {
    if (!duo.onOrbCreated) return;
    const cleanup = duo.onOrbCreated((orb) => {
      const s = stateRef.current;
      if (!s.duo) return;
      if (duo.isHost) return; // host already created it locally
      // Avoid duplicates
      if (s.entities.some((e) => e.id === orb.id)) return;
      console.log("[ORB-GUEST-RECEIVE]", orb);
      s.entities.push({
        id: orb.id,
        x: orb.x,
        y: orb.y,
        vx: orb.vx,
        vy: orb.vy,
        r: orb.r,
        life: 0,
        maxLife: 0,
        kind: orb.kind,
        color: orb.color,
        angle: orb.angle,
        spin: orb.spin,
      });
      console.log("[ORB-GUEST-CREATE] added to entities, total:", s.entities.length);
    });
    return () => {
      // Note: duo.onOrbCreated doesn't return a cleanup function in current implementation
      // The ref is overwritten on next call
    };
  }, [duo]);

  // Input — joystick virtuel (apparaît là où on appuie) + clavier WASD/flèches en parallèle
  const JOY_R = 58; // rayon du joystick en px écran
  const joyRef = useRef<{ id: number; ox: number; oy: number; dx: number; dy: number } | null>(
    null,
  );
  const [joy, setJoy] = useState<{ ox: number; oy: number; dx: number; dy: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const s = stateRef.current;
    const dragRef = { id: -1 };
    const toGame = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / rect.width) * s.w,
        y: ((clientY - rect.top) / rect.height) * s.h,
        rect,
      };
    };
    const onPointerDown = (e: PointerEvent) => {
      const { x, y, rect } = toGame(e.clientX, e.clientY);
      const onBall = Math.hypot(x - s.player.x, y - s.player.y) <= s.player.r + 20;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
      if (onBall) {
        // Appui directement sur la boule : glissement direct, pas de joystick
        dragRef.id = e.pointerId;
        s.player.tx = x;
        s.player.ty = y;
        return;
      }
      const j = {
        id: e.pointerId,
        ox: e.clientX - rect.left,
        oy: e.clientY - rect.top,
        dx: 0,
        dy: 0,
      };
      joyRef.current = j;
      setJoy({ ox: j.ox, oy: j.oy, dx: 0, dy: 0 });
      if (e.pointerType !== "mouse") e.preventDefault();
    };
    const onPointerMove = (e: PointerEvent) => {
      const events = (e.getCoalescedEvents?.() as PointerEvent[] | undefined) ?? [e];
      const last = events[events.length - 1];
      if (dragRef.id === e.pointerId) {
        const { x, y } = toGame(last.clientX, last.clientY);
        s.player.tx = x;
        s.player.ty = y;
        if (e.pointerType !== "mouse") {
          s.player.x = x;
          s.player.y = y;
          e.preventDefault();
        }
        return;
      }
      const j = joyRef.current;
      if (!j || j.id !== e.pointerId) return;
      const rect = canvas.getBoundingClientRect();
      let dx = last.clientX - rect.left - j.ox;
      let dy = last.clientY - rect.top - j.oy;
      const d = Math.hypot(dx, dy);
      if (d > JOY_R) {
        dx = (dx / d) * JOY_R;
        dy = (dy / d) * JOY_R;
      }
      j.dx = dx;
      j.dy = dy;
      setJoy({ ox: j.ox, oy: j.oy, dx, dy });
      if (e.pointerType !== "mouse") e.preventDefault();
    };
    const onPointerUp = (e: PointerEvent) => {
      if (dragRef.id === e.pointerId) dragRef.id = -1;
      if (joyRef.current?.id === e.pointerId) {
        joyRef.current = null;
        setJoy(null);
      }
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
    };
    const keys: Record<string, boolean> = {};
    const kd = (e: KeyboardEvent) => {
      keys[e.key.toLowerCase()] = true;
    };
    const ku = (e: KeyboardEvent) => {
      keys[e.key.toLowerCase()] = false;
    };
    let raf = 0;
    const moveLoop = () => {
      const speed = 8;
      if (keys["arrowleft"] || keys["a"]) s.player.tx -= speed;
      if (keys["arrowright"] || keys["d"]) s.player.tx += speed;
      if (keys["arrowup"] || keys["w"]) s.player.ty -= speed;
      if (keys["arrowdown"] || keys["s"]) s.player.ty += speed;
      const j = joyRef.current;
      if (j) {
        const mag = Math.min(1, Math.hypot(j.dx, j.dy) / JOY_R);
        if (mag > 0.08) {
          const nx = j.dx / (Math.hypot(j.dx, j.dy) || 1);
          const ny = j.dy / (Math.hypot(j.dx, j.dy) || 1);
          const v = 11 * mag;
          s.player.tx += nx * v;
          s.player.ty += ny * v;
        }
      }
      if (s.w && s.h) {
        s.player.tx = Math.max(s.player.r, Math.min(s.w - s.player.r, s.player.tx));
        s.player.ty = Math.max(s.player.r, Math.min(s.h - s.player.r, s.player.ty));
      }
      raf = requestAnimationFrame(moveLoop);
    };
    moveLoop();
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove, { passive: false });
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    };
  }, []);

  // Prevent context menu and zoom shortcuts ONLY during active gameplay
  useEffect(() => {
    console.log("[RUNNING_STATE]", running);
    console.log("[EFFECT_RUNNING_CHANGED]", { running });
    if (!running) {
      console.log("[EFFECT_CLEANUP_RUNNING_FALSE]");
      return;
    }

    const canvas = canvasRef.current!;

    // Block context menu on canvas (Firefox fix: also on window as fallback)
    const preventContextMenu = (e: MouseEvent) => {
      console.log("[CONTEXTMENU_TRIGGERED]");
      console.log("[CONTEXTMENU_BLOCKED]", { target: e.target, type: e.type });
      e.preventDefault();
    };
    canvas.addEventListener("contextmenu", preventContextMenu);
    window.addEventListener("contextmenu", preventContextMenu);

    // Block zoom: Ctrl + wheel, Ctrl + +, Ctrl + -, Ctrl + 0
    const preventZoomWheel = (e: WheelEvent) => {
      console.log("[WHEEL_TRIGGERED]", e.ctrlKey);
      if (e.ctrlKey) {
        console.log("[ZOOM_WHEEL_BLOCKED]", { ctrlKey: e.ctrlKey, deltaY: e.deltaY });
        e.preventDefault();
      }
    };
    const preventZoomKeys = (e: KeyboardEvent) => {
      console.log("[KEY_TRIGGERED]", e.key, e.ctrlKey);
      if (e.ctrlKey && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0")) {
        console.log("[ZOOM_KEY_BLOCKED]", e.key);
        e.preventDefault();
      }
    };

    console.log("[EFFECT_LISTENERS_ADDED]");
    window.addEventListener("wheel", preventZoomWheel, { passive: false });
    window.addEventListener("keydown", preventZoomKeys);

    return () => {
      console.log("[EFFECT_CLEANUP]");
      canvas.removeEventListener("contextmenu", preventContextMenu);
      window.removeEventListener("contextmenu", preventContextMenu);
      window.removeEventListener("wheel", preventZoomWheel);
      window.removeEventListener("keydown", preventZoomKeys);
    };
  }, [running]);

  // Resize
  useEffect(() => {
    const canvas = canvasRef.current!;
    const s = stateRef.current;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      s.dpr = dpr;
      s.w = canvas.clientWidth;
      s.h = canvas.clientHeight;
      canvas.width = s.w * dpr;
      canvas.height = s.h * dpr;
      const ctx = canvas.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (s.player.x === 0 && s.player.y === 0) {
        s.player.x = s.w / 2;
        s.player.y = s.h / 2;
        s.player.tx = s.player.x;
        s.player.ty = s.player.y;
      }
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // End-of-run rewards. Skins are NO LONGER dropped from runs — chests + shop + BP only.
  const finishRun = useCallback(
    (finalScore: number, finalMode: GameMode, finalCombo: number) => {
      const mult = REWARD_MULT[finalMode] ?? 1;
      const run = stateRef.current;
      const leaderboardMode: LeaderboardMode = run.halloween ? "halloween" : finalMode;
      const earnedCoins = Math.floor((finalScore / 10) * mult) + run.runBonusCoins;
      const earnedXP = Math.floor((finalScore / 6) * mult);
      setProg((p) => {
        const bestByMode = {
          ...p.bestByMode,
          [leaderboardMode]: Math.max(p.bestByMode[leaderboardMode] || 0, finalScore),
        };
        const st = stateRef.current;
        return {
          ...p,
          coins: p.coins + earnedCoins,
          xp: p.xp + earnedXP,
          bestByMode,
          stats: bumpStats(p.stats, {
            runs: 1,
            orbs: st.runOrbs || 0,
            powers: st.runPowers || 0,
            scoreTotal: finalScore,
            playTimeMs: st.t,
            trackedRuns: 1,
            bestScore: finalScore,
            bestCombo: finalCombo,
            bestSurvivalMs: st.t,
            [`${finalMode}Runs`]: 1,
          }),
          halloweenPumpkins:
            st.halloween && st.runPumpkins > 0
              ? p.halloweenPumpkins + st.runPumpkins
              : p.halloweenPumpkins,
        };
      });
      setRewardEarned({ coins: earnedCoins, xp: earnedXP });

      // Missions: runs / score / combo (only if run wasn't quit early — Zen quits use gameOverNow too, we still count)
      // Missions — everything counts WITHIN THIS RUN (per-run max), except runs/blitzRuns which stay cumulative
      const s = stateRef.current;
      applyRunRef.current(
        {
          runs: 1,
          blitzRuns: finalMode === "blitz" ? 1 : 0,
          score: finalScore,
          hardcoreScore: finalMode === "hardcore" ? finalScore : 0,
          combo: finalCombo,
          orbs: s.runOrbs || 0,
          powers: s.runPowers || 0,
        },
        finalMode,
      );

      // Classement mondial : comptes ET invités (pseudo obligatoire dans les deux cas)
      if (user && finalScore > 0) {
        submitScoreFn({
          data: {
            mode: leaderboardMode,
            score: finalScore,
            display_name: prog.displayName ?? null,
            equipped_skin: prog.equipped,
          },
        }).catch((error) => {
          console.error("Could not submit the leaderboard score.", error);
          notifyRef.current(trRef.current("leaderboardSubmitError"), {
            kind: "error",
            icon: "⚠️",
          });
        });
      } else if (!user && finalScore > 0 && deviceId && prog.displayName) {
        guestSubmitFn({
          data: {
            deviceId,
            mode: leaderboardMode,
            score: finalScore,
            skin: prog.equipped,
          },
        }).catch((error) => {
          console.error("Could not submit the guest leaderboard score.", error);
          notifyRef.current(trRef.current("leaderboardSubmitError"), {
            kind: "error",
            icon: "⚠️",
          });
        });
      }
    },
    [prog.displayName, prog.equipped, user, submitScoreFn, deviceId, guestSubmitFn],
  );

  // Main loop
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const s = stateRef.current;

    // Initialize background system
    if (!s.background) {
      s.background = createBackground(5);
    }

    let raf = 0;
    let last = performance.now();

    const spawn = () => {
      console.log("[SPAWN-CALLED]", { running: s.running, duo: s.duo, isHost: duo.isHost, t: s.t, lastSpawn: s.lastSpawn });
      // Only host spawns entities in duo mode
      if (s.duo && !duo.isHost) return;

      const edge = Math.floor(Math.random() * 4);
      let x = 0,
        y = 0;
      if (edge === 0) {
        x = -20;
        y = Math.random() * s.h;
      } else if (edge === 1) {
        x = s.w + 20;
        y = Math.random() * s.h;
      } else if (edge === 2) {
        x = Math.random() * s.w;
        y = -20;
      } else {
        x = Math.random() * s.w;
        y = s.h + 20;
      }
      const towards = { x: s.w / 2 + rand(-100, 100), y: s.h / 2 + rand(-100, 100) };
      const dx = towards.x - x,
        dy = towards.y - y;
      const len = Math.hypot(dx, dy) || 1;
      const speed = rand(1.4, 2.6) * s.difficulty;
      const surgeWave = s.mode === "surge" && isSurgeWave(s.t);
      const hazardChance = s.halloween
        ? 0.42
        : s.mode === "hardcore"
          ? 0.62
          : s.mode === "surge"
            ? surgeWave
              ? 0.5
              : 0.2
            : s.mode === "treasure"
              ? 0.2
              : s.mode === "zen"
                ? 0.18
                : s.mode === "blitz"
                  ? 0.36
                  : 0.32;
      const isHazard = Math.random() < hazardChance;
      const isBonusOrb =
        !s.duo && !isHazard && Math.random() < (s.mode === "treasure" ? 0.34 : 0.055);
      const orbStyle = visualStyle("orb", s.orbStyle);
      const spikeStyle = visualStyle("spikes", s.spikeStyle);

      const entityId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const kind = isHazard ? "hazard" : isBonusOrb ? "bonusOrb" : "orb";
      const color = isHazard
        ? s.halloween
          ? "#b05cff"
          : spikeStyle.colors[0]!
        : isBonusOrb
          ? s.mode === "treasure"
            ? "#72f7ff"
            : "#ffcc4d"
          : orbStyle.colors[0]!;
      const r = isHazard ? rand(15, 28) : rand(7, 11);
      const angle = rand(0, Math.PI * 2);
      const spin = rand(-0.05, 0.05);
      const vx = (dx / len) * speed;
      const vy = (dy / len) * speed;

      const entity = {
        id: entityId,
        x,
        y,
        vx,
        vy,
        r,
        life: 0,
        maxLife: 0,
        kind,
        color,
        angle,
        spin,
      };
      s.entities.push(entity);

      // Broadcast orb to guest (only orbs, not hazards)
      if (s.duo && duo.isHost && duo.sendOrb && (kind === "orb" || kind === "bonusOrb")) {
        console.log("[ORB-HOST-SPAWN]", entity);
        duo.sendOrb({
          id: entityId,
          x,
          y,
          vx,
          vy,
          r,
          color,
          kind,
          angle,
          spin,
        });
        console.log("[ORB-HOST-SENT]", entityId);
      }
    };
    const spawnPower = () => {
      const def = rollPower();
      s.entities.push({
        x: rand(60, Math.max(70, s.w - 60)),
        y: rand(60, Math.max(70, s.h - 60)),
        vx: 0,
        vy: 0,
        r: 15,
        life: 0,
        maxLife: 9000,
        kind: "power",
        color: def.color,
        power: def.id,
        angle: 0,
        spin: 0.03,
      });
    };
    const spawnVault = () => {
      const margin = 70;
      s.entities.push({
        x: rand(margin, Math.max(margin + 1, s.w - margin)),
        y: rand(margin, Math.max(margin + 1, s.h - margin)),
        vx: 0,
        vy: 0,
        r: 25,
        life: 0,
        maxLife: 9_000,
        kind: "vault",
        color: "#72f7ff",
        angle: 0,
        spin: 0.018,
      });
      s.lastVaultSpawn = s.t;
    };
    const spawnPumpkin = () => {
      s.entities.push({
        x: rand(60, Math.max(70, s.w - 60)),
        y: rand(90, Math.max(100, s.h - 90)),
        vx: 0,
        vy: 0,
        r: 15,
        life: 0,
        maxLife: 8000,
        kind: "pumpkin",
        color: "#ff8c1a",
        angle: rand(-0.2, 0.2),
        spin: rand(-0.001, 0.001),
      });
    };
    /** Explosion de particules (quantité adaptée aux performances) */
    const burst = (x: number, y: number, color: string, count = 24, force = 1) => {
      const n = Math.max(4, Math.round(count * s.q));
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = rand(1, 6) * force;
        s.particles.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          r: rand(1, 3),
          life: 0,
          maxLife: rand(400, 900),
          kind: "particle",
          color,
        });
      }
    };
    /** Onde de choc */
    const wave = (x: number, y: number, color: string, maxR = 160, width = 3, ms = 480) => {
      s.waves.push({ x, y, r: 6, maxR, life: 0, maxLife: ms, color, width });
    };
    /** Texte flottant */
    const popup = (x: number, y: number, text: string, color: string, size = 14) => {
      s.popups.push({ x, y, text, color, size, life: 0, maxLife: 900, vy: -0.6 });
    };
    /** Active un power-up : effet réel + feedback complet */
    const activatePower = (id: PowerId, x: number, y: number) => {
      const def = POWER_MAP[id];
      s.runPowers++;
      if (id === "second") {
        s.secondCharges = Math.min(2, s.secondCharges + 1);
        setSecondCharges(s.secondCharges);
      } else {
        s.powers[id] = def.durationMs;
        setPowers({ ...s.powers });
      }
      if (id === "boost") s.invuln = Math.max(s.invuln, 400);
      burst(x, y, def.color, 46, 1.5);
      wave(x, y, def.color, 190, 4, 520);
      wave(s.player.x, s.player.y, def.color, 120, 2, 380);
      popup(x, y - 18, `${trRef.current(def.labelKey)}`, def.color, 15);
      audioRef.current.powerUp(id);
      vibrate(id === "second" ? [20, 40, 20, 40, 30] : 22);
      notifyRef.current(`${trRef.current(def.labelKey)} ${trRef.current("pwOn")}`, {
        kind: id === "second" ? "epic" : "success",
        icon: def.glyph,
        color: def.color,
      });
      if (s.duo)
        notifyRef.current(trRef.current(def.coopKey), { kind: "info", icon: "🤝", ttl: 1800 });
      s.shake = Math.max(s.shake, 8);
    };
    const gameOverNow = (byTime = false) => {
      const fs = Math.floor(s.score);
      // COOP : le joueur tombe à terre, la partie continue pour l'équipe
      if (s.duo && !byTime) {
        s.running = false;
        audioRef.current.hit();
        setScore(fs);
        duoDownRef.current();
        return;
      }
      s.over = true;
      s.running = false;
      audioRef.current.gameover();
      setScore(fs);
      setRunning(false);
      if (s.duo) {
        setGameOver(false);
        duoEndRef.current(fs);
        return;
      }
      setGameOver(true);
      finishRun(fs, s.mode, s.maxCombo);
    };

    const activateSkinPower = () => {
      const balance = SKIN_POWER_BALANCE[s.skinRarity];
      const duration = balance.durationMs;
      s.skinPowerCooldown = balance.cooldownMs;
      s.runPowers++;
      const def = SKIN_POWER_UI[s.skinPower];
      if (s.skinPower === "magnet") {
        s.skinPowerTimer = duration;
        s.powers.magnet = duration;
        setPowers({ ...s.powers });
      } else if (s.skinPower === "combo") {
        s.skinPowerTimer = duration;
        s.powers.x2 = duration;
        s.comboTimer = Math.max(s.comboTimer, duration);
        setPowers({ ...s.powers });
      } else if (s.skinPower === "lucky") {
        s.skinPowerTimer = duration;
      } else if (s.skinPower === "guardian") {
        s.skinPowerTimer = duration;
        s.powers.shield = duration;
        setPowers({ ...s.powers });
      } else if (s.skinPower === "cosmetic") {
        s.skinPowerTimer = duration;
        // No gameplay effects - purely visual/audio feedback
      } else {
        const bonus = Math.round(60 + balance.strength * (80 + s.combo * 18));
        s.score += bonus;
        setScore(Math.floor(s.score));
        popup(s.player.x, s.player.y - 30, `+${bonus}`, "#fff17a", 20);
      }
      burst(s.player.x, s.player.y, s.skinColors[1], 40, 1.6);
      wave(s.player.x, s.player.y, s.skinColors[0], 190, 4, 500);
      audioRef.current.power();
      vibrate([20, 35, 20]);
      notifyRef.current(`${def.icon} ${trRef.current(def.key)}`, {
        kind: "epic",
        icon: def.icon,
        ttl: 1800,
      });
    };

    const loop = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      // Qualité adaptative : si le mobile souffre, on réduit les particules (jamais le contrôle)
      s.fpsAcc += dt;
      s.fpsFrames++;
      if (s.fpsFrames >= 45) {
        const avg = s.fpsAcc / s.fpsFrames;
        s.q = avg > 26 ? 0.4 : avg > 20 ? 0.7 : 1;
        s.fpsAcc = 0;
        s.fpsFrames = 0;
      }
      // New background system
      drawBackground(ctx, s.background!, s.t, s.w, s.h, s.player.x, s.player.y);
      // Halloween moon overlay (kept from original)
      if (s.halloween) {
        const moonX = s.w - 76;
        const moonY = 92;
        const moonR = 34 + Math.min(8, Math.max(0, (s.t - 60_000) / 30_000) * 8);
        const moonGlow = ctx.createRadialGradient(
          moonX,
          moonY,
          moonR * 0.45,
          moonX,
          moonY,
          moonR * 2.4,
        );
        moonGlow.addColorStop(0, s.t >= 60_000 ? "rgba(255,72,108,0.25)" : "rgba(196,132,255,0.2)");
        moonGlow.addColorStop(1, "rgba(196,132,255,0)");
        ctx.fillStyle = moonGlow;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR * 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = s.t >= 60_000 ? "#ffb0a8" : "#eee1ff";
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#321846";
        ctx.globalAlpha = 0.22;
        for (const [cx, cy, radius] of [
          [-0.34, -0.15, 0.17],
          [0.2, 0.28, 0.12],
          [0.37, -0.32, 0.08],
        ]) {
          ctx.beginPath();
          ctx.arc(moonX + cx * moonR, moonY + cy * moonR, radius * moonR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      if (s.shake > 0) {
        const sx = rand(-s.shake, s.shake),
          sy = rand(-s.shake, s.shake);
        ctx.save();
        ctx.translate(sx, sy);
        s.shake *= 0.88;
      }

      if (s.running) {
        s.t += dt;
        while (s.t >= s.nextSurvivalMilestone) {
          s.nextSurvivalMilestone += 30_000;
          s.runBonusCoins += 15;
          s.score += 50;
          popup(s.w / 2, s.h * 0.32, "+50 · +15 🪙", "#fff17a", 17);
          wave(s.player.x, s.player.y, "#fff17a", 150, 3, 420);
          setScore(Math.floor(s.score));
          notifyRef.current(trRef.current("mechanicSurvivalReward"), {
            kind: "success",
            icon: "⏱️",
            ttl: 1800,
          });
        }
        s.skinPowerCooldown = Math.max(0, s.skinPowerCooldown - dt);
        s.skinPowerTimer = Math.max(0, s.skinPowerTimer - dt);
        if (skinPowerRequestRef.current) {
          skinPowerRequestRef.current = false;
          if (s.skinPowerCooldown <= 0) activateSkinPower();
        }
        s.skinPowerUiTimer += dt;
        if (s.skinPowerUiTimer >= 150) {
          s.skinPowerUiTimer = 0;
          setSkinPowerCooldownUi(Math.ceil(s.skinPowerCooldown / 1000));
          setSkinPowerActiveUi(Math.ceil(s.skinPowerTimer / 1000));
        }
        const minutes = s.t / 60_000;
        const surgeWave = s.mode === "surge" && isSurgeWave(s.t);
        s.difficulty =
          (s.mode === "hardcore"
            ? 1.5 + Math.min(1.8, minutes * 0.8)
            : s.mode === "zen"
              ? 0.82 + Math.min(0.45, minutes * 0.4)
              : s.mode === "surge"
                ? (surgeWave ? 1.3 : 0.9) + Math.min(surgeWave ? 0.55 : 0.3, minutes * 0.28)
                : s.mode === "treasure"
                  ? 1.02 + Math.min(0.65, minutes * 0.5)
                  : s.mode === "blitz"
                    ? 1.2 + Math.min(0.8, minutes * 0.7)
                    : 1.2 + Math.min(1.6, minutes * 0.6)) +
          (s.halloween && s.t >= 60_000 ? 0.3 : s.halloween && s.t >= 30_000 ? 0.15 : 0);
        if (s.lo.slowStart && s.t < 15000) s.difficulty *= 0.75;
        if (s.duration > 0) {
          const left = Math.max(0, s.duration - s.t);
          setTimeLeft(Math.ceil(left / 1000));
          if (left <= 0) {
            gameOverNow();
          }
        }
        const spawnBase = 700;
        const spawnMin = 250;
        const spawnRate = Math.max(
          spawnMin,
          spawnBase -
            s.t * 0.05 -
            (surgeWave ? 150 : 0) -
            (s.mode === "treasure" ? 70 : 0) -
            (s.halloween && s.t >= 60_000 ? 110 : s.halloween && s.t >= 30_000 ? 55 : 0),
        );
        if (s.t - s.lastSpawn > spawnRate) {
          spawn();
          if (Math.random() < Math.min(0.4, 0.12 * s.difficulty)) spawn();
          s.lastSpawn = s.t;
        }
        const pumpkinInterval = s.t >= 60_000 ? 2200 : s.t >= 30_000 ? 2900 : 3800;
        if (s.halloween && s.t - s.lastPumpkinSpawn >= pumpkinInterval) {
          spawnPumpkin();
          s.lastPumpkinSpawn = s.t;
        }
        if (s.halloween && s.t >= 60_000 && !s.halloweenBossSpawned) {
          const angle = Math.random() * Math.PI * 2;
          const bossX = angle < Math.PI ? -36 : s.w + 36;
          const bossY = rand(s.h * 0.2, s.h * 0.8);
          const dx = s.player.x - bossX;
          const dy = s.player.y - bossY;
          const distance = Math.hypot(dx, dy) || 1;
          s.entities.push({
            x: bossX,
            y: bossY,
            vx: (dx / distance) * 1.35,
            vy: (dy / distance) * 1.35,
            r: 28,
            life: 0,
            maxLife: 0,
            kind: "ghost",
            color: "#d4a4ff",
            angle: 0,
            spin: 0.025,
          });
          s.halloweenBossSpawned = true;
          wave(s.w / 2, s.h / 2, "#b05cff", 300, 5, 700);
          notifyRef.current(trRef.current("halloweenBoss"), {
            kind: "epic",
            icon: "👻",
            ttl: 2600,
          });
        }
        // Hardcore aussi a droit aux power-ups (plus rares) : ils sont indispensables au feeling
        const powerEvery =
          (s.mode === "hardcore" ? 16_000 : s.mode === "treasure" ? 11_000 : 9_500) *
          (s.lo.powerHunter ? 0.7 : 1);
        if (s.t - s.lastPower > powerEvery) {
          spawnPower();
          s.lastPower = s.t;
        }
        if (
          s.mode === "treasure" &&
          !s.entities.some((entity) => entity.kind === "vault") &&
          s.t - s.lastVaultSpawn >= 4_000
        ) {
          spawnVault();
        }

        // Tight tracking for touch/mouse (input already snaps on touch); smooth for keyboard
        const boosting = s.powers.boost > 0;
        const follow = boosting ? 0.72 : 0.55;
        s.player.x += (s.player.tx - s.player.x) * follow;
        s.player.y += (s.player.ty - s.player.y) * follow;
        s.player.x = Math.max(s.player.r, Math.min(s.w - s.player.r, s.player.x));
        s.player.y = Math.max(s.player.r, Math.min(s.h - s.player.r, s.player.y));
        if (s.mode === "surge" && isSurgeWave(s.t) && s.w > 0 && s.h > 0) {
          const cycle = Math.floor(s.t / RIFT_PERIOD_MS);
          const phase = (s.t % RIFT_PERIOD_MS) - RIFT_WARNING_START_MS;
          const angle = cycle * 1.1 + phase * 0.00042;
          const dx = s.player.x - s.w / 2;
          const dy = s.player.y - s.h / 2;
          const distanceToRift = Math.abs(dx * Math.sin(angle) - dy * Math.cos(angle));
          if (distanceToRift < 14 + s.player.r && s.invuln <= 0) {
            if (s.powers.shield > 0) {
              s.powers.shield = 0;
              setPowers({ ...s.powers });
              s.invuln = 600;
              wave(s.player.x, s.player.y, POWER_MAP.shield.color, 190, 4, 420);
              notifyRef.current(trRef.current("riftBlocked"), {
                kind: "warn",
                icon: "⛨",
                ttl: 1400,
              });
            } else if (s.secondCharges > 0) {
              s.secondCharges--;
              setSecondCharges(s.secondCharges);
              s.invuln = 1600;
              s.powers.shield = Math.max(s.powers.shield, 900);
              setPowers({ ...s.powers });
              wave(s.player.x, s.player.y, POWER_MAP.second.color, 260, 5, 600);
              notifyRef.current(trRef.current("riftBlocked"), {
                kind: "epic",
                icon: "✚",
                ttl: 1400,
              });
            } else {
              burst(s.player.x, s.player.y, "#ff2e6a", 60, 2);
              gameOverNow();
            }
          }
        }
        s.player.trail.push({ x: s.player.x, y: s.player.y });
        const trailLen = s.skinFx.trailLen + (boosting ? 10 : 0);
        while (s.player.trail.length > trailLen) s.player.trail.shift();
        // Trainée de vitesse
        if (boosting && Math.random() < 0.7 * s.q) {
          const a = Math.random() * Math.PI * 2;
          s.particles.push({
            x: s.player.x,
            y: s.player.y,
            vx: Math.cos(a) * 1.2,
            vy: Math.sin(a) * 1.2,
            r: rand(1, 2.5),
            life: 0,
            maxLife: 380,
            kind: "particle",
            color: POWER_MAP.boost.color,
          });
        }

        // Décompte des effets + animation de fin
        POWER_IDS.forEach((k) => {
          const before = s.powers[k];
          if (before <= 0) return;
          const next = Math.max(0, before - dt);
          s.powers[k] = next;
          if (next === 0) {
            const def = POWER_MAP[k];
            wave(s.player.x, s.player.y, def.color, 130, 2, 420);
            burst(s.player.x, s.player.y, def.color, 16, 1);
            audioRef.current.expire();
            notifyRef.current(`${trRef.current(def.labelKey)} ${trRef.current("pwEnd")}`, {
              kind: "warn",
              icon: def.glyph,
              ttl: 1500,
            });
            setPowers({ ...s.powers });
          }
        });
        s.invuln = Math.max(0, s.invuln - dt);
        s.comboTimer = Math.max(0, s.comboTimer - dt);
        if (s.comboTimer === 0 && s.combo > 0) {
          s.combo = 0;
        }

        const slowFactor = s.powers.slow > 0 ? 0.35 : 1;
        const magnetR =
          s.powers.magnet > 0
            ? s.skinPowerTimer > 0 && s.skinPower === "magnet"
              ? 140 + 55 * SKIN_POWER_BALANCE[s.skinRarity].strength
              : 210
            : s.lo.magnetCore
              ? 90
              : 0;

        for (let i = s.entities.length - 1; i >= 0; i--) {
          const e = s.entities[i];
          if (e.kind === "power" || e.kind === "pumpkin" || e.kind === "vault") {
            e.life += dt;
            e.angle = (e.angle || 0) + (e.spin || 0);
            if (e.life > e.maxLife) {
              s.entities.splice(i, 1);
              continue;
            }
          } else {
            if (magnetR && (e.kind === "orb" || e.kind === "bonusOrb")) {
              const dx = s.player.x - e.x,
                dy = s.player.y - e.y;
              const d = Math.hypot(dx, dy) || 1;
              if (d < magnetR) {
                e.vx += (dx / d) * 0.55;
                e.vy += (dy / d) * 0.55;
                // Filet de particules vers le joueur
                if (Math.random() < 0.25 * s.q) {
                  s.particles.push({
                    x: e.x,
                    y: e.y,
                    vx: (dx / d) * 3,
                    vy: (dy / d) * 3,
                    r: 1.4,
                    life: 0,
                    maxLife: 320,
                    kind: "particle",
                    color: POWER_MAP.magnet.color,
                  });
                }
              }
            }
            e.x += e.vx * slowFactor * (dt / 16);
            e.y += e.vy * slowFactor * (dt / 16);
            e.angle = (e.angle || 0) + (e.spin || 0);
            if (e.x < -60 || e.x > s.w + 60 || e.y < -60 || e.y > s.h + 60) {
              s.entities.splice(i, 1);
              continue;
            }
          }
          const shrink = e.kind === "hazard" && s.lo.hazardShrink ? 0.88 : 1;
          const rr = (e.r * shrink + s.player.r) ** 2;
          const distanceToPlayer = dist2(e, s.player);
          if (distanceToPlayer < rr) {
            if (e.kind === "vault" && s.mode === "treasure") {
              if (s.carriedRelics > 0) {
                const deposited = s.carriedRelics;
                const deliveryScore = deposited * 220 + Math.min(s.deliveredRelics, 40) * 10;
                s.score += deliveryScore;
                s.runBonusCoins += deposited * 30;
                s.deliveredRelics += deposited;
                s.carriedRelics = 0;
                setRelicsCarried(0);
                setRelicsDelivered(s.deliveredRelics);
                setScore(Math.floor(s.score));
                popup(e.x, e.y, `+${deliveryScore} · +${deposited * 30} 🪙`, "#72f7ff", 17);
                notifyRef.current(`${trRef.current("relicsBanked")}: ${deposited}`, {
                  kind: "success",
                  icon: "💠",
                  ttl: 1800,
                });
                wave(e.x, e.y, "#72f7ff", 210, 4, 500);
                burst(e.x, e.y, "#72f7ff", 32, 1.5);
                audioRef.current.record();
              } else {
                popup(e.x, e.y, trRef.current("noRelicsToBank"), "#c5d0e4", 12);
              }
              s.entities.splice(i, 1);
              s.lastVaultSpawn = s.t;
            } else if (e.kind === "pumpkin") {
              s.runPumpkins++;
              s.score += 30;
              setHalloweenRunPumpkins(s.runPumpkins);
              setScore(Math.floor(s.score));
              burst(e.x, e.y, "#ff8c1a", 24, 1.4);
              wave(e.x, e.y, "#ffd166", 100, 3, 360);
              popup(e.x, e.y - 20, "+30 🎃", "#ffb347", 16);
              audioRef.current.pickup(s.combo);
              s.entities.splice(i, 1);
            } else if (e.kind === "orb" || e.kind === "bonusOrb") {
              s.combo++;
              s.comboTimer = s.lo.comboKeeper
                ? 2880
                : s.skinPower === "combo" && s.skinPowerTimer > 0
                  ? 3200
                  : 1800;
              const comboUp = s.combo > s.maxCombo;
              if (comboUp) s.maxCombo = s.combo;
              const lucky =
                (s.lo.luckyOrbs && Math.random() < 0.1) ||
                (s.skinPowerTimer > 0 &&
                  s.skinPower === "lucky" &&
                  Math.random() < Math.min(0.48, 0.2 * SKIN_POWER_BALANCE[s.skinRarity].strength));
              const comboMultiplier =
                s.skinPowerTimer > 0 && s.skinPower === "combo"
                  ? 1 + SKIN_POWER_BALANCE[s.skinRarity].strength
                  : s.powers.x2 > 0
                    ? 2
                    : 1;
              const mul =
                comboMultiplier *
                (s.powers.boost > 0 ? 1.25 : 1) *
                (s.lo.scoreBoost ? 1.15 : 1) *
                (lucky ? 2 : 1);
              const isBonusOrb = e.kind === "bonusOrb";
              const isRelic = isBonusOrb && s.mode === "treasure";
              const gain = isRelic
                ? Math.round((10 + s.combo * 2) * mul * 0.5)
                : Math.round((10 + s.combo * 2 + (isBonusOrb ? 100 : 0)) * mul);
              if (isBonusOrb) {
                if (isRelic) {
                  s.carriedRelics = Math.min(6, s.carriedRelics + 1);
                  setRelicsCarried(s.carriedRelics);
                  notifyRef.current(`${trRef.current("relicCollected")} · ${s.carriedRelics}/6`, {
                    kind: "epic",
                    icon: "💠",
                    ttl: 1400,
                  });
                } else {
                  s.runBonusCoins += 25;
                  notifyRef.current(trRef.current("mechanicGoldOrb"), {
                    kind: "epic",
                    icon: "🌟",
                    ttl: 1800,
                  });
                }
              }
              s.score += gain;
              setScore(Math.floor(s.score));
              setCombo(s.combo);
              audioRef.current.pickup(s.combo);
              burst(e.x, e.y, s.skinColors[1], Math.round(18 * s.skinFx.particles), 1);
              popup(
                e.x,
                e.y,
                isRelic ? `💠 ${s.carriedRelics}/6` : isBonusOrb ? `+${gain} · +25 🪙` : `+${gain}`,
                isRelic
                  ? "#72f7ff"
                  : isBonusOrb
                    ? "#ffcc4d"
                    : s.powers.x2 > 0
                      ? POWER_MAP.x2.color
                      : s.skinColors[1],
                s.powers.x2 > 0 ? 16 : 13,
              );
              if (s.combo > 0 && s.combo % 10 === 0) {
                s.runBonusCoins += 5;
                wave(s.player.x, s.player.y, POWER_MAP.x2.color, 200, 3, 460);
                popup(s.player.x, s.player.y - 34, `×${s.combo}`, "#fff17a", 20);
                notifyRef.current(trRef.current("mechanicComboReward"), {
                  kind: "success",
                  icon: "⚡",
                  ttl: 1600,
                });
                vibrate(12);
              }
              // Nouveau record en direct
              if (!s.recordFired && s.bestAtStart > 0 && s.score > s.bestAtStart) {
                s.recordFired = true;
                audioRef.current.record();
                wave(s.player.x, s.player.y, "#fff17a", 320, 5, 700);
                burst(s.player.x, s.player.y, "#fff17a", 60, 2);
                vibrate([30, 50, 30]);
                notifyRef.current(trRef.current("newRecord"), { kind: "epic", icon: "🏆" });
                setRecordFlash(true);
                window.setTimeout(() => setRecordFlash(false), 900);
              }
              s.entities.splice(i, 1);
              s.runOrbs++;
            } else if (e.kind === "power" && e.power) {
              activatePower(e.power, e.x, e.y);
              s.entities.splice(i, 1);
            } else if (e.kind === "hazard" || e.kind === "ghost") {
              if (s.invuln > 0) {
                // rien : fenêtre d'invulnérabilité (retour en jeu / turbo)
              } else if (s.powers.shield > 0) {
                s.powers.shield = 0;
                setPowers({ ...s.powers });
                burst(e.x, e.y, POWER_MAP.shield.color, 44, 1.6);
                wave(s.player.x, s.player.y, POWER_MAP.shield.color, 200, 5, 480);
                s.shake = 16;
                s.invuln = 350;
                audioRef.current.powerUp("shield");
                vibrate(30);
                notifyRef.current(`${trRef.current("shield")} — ${trRef.current("pwEnd")}`, {
                  kind: "warn",
                  icon: "⛨",
                  ttl: 1600,
                });
                s.entities.splice(i, 1);
              } else if (s.secondCharges > 0) {
                // SECONDE CHANCE : on survit, les dangers proches sont pulvérisés
                s.secondCharges--;
                setSecondCharges(s.secondCharges);
                s.entities = s.entities.filter(
                  (o) =>
                    (o.kind !== "hazard" && o.kind !== "ghost") || dist2(o, s.player) > 240 ** 2,
                );
                s.invuln = 2200;
                s.powers.shield = Math.max(s.powers.shield, 1800);
                setPowers({ ...s.powers });
                burst(s.player.x, s.player.y, POWER_MAP.second.color, 90, 2.4);
                wave(s.player.x, s.player.y, POWER_MAP.second.color, 340, 6, 760);
                wave(s.player.x, s.player.y, "#ffffff", 200, 3, 520);
                s.shake = 22;
                audioRef.current.reviveDone();
                vibrate([40, 60, 40]);
                notifyRef.current(trRef.current("secondUsed"), { kind: "epic", icon: "✚" });
              } else {
                burst(s.player.x, s.player.y, "#ff2e6a", 80, 2.2);
                wave(s.player.x, s.player.y, "#ff2e6a", 280, 5, 620);
                s.shake = 28;
                audioRef.current.hit();
                vibrate([50, 30, 90]);
                gameOverNow();
              }
            }
          }
        }
        for (let i = s.particles.length - 1; i >= 0; i--) {
          const p = s.particles[i];
          p.life += dt;
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.97;
          p.vy *= 0.97;
          if (p.life > p.maxLife) s.particles.splice(i, 1);
        }
      }

      // Ondes + textes flottants continuent d'animer même à l'arrêt (fin de partie propre)
      for (let i = s.waves.length - 1; i >= 0; i--) {
        const w = s.waves[i];
        w.life += dt;
        w.r = 6 + (w.maxR - 6) * Math.min(1, w.life / w.maxLife);
        if (w.life > w.maxLife) s.waves.splice(i, 1);
      }
      for (let i = s.popups.length - 1; i >= 0; i--) {
        const p = s.popups[i];
        p.life += dt;
        p.y += p.vy * (dt / 16);
        if (p.life > p.maxLife) s.popups.splice(i, 1);
      }

      ctx.globalCompositeOperation = "lighter";
      const [tc0, tc1, tc2] = s.skinColors;
      const trail = s.player.trail;
      const trailStep = s.skinId === "jackolantern" ? 4 : s.skinRarity === "common" ? 2 : 1;
      for (let i = 1; i < trail.length; i += trailStep) {
        const tt = s.player.trail[i];
        const next = trail[Math.min(i + 1, trail.length - 1)];
        const prev = trail[i - 1];
        const age = i / trail.length;
        const size = s.player.r * (0.18 + age * (s.skinRarity === "common" ? 0.48 : 0.72));
        const angle = Math.atan2(next.y - prev.y, next.x - prev.x);
        const color = i % 2 === 0 ? tc0 : tc1;
        ctx.save();
        ctx.translate(tt.x, tt.y);
        ctx.rotate(angle);
        ctx.globalAlpha = age * (s.skinRarity === "common" ? 0.48 : 0.78);
        ctx.shadowColor = color;
        ctx.shadowBlur = s.skinRarity === "common" ? 5 : 10;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, size * 0.2);

        if (s.skinId === "jackolantern" && i === 1) {
          const pr = size;
          const c1 = tc1;
          const c2 = tc2;
          const pulseGlow = 1 + Math.sin(s.t / 140) * 0.13;
          ctx.shadowColor = "#ff8c1a";
          ctx.shadowBlur = 18 * pulseGlow;
          ctx.fillStyle = c2;
          ctx.beginPath();
          ctx.moveTo(-pr * 0.2, -pr * 0.68);
          ctx.quadraticCurveTo(-pr * 0.38, -pr * 1.14, pr * 0.05, -pr * 1.05);
          ctx.quadraticCurveTo(pr * 0.43, -pr * 0.96, pr * 0.23, -pr * 0.58);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = c1;
          ctx.beginPath();
          ctx.moveTo(0, -pr * 0.72);
          ctx.bezierCurveTo(pr * 0.94, -pr * 0.9, pr * 1.08, -pr * 0.15, pr * 0.83, pr * 0.3);
          ctx.bezierCurveTo(pr * 0.62, pr * 0.85, pr * 0.23, pr * 0.92, 0, pr * 0.88);
          ctx.bezierCurveTo(-pr * 0.23, pr * 0.92, -pr * 0.62, pr * 0.85, -pr * 0.83, pr * 0.3);
          ctx.bezierCurveTo(-pr * 1.08, -pr * 0.15, -pr * 0.94, -pr * 0.9, 0, -pr * 0.72);
          ctx.fill();
          ctx.strokeStyle = "#e66b12";
          ctx.lineWidth = Math.max(1, pr * 0.12);
          for (const ridge of [-0.42, 0, 0.42]) {
            ctx.beginPath();
            ctx.ellipse(ridge * pr, 0, pr * 0.2, pr * 0.73, 0, -Math.PI * 0.48, Math.PI * 0.48);
            ctx.stroke();
          }
          ctx.shadowColor = "#fff17a";
          ctx.shadowBlur = 12 * pulseGlow;
          ctx.fillStyle = "#fff17a";
          ctx.beginPath();
          ctx.moveTo(-pr * 0.56, -pr * 0.22);
          ctx.lineTo(-pr * 0.18, -pr * 0.08);
          ctx.lineTo(-pr * 0.49, pr * 0.08);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(pr * 0.56, -pr * 0.22);
          ctx.lineTo(pr * 0.18, -pr * 0.08);
          ctx.lineTo(pr * 0.49, pr * 0.08);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#48112d";
          ctx.beginPath();
          ctx.moveTo(-pr * 0.48, pr * 0.22);
          ctx.lineTo(-pr * 0.25, pr * 0.3);
          ctx.lineTo(-pr * 0.1, pr * 0.2);
          ctx.lineTo(0, pr * 0.31);
          ctx.lineTo(pr * 0.13, pr * 0.2);
          ctx.lineTo(pr * 0.28, pr * 0.3);
          ctx.lineTo(pr * 0.48, pr * 0.22);
          ctx.lineTo(pr * 0.4, pr * 0.53);
          ctx.quadraticCurveTo(0, pr * 0.72, -pr * 0.4, pr * 0.53);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#fff17a";
          ctx.beginPath();
          ctx.moveTo(-pr * 0.28, pr * 0.29);
          ctx.lineTo(-pr * 0.12, pr * 0.29);
          ctx.lineTo(-pr * 0.18, pr * 0.44);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(pr * 0.13, pr * 0.29);
          ctx.lineTo(pr * 0.29, pr * 0.29);
          ctx.lineTo(pr * 0.2, pr * 0.44);
          ctx.closePath();
          ctx.fill();
          const flame = Math.sin(s.t / 70) * pr * 0.08;
          ctx.strokeStyle = "#fff17a";
          ctx.lineWidth = Math.max(1, pr * 0.1);
          ctx.beginPath();
          ctx.moveTo(-pr * 0.82, -pr * 0.9 + flame);
          ctx.quadraticCurveTo(-pr * 1.2, -pr * 1.35, -pr * 0.85, -pr * 1.55 + flame);
          ctx.moveTo(pr * 0.82, -pr * 0.9 - flame);
          ctx.quadraticCurveTo(pr * 1.2, -pr * 1.35, pr * 0.85, -pr * 1.55 - flame);
          ctx.stroke();
        } else if (s.skinRarity === "common") {
          ctx.beginPath();
          ctx.moveTo(-size * 1.9, 0);
          ctx.lineTo(size * 1.2, 0);
          ctx.stroke();
        } else if (s.skinRarity === "rare") {
          tracePolygon(ctx, 0, 0, size, 4, Math.PI / 4);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          tracePolygon(ctx, 0, 0, size * 0.38, 4, Math.PI / 4);
          ctx.fill();
        } else if (s.skinRarity === "epic") {
          traceStar(ctx, 0, 0, size, size * 0.24, 4, s.t / 350 + i);
          ctx.fill();
        } else if (s.skinRarity === "legendary") {
          ctx.beginPath();
          ctx.moveTo(-size * 1.8, 0);
          ctx.quadraticCurveTo(-size * 0.15, -size * 0.2, size, -size);
          ctx.lineTo(size * 0.48, 0);
          ctx.lineTo(size, size);
          ctx.quadraticCurveTo(-size * 0.15, size * 0.2, -size * 1.8, 0);
          ctx.fill();
          ctx.fillStyle = tc2;
          ctx.globalAlpha *= 0.7;
          ctx.beginPath();
          ctx.moveTo(-size * 0.65, 0);
          ctx.lineTo(size * 0.55, -size * 0.35);
          ctx.lineTo(size * 0.18, 0);
          ctx.lineTo(size * 0.55, size * 0.35);
          ctx.closePath();
          ctx.fill();
        } else if (s.skinRarity === "mythic") {
          traceStar(ctx, 0, 0, size * 1.15, size * 0.5, 6, -s.t / 260 + i);
          ctx.fill();
          ctx.strokeStyle = tc2;
          ctx.lineWidth = Math.max(1, size * 0.16);
          ctx.beginPath();
          ctx.moveTo(-size * 1.5, 0);
          ctx.lineTo(-size * 0.65, 0);
          ctx.moveTo(size * 0.65, 0);
          ctx.lineTo(size * 1.5, 0);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(-size * 1.4, 0);
          ctx.lineTo(-size * 0.25, -size * 0.7);
          ctx.lineTo(size * 1.2, 0);
          ctx.lineTo(-size * 0.25, size * 0.7);
          ctx.closePath();
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(-size * 0.25, -size * 0.35);
          ctx.lineTo(size * 0.45, 0);
          ctx.lineTo(-size * 0.25, size * 0.35);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (s.running && s.mode === "surge" && (isSurgeTelegraph(s.t) || isSurgeWave(s.t))) {
        const cycle = Math.floor(s.t / RIFT_PERIOD_MS);
        const elapsed = s.t % RIFT_PERIOD_MS;
        const active = isSurgeWave(s.t);
        const phase = (elapsed - RIFT_WARNING_START_MS) * 0.00042;
        const angle = cycle * 1.1 + phase;
        const length = Math.hypot(s.w, s.h);
        ctx.save();
        ctx.translate(s.w / 2, s.h / 2);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(-length, 0);
        ctx.lineTo(length, 0);
        ctx.setLineDash(active ? [] : [14, 12]);
        ctx.strokeStyle = active ? "#ff285f" : "#fff17a";
        ctx.lineWidth = active ? 18 : 3;
        ctx.globalAlpha = active ? 0.85 : 0.6 + Math.sin(s.t / 100) * 0.2;
        ctx.shadowColor = active ? "#ff285f" : "#fff17a";
        ctx.shadowBlur = active ? 30 : 12;
        ctx.stroke();
        if (active) {
          ctx.strokeStyle = "#fff2f5";
          ctx.lineWidth = 3;
          ctx.globalAlpha = 0.9;
          ctx.stroke();
        }
        ctx.restore();
      }
      for (const e of s.entities) {
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(e.angle || 0);
        if (e.kind === "vault") {
          const pulse = 1 + Math.sin(s.t / 170) * 0.12;
          ctx.shadowColor = "#72f7ff";
          ctx.shadowBlur = 26;
          ctx.strokeStyle = "#72f7ff";
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(0, 0, e.r * 1.25 * pulse, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = e.life > e.maxLife * 0.72 ? "#ffcc4d" : "#d8fdff";
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.arc(
            0,
            0,
            e.r * 1.85,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * (1 - e.life / e.maxLife),
          );
          ctx.stroke();
          ctx.rotate(-(e.angle || 0) * 2);
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.arc(0, 0, e.r * 1.65, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "#d8fdff";
          tracePolygon(ctx, 0, 0, e.r * 0.68, 4, Math.PI / 4);
          ctx.fill();
          ctx.fillStyle = "#138ba0";
          tracePolygon(ctx, 0, 0, e.r * 0.35, 4, Math.PI / 4);
          ctx.fill();
        } else if (e.kind === "orb" || e.kind === "bonusOrb") {
          const orbColor = e.color;
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, e.r * 3);
          g.addColorStop(0, colorWithAlpha(orbColor, 1));
          g.addColorStop(0.4, colorWithAlpha(orbColor, 0.7));
          g.addColorStop(1, colorWithAlpha(orbColor, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, e.r * (e.kind === "bonusOrb" ? 3.6 : 3), 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = visualStyle("orb", s.orbStyle).colors[1]!;
          ctx.beginPath();
          ctx.arc(0, 0, e.r * 0.7, 0, Math.PI * 2);
          ctx.fill();
          if (e.kind === "bonusOrb") {
            if (s.mode === "treasure") {
              ctx.strokeStyle = "#d8fdff";
              ctx.lineWidth = 2;
              tracePolygon(ctx, 0, 0, e.r * 1.3, 4, s.t / 500);
              ctx.stroke();
              ctx.fillStyle = "#d8fdff";
              tracePolygon(ctx, 0, 0, e.r * 0.34, 4, -s.t / 500);
              ctx.fill();
            } else {
              ctx.strokeStyle = "#fff5bd";
              ctx.lineWidth = 2;
              traceStar(ctx, 0, 0, e.r * 1.25, e.r * 0.52, 5, s.t / 260);
              ctx.stroke();
            }
          }
        } else if (e.kind === "pumpkin") {
          const glow = 1 + Math.sin(s.t / 130 + e.x) * 0.12;
          ctx.shadowColor = "#ff8c1a";
          ctx.shadowBlur = 22;
          ctx.fillStyle = "#ff8c1a";
          ctx.beginPath();
          ctx.ellipse(0, 1, e.r * 0.76 * glow, e.r * 0.64 * glow, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffc04d";
          for (const side of [-1, 0, 1]) {
            ctx.beginPath();
            ctx.ellipse(side * e.r * 0.38, 1, e.r * 0.2, e.r * 0.6, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = "#66330a";
          ctx.fillRect(-2, -e.r * 0.94, 4, e.r * 0.42);
          ctx.fillStyle = "#39102f";
          ctx.beginPath();
          ctx.moveTo(-e.r * 0.34, -2);
          ctx.lineTo(-e.r * 0.13, -e.r * 0.34);
          ctx.lineTo(0, -1);
          ctx.lineTo(e.r * 0.13, -e.r * 0.34);
          ctx.lineTo(e.r * 0.34, -2);
          ctx.lineTo(e.r * 0.22, e.r * 0.2);
          ctx.lineTo(-e.r * 0.22, e.r * 0.2);
          ctx.closePath();
          ctx.fill();
        } else if (e.kind === "ghost") {
          const ghostPulse = 1 + Math.sin(s.t / 120) * 0.08;
          ctx.shadowColor = "#d4a4ff";
          ctx.shadowBlur = 28;
          ctx.fillStyle = "#c39bff";
          ctx.beginPath();
          ctx.moveTo(0, -e.r * ghostPulse);
          ctx.bezierCurveTo(e.r * 1.1, -e.r, e.r * 1.05, e.r * 0.42, e.r * 0.82, e.r * 0.92);
          ctx.lineTo(e.r * 0.36, e.r * 0.64 + Math.sin(s.t / 90) * 3);
          ctx.lineTo(0, e.r * 0.98);
          ctx.lineTo(-e.r * 0.38, e.r * 0.66 + Math.cos(s.t / 90) * 3);
          ctx.lineTo(-e.r * 0.82, e.r * 0.92);
          ctx.bezierCurveTo(-e.r * 1.05, e.r * 0.42, -e.r * 1.1, -e.r, 0, -e.r * ghostPulse);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = "#321846";
          ctx.beginPath();
          ctx.ellipse(-e.r * 0.32, -e.r * 0.08, e.r * 0.12, e.r * 0.2, 0, 0, Math.PI * 2);
          ctx.ellipse(e.r * 0.32, -e.r * 0.08, e.r * 0.12, e.r * 0.2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ff8c1a";
          ctx.beginPath();
          ctx.arc(0, e.r * 0.25, e.r * 0.13, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.kind === "hazard") {
          const spikeStyle = visualStyle("spikes", s.spikeStyle);
          const glowColor = s.halloween ? "#b05cff" : spikeStyle.colors[0]!;
          const bodyColor = s.halloween
            ? "#8e44d8"
            : s.spikeStyle === "void"
              ? "#25133f"
              : spikeStyle.colors[0]!;
          const outlineColor = s.halloween ? "#ead6ff" : spikeStyle.colors[1]!;
          // Compact halo (smaller radius = sharper on high-DPR mobile)
          const g = ctx.createRadialGradient(0, 0, e.r * 0.6, 0, 0, e.r * 1.6);
          g.addColorStop(0, colorWithAlpha(glowColor, 0.65));
          g.addColorStop(1, colorWithAlpha(glowColor, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, e.r * 1.6, 0, Math.PI * 2);
          ctx.fill();
          // Crisp solid body
          ctx.fillStyle = bodyColor;
          ctx.beginPath();
          ctx.arc(0, 0, e.r, 0, Math.PI * 2);
          ctx.fill();
          // Sharp spike ring outline
          ctx.strokeStyle = outlineColor;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          const spikes =
            s.spikeStyle === "crystal"
              ? 4
              : s.spikeStyle === "flame"
                ? 3
                : s.spikeStyle === "void"
                  ? 12
                  : 8;
          for (let k = 0; k < spikes * 2; k++) {
            const innerRadius =
              s.spikeStyle === "crystal" ? 0.48 : s.spikeStyle === "flame" ? 0.58 : 0.7;
            const rr = k % 2 === 0 ? e.r * 1.2 : e.r * innerRadius;
            const a = (k / (spikes * 2)) * Math.PI * 2;
            const px = Math.cos(a) * rr,
              py = Math.sin(a) * rr;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
          // Bright core
          ctx.fillStyle = "#fff";
          ctx.beginPath();
          ctx.arc(0, 0, e.r * 0.3, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.kind === "power") {
          const def = POWER_MAP[e.power as PowerId];
          const c = def?.color || "#fff17a";
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, e.r * 3);
          g.addColorStop(0, c);
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, e.r * 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = c;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            const px = Math.cos(a) * e.r,
              py = Math.sin(a) * e.r;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
          ctx.fillStyle = "#0b0620";
          ctx.font = "bold 12px Orbitron, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(def?.glyph || "?", 0, 1);
        }
        ctx.restore();
      }
      for (const p of s.particles) {
        const a = 1 - p.life / p.maxLife;
        ctx.fillStyle = p.color;
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Ondes de choc
      for (const w of s.waves) {
        const a = 1 - w.life / w.maxLife;
        ctx.globalAlpha = a * 0.9;
        ctx.strokeStyle = w.color;
        ctx.lineWidth = w.width * a + 0.5;
        ctx.beginPath();
        ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Scores flottants
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const p of s.popups) {
        const a = 1 - p.life / p.maxLife;
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.font = `bold ${p.size}px Orbitron, sans-serif`;
        ctx.fillText(p.text, p.x, p.y);
      }
      ctx.globalAlpha = 1;

      // Player with skin
      const pr = s.player.r;
      const hasShield = s.powers.shield > 0;
      if (hasShield) {
        ctx.strokeStyle = "rgba(160,255,234,0.9)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(s.player.x, s.player.y, pr + 10 + Math.sin(s.t / 100) * 2, 0, Math.PI * 2);
        ctx.stroke();
      }
      const [c0, c1, c2] = s.skinColors;
      const pulse = 1 + Math.sin(s.t / 200) * s.skinFx.pulse;
      // Mythic/legendary aura ring
      if (s.skinFx.aura > 0) {
        const ar = pr * (2.2 + s.skinFx.aura) * pulse;
        const ag = ctx.createRadialGradient(
          s.player.x,
          s.player.y,
          pr * 0.8,
          s.player.x,
          s.player.y,
          ar,
        );
        ag.addColorStop(0, `${c1}55`);
        ag.addColorStop(0.6, `${c1}22`);
        ag.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = ag;
        ctx.beginPath();
        ctx.arc(s.player.x, s.player.y, ar, 0, Math.PI * 2);
        ctx.fill();
      }
      const pg = ctx.createRadialGradient(
        s.player.x,
        s.player.y,
        0,
        s.player.x,
        s.player.y,
        pr * 3 * pulse,
      );
      pg.addColorStop(0, c0);
      pg.addColorStop(0.3, c1);
      pg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(s.player.x, s.player.y, pr * 3 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c2;
      ctx.beginPath();
      ctx.arc(s.player.x, s.player.y, pr * 0.9 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(s.player.x, s.player.y, pr * 0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(s.player.x, s.player.y);
      ctx.rotate(s.t / (s.skinRarity === "mythic" ? 1100 : 2200));
      ctx.lineWidth = Math.max(1.4, pr * 0.12);
      ctx.strokeStyle = c0;
      ctx.fillStyle = c1;
      ctx.shadowColor = c1;
      ctx.shadowBlur = 8 + s.skinFx.aura * 2;
      if (s.skinId === "jackolantern") {
        const pulseGlow = 1 + Math.sin(s.t / 140) * 0.13;
        ctx.shadowColor = "#ff8c1a";
        ctx.shadowBlur = 18 * pulseGlow;
        ctx.fillStyle = c1;
        ctx.beginPath();
        ctx.moveTo(0, -pr * 0.72);
        ctx.bezierCurveTo(pr * 0.94, -pr * 0.9, pr * 1.08, -pr * 0.15, pr * 0.83, pr * 0.3);
        ctx.bezierCurveTo(pr * 0.62, pr * 0.85, pr * 0.23, pr * 0.92, 0, pr * 0.88);
        ctx.bezierCurveTo(-pr * 0.23, pr * 0.92, -pr * 0.62, pr * 0.85, -pr * 0.83, pr * 0.3);
        ctx.bezierCurveTo(-pr * 1.08, -pr * 0.15, -pr * 0.94, -pr * 0.9, 0, -pr * 0.72);
        ctx.fill();
        ctx.strokeStyle = "#e66b12";
        ctx.lineWidth = Math.max(1, pr * 0.14);
        for (const ridge of [-0.42, 0, 0.42]) {
          ctx.beginPath();
          ctx.ellipse(ridge * pr, 0, pr * 0.2, pr * 0.73, 0, -Math.PI * 0.48, Math.PI * 0.48);
          ctx.stroke();
        }
        ctx.fillStyle = c2;
        ctx.beginPath();
        ctx.moveTo(-pr * 0.2, -pr * 0.68);
        ctx.quadraticCurveTo(-pr * 0.38, -pr * 1.14, pr * 0.05, -pr * 1.05);
        ctx.quadraticCurveTo(pr * 0.43, -pr * 0.96, pr * 0.23, -pr * 0.58);
        ctx.closePath();
        ctx.fill();
        ctx.shadowColor = "#fff17a";
        ctx.shadowBlur = 12 * pulseGlow;
        ctx.fillStyle = "#fff17a";
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(side * pr * 0.56, -pr * 0.22);
          ctx.lineTo(side * pr * 0.18, -pr * 0.08);
          ctx.lineTo(side * pr * 0.49, pr * 0.08);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = "#48112d";
        ctx.beginPath();
        ctx.moveTo(-pr * 0.48, pr * 0.22);
        ctx.lineTo(-pr * 0.25, pr * 0.3);
        ctx.lineTo(-pr * 0.1, pr * 0.2);
        ctx.lineTo(0, pr * 0.31);
        ctx.lineTo(pr * 0.13, pr * 0.2);
        ctx.lineTo(pr * 0.28, pr * 0.3);
        ctx.lineTo(pr * 0.48, pr * 0.22);
        ctx.lineTo(pr * 0.4, pr * 0.53);
        ctx.quadraticCurveTo(0, pr * 0.72, -pr * 0.4, pr * 0.53);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#fff17a";
        ctx.lineWidth = Math.max(1, pr * 0.1);
        ctx.beginPath();
        ctx.moveTo(-pr * 0.82, -pr * 0.9);
        ctx.quadraticCurveTo(
          -pr * 1.2,
          -pr * 1.35,
          -pr * 0.85,
          -pr * 1.55 + Math.sin(s.t / 70) * pr * 0.08,
        );
        ctx.moveTo(pr * 0.82, -pr * 0.9);
        ctx.quadraticCurveTo(
          pr * 1.2,
          -pr * 1.35,
          pr * 0.85,
          -pr * 1.55 - Math.sin(s.t / 70) * pr * 0.08,
        );
        ctx.stroke();
      } else if (s.skinRarity === "common") {
        tracePolygon(ctx, 0, 0, pr * 0.74, 4, Math.PI / 4);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-pr * 0.38, pr * 0.2);
        ctx.lineTo(pr * 0.28, -pr * 0.3);
        ctx.stroke();
      } else if (s.skinRarity === "rare") {
        tracePolygon(ctx, 0, 0, pr * 0.9, 4, Math.PI / 4);
        ctx.stroke();
        tracePolygon(ctx, 0, 0, pr * 0.62, 4, 0);
        ctx.globalAlpha = 0.7;
        ctx.stroke();
      } else if (s.skinRarity === "epic") {
        traceStar(ctx, 0, 0, pr * 0.98, pr * 0.68, 8, Math.PI / 8);
        ctx.stroke();
        ctx.globalAlpha = 0.85;
        traceStar(ctx, 0, 0, pr * 0.48, pr * 0.2, 4, Math.PI / 4);
        ctx.fill();
      } else if (s.skinRarity === "legendary") {
        for (let wing = -1; wing <= 1; wing += 2) {
          ctx.beginPath();
          ctx.moveTo(0, -pr * 0.2);
          ctx.quadraticCurveTo(wing * pr * 1.1, -pr * 0.95, wing * pr * 0.82, 0);
          ctx.quadraticCurveTo(wing * pr * 1.1, pr * 0.95, 0, pr * 0.2);
          ctx.stroke();
        }
        tracePolygon(ctx, 0, 0, pr * 0.48, 3, -Math.PI / 2);
        ctx.fill();
      } else if (s.skinRarity === "mythic") {
        tracePolygon(ctx, 0, 0, pr * 1.05, 6, Math.PI / 6);
        ctx.stroke();
        traceStar(ctx, 0, 0, pr * 0.8, pr * 0.34, 6, -s.t / 300);
        ctx.stroke();
        for (let shard = 0; shard < 4; shard++) {
          const angle = (shard / 4) * Math.PI * 2 + s.t / 500;
          tracePolygon(
            ctx,
            Math.cos(angle) * pr * 1.24,
            Math.sin(angle) * pr * 1.24,
            pr * 0.16,
            4,
            Math.PI / 4,
          );
          ctx.fill();
        }
      } else {
        tracePolygon(ctx, 0, 0, pr * 1.08, 6, Math.PI / 6);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-pr * 0.62, 0);
        ctx.lineTo(0, -pr * 0.62);
        ctx.lineTo(pr * 0.62, 0);
        ctx.lineTo(0, pr * 0.62);
        ctx.closePath();
        ctx.stroke();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = c2;
        tracePolygon(ctx, 0, 0, pr * 0.28, 4, Math.PI / 4);
        ctx.fill();
      }
      ctx.restore();

      ctx.globalCompositeOperation = "source-over";
      if (s.shake > 0) ctx.restore();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [finishRun]);

  useEffect(() => {
    audioRef.current.setMuted(muted);
  }, [muted]);

  // Share button — Web Share, else clipboard + open X intent
  const share = async () => {
    const url = window.location.href;
    const text =
      lang === "fr"
        ? `J'ai fait ${score} points en ${t(lang, MODES.find((m) => m.id === mode)!.nameKey)} sur NEON RUSH 🎮✨ Tu bats ça ?`
        : lang === "es"
          ? `¡Conseguí ${score} puntos en ${t(lang, MODES.find((m) => m.id === mode)!.nameKey)} en NEON RUSH 🎮✨! ¿Puedes superarlo?`
          : `I scored ${score} in ${t(lang, MODES.find((m) => m.id === mode)!.nameKey)} on NEON RUSH 🎮✨ Beat that?`;
    // Try Web Share API
    if (
      typeof navigator !== "undefined" &&
      (navigator as Navigator & { share?: (data: ShareData) => Promise<void> }).share
    ) {
      try {
        await (navigator as Navigator & { share: (data: ShareData) => Promise<void> }).share({
          title: "NEON RUSH",
          text,
          url,
        });
        return;
      } catch {
        /* user cancelled or blocked, fall through */
      }
    }
    // Clipboard fallback
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      showToast(tr("shared"));
    } catch {
      showToast(tr("shared"));
    }
    // Open Twitter/X intent in new tab as bonus
    const intent = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
    window.open(intent, "_blank", "noopener,noreferrer");
  };

  // Pass helpers
  const passTier = Math.min(PASS_TIERS, Math.floor(prog.xp / PASS_XP_PER_TIER));
  const passProgressPct = ((prog.xp % PASS_XP_PER_TIER) / PASS_XP_PER_TIER) * 100;

  // Auto-scroll Battle Pass list to current tier when opening the panel
  useEffect(() => {
    if (panel !== "pass") return;
    const id = window.setTimeout(() => {
      const list = passListRef.current;
      if (!list) return;
      const tier = Math.min(passTier, PASS_TIERS - 1);
      const el = list.querySelector<HTMLElement>(`[data-tier="${tier}"]`);
      if (el) list.scrollTo({ top: Math.max(0, el.offsetTop - 80), behavior: "smooth" });
    }, 80);
    return () => window.clearTimeout(id);
  }, [panel, passTier]);

  const claimTier = (i: number) => {
    if (i >= passTier || prog.claimed.includes(i)) return;
    const reward = PASS_REWARDS[i]!;
    setProg((p) => {
      let np = { ...p, claimed: [...p.claimed, i] };
      if (reward.type === "coins") np = { ...np, coins: np.coins + (reward.value as number) };
      else if (reward.type === "xp") np = { ...np, xp: np.xp + (reward.value as number) };
      else if (reward.type === "chest")
        np = {
          ...np,
          inventory: {
            ...np.inventory,
            coinChests: (np.inventory.coinChests ?? 0) + (reward.value as number),
          },
        };
      else if (reward.type === "skin") {
        const sk = reward.value as SkinId;
        if (!np.owned.includes(sk)) np = { ...np, owned: [...np.owned, sk] };
      }
      if ((i + 1) % 10 === 0) np = { ...np, gems: np.gems + 15 };
      return np;
    });
    showToast(tr("claimed"));
  };

  const buySkin = (id: SkinId) => {
    const sk = SKINS.find((s) => s.id === id)!;
    if (sk.passOnly || sk.chestOnly) return; // legendary/mythic = chest only
    if (prog.owned.includes(id)) return;
    if (prog.coins < sk.price) {
      showToast(tr("notEnough"));
      return;
    }
    setProg((p) => ({ ...p, coins: p.coins - sk.price, owned: [...p.owned, id] }));
    showToast(tr("owned"));
  };
  const equipVisual = (category: VisualCategory, id: string) => {
    if (!VISUAL_SHOP_ITEMS[category].some((item) => item.id === id)) return;
    const key = `${category}:${id}`;
    if (!prog.ownedVisuals.includes(key)) return;
    setProg((p) => {
      if (!p.ownedVisuals.includes(key)) return p;
      if (category === "background") return { ...p, backgroundStyle: id as BackgroundStyleId };
      if (category === "orb") return { ...p, orbStyle: id as OrbStyleId };
      return { ...p, spikeStyle: id as SpikeStyleId };
    });
  };
  const buyVisual = (category: VisualCategory, id: string) => {
    const item = VISUAL_SHOP_ITEMS[category].find((entry) => entry.id === id);
    if (!item) return;
    const key = `${category}:${id}`;
    if (prog.ownedVisuals.includes(key)) {
      equipVisual(category, id);
      return;
    }
    if (prog.coins < item.price) {
      showToast(tr("notEnough"));
      return;
    }
    setProg((p) => {
      if (p.ownedVisuals.includes(key) || p.coins < item.price) return p;
      const next = { ...p, coins: p.coins - item.price, ownedVisuals: [...p.ownedVisuals, key] };
      if (category === "background") return { ...next, backgroundStyle: id as BackgroundStyleId };
      if (category === "orb") return { ...next, orbStyle: id as OrbStyleId };
      return { ...next, spikeStyle: id as SpikeStyleId };
    });
    showToast(tr("owned"));
  };
  const equipSkin = (id: SkinId) => {
    if (!prog.owned.includes(id)) return;
    setProg((p) => ({ ...p, equipped: id }));
  };
  const loginRewardDay = utcDay;
  const previousLoginDay = new Date(Date.parse(`${loginRewardDay}T00:00:00.000Z`) - 86400000)
    .toISOString()
    .slice(0, 10);
  const dailyRewardClaimed = prog.dailyLoginDay === loginRewardDay;
  const nextLoginStreak = dailyRewardClaimed
    ? prog.dailyLoginStreak
    : prog.dailyLoginDay === previousLoginDay
      ? prog.dailyLoginStreak + 1
      : 1;
  const dailyRewardIndex = (Math.max(1, nextLoginStreak) - 1) % DAILY_LOGIN_REWARDS.length;
  const dailyReward = DAILY_LOGIN_REWARDS[dailyRewardIndex];
  const claimDailyReward = () => {
    if (dailyRewardClaimed) return;
    setProg((p) => {
      if (p.dailyLoginDay === loginRewardDay) return p;
      const streak = p.dailyLoginDay === previousLoginDay ? p.dailyLoginStreak + 1 : 1;
      const reward = DAILY_LOGIN_REWARDS[(streak - 1) % DAILY_LOGIN_REWARDS.length];
      return {
        ...p,
        coins: p.coins + reward.coins,
        xp: p.xp + reward.xp,
        dailyLoginDay: loginRewardDay,
        dailyLoginStreak: streak,
        stats: bumpStats(p.stats, { dailyClaims: 1 }),
      };
    });
    audioRef.current.power();
    showToast(`+${dailyReward.coins} 🪙 · +${dailyReward.xp} XP`);
  };
  /** Coffres restants aujourd'hui (reset à minuit UTC). */
  const chestDay = chestDayKey();
  const chestUsed = prog.chestDay === chestDay ? (prog.chestUsed ?? 0) : 0;
  const chestLeft = Math.max(0, DAILY_CHEST_LIMIT - chestUsed);
  const chestResetLabel = (() => {
    const ms = msUntilChestReset();
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    return `${h}h ${String(m).padStart(2, "0")}m`;
  })();

  const openChest = () => {
    if (chestLeft <= 0) {
      showToast(tr("noChestLeft"));
      return;
    }
    if (prog.coins < CHEST_COST) {
      showToast(tr("notEnough"));
      return;
    }
    const reward = rollChestReward(prog.owned);
    const skinDef = reward.type === "skin" ? SKINS.find((k) => k.id === reward.skin) : undefined;
    setProg((p) => {
      let np = {
        ...p,
        coins: p.coins - CHEST_COST,
        chestDay,
        chestUsed: chestUsed + 1,
        stats: bumpStats(p.stats, { chests: 1 }),
      };
      if (reward.type === "skin") np = { ...np, owned: [...np.owned, reward.skin] };
      else np = { ...np, coins: np.coins + reward.coins };
      return np;
    });
    // Animation cinématique d'ouverture
    setChestFx({
      stage: "shake",
      rarity: reward.rarity,
      name: reward.type === "skin" ? (skinDef?.name ?? reward.skin) : `+${reward.coins} 🪙`,
      colors: (skinDef?.colors as [string, string, string]) ?? ["#fff17a", "#ffb36b", "#ff8ad1"],
    });
    window.setTimeout(() => setChestFx((c) => (c ? { ...c, stage: "reveal" } : c)), 900);
    window.setTimeout(() => setChestFx(null), 3200);
    if (reward.rarity === "mythic") audioRef.current.mythicSound();
    else if (reward.rarity === "legendary") audioRef.current.legendarySound();
    else audioRef.current.power();
    vibrate(reward.rarity === "mythic" ? [30, 60, 30, 60, 40] : 20);
  };

  const claimMission = (id: string) => {
    const tpl = findTemplate(id);
    if (!tpl) return;
    setProg((p) => {
      const done = (m: { id: string; progress: number; claimed: boolean }) =>
        m.id === id && !m.claimed && m.progress >= tpl.target;
      const dailyHit = p.missions.daily.list.some(done);
      const weeklyHit = p.missions.weekly.list.some(done);
      if (!dailyHit && !weeklyHit) return p;
      const upd = (list: typeof p.missions.daily.list) =>
        list.map((m) => (done(m) ? { ...m, claimed: true } : m));
      return {
        ...p,
        coins: p.coins + tpl.coins,
        xp: p.xp + tpl.xp,
        missions: {
          daily: { ...p.missions.daily, list: upd(p.missions.daily.list) },
          weekly: { ...p.missions.weekly, list: upd(p.missions.weekly.list) },
        },
      };
    });
    showToast(`+${tpl.coins} 🪙 · +${tpl.xp} XP`);
  };

  const claimHalloweenReward = (rewardId: string) => {
    const reward = HALLOWEEN_REWARDS.find((entry) => entry.id === rewardId);
    if (
      !reward ||
      prog.halloweenPumpkins < reward.pumpkins ||
      prog.halloweenClaims.includes(reward.id)
    )
      return;
    setProg((p) => {
      if (p.halloweenPumpkins < reward.pumpkins || p.halloweenClaims.includes(reward.id)) return p;
      const skin = reward.kind === "skin" ? reward.skin : null;
      return {
        ...p,
        coins: p.coins + (reward.kind === "coins" ? reward.amount : 0),
        owned: skin && !p.owned.includes(skin) ? [...p.owned, skin] : p.owned,
        halloweenClaims: [...p.halloweenClaims, reward.id],
      };
    });
    const skinId = reward.kind === "skin" ? reward.skin : null;
    if (skinId) {
      showToast(`${SKINS.find((skin) => skin.id === skinId)?.name ?? skinId} ✨`);
    } else if (reward.kind === "coins") {
      showToast(`+${reward.amount} 🪙`);
    }
    audioRef.current.power();
  };

  // Leaderboard: load + realtime when panel open
  useEffect(() => {
    if (panel !== "leaderboard") return;
    let cancel = false;
    const load = async () => {
      setLbLoading(true);
      setLbError(false);
      try {
        const [rowsResult, mineResult] = await Promise.allSettled([
          fetchLbFn({ data: { mode: lbMode } }),
          user
            ? fetchRankFn({ data: { mode: lbMode } })
            : deviceId
              ? guestRankFn({ data: { deviceId, mode: lbMode } })
              : Promise.resolve(null),
        ]);
        if (!cancel) {
          if (rowsResult.status === "fulfilled") {
            setLbRows(rowsResult.value as LbRow[]);
          } else {
            console.error("Could not load the leaderboard scores.", rowsResult.reason);
            setLbError(true);
          }
          if (mineResult.status === "fulfilled") {
            setMyRank(
              mineResult.value as { score: number; rank: number | null; total: number } | null,
            );
          } else {
            console.error("Could not load the personal leaderboard rank.", mineResult.reason);
            setMyRank(null);
            setLbError(true);
          }
        }
      } catch (error) {
        console.error("Could not load the leaderboard.", error);
        if (!cancel) setLbError(true);
      } finally {
        if (!cancel) setLbLoading(false);
      }
    };
    load();
    const ch = supabase
      .channel(`lb-${lbMode}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "leaderboard_scores", filter: `mode=eq.${lbMode}` },
        () => load(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "guest_scores", filter: `mode=eq.${lbMode}` },
        () => load(),
      )
      .subscribe();
    const poll = window.setInterval(() => void load(), 30000);
    return () => {
      cancel = true;
      window.clearInterval(poll);
      supabase.removeChannel(ch);
    };
  }, [panel, lbMode, user, deviceId, fetchLbFn, fetchRankFn, guestRankFn]);

  // Aligne les meilleurs scores affichés (et donc le rang + les notifications de record)
  // sur ceux enregistrés au classement mondial.
  useEffect(() => {
    if (!user) return;
    let cancel = false;
    fetchMyBestsFn({})
      .then((remote) => {
        if (cancel || !remote) return;
        setProg((p) => {
          let changed = false;
          const bestByMode = { ...p.bestByMode };
          for (const m of MODES) {
            const r = Math.floor((remote as Record<string, number>)[m.id] ?? 0);
            if (r > (bestByMode[m.id] || 0)) {
              bestByMode[m.id] = r;
              changed = true;
            }
          }
          return changed ? { ...p, bestByMode } : p;
        });
      })
      .catch(() => {
        /* noop */
      });
    return () => {
      cancel = true;
    };
  }, [user, fetchMyBestsFn, lbRows]);

  // Invité : aligne les meilleurs scores locaux sur ceux enregistrés au classement.
  useEffect(() => {
    if (user || !deviceId) return;
    let cancel = false;
    guestBestsFn({ data: { deviceId } })
      .then((remote) => {
        if (cancel || !remote) return;
        setProg((p) => {
          let changed = false;
          const bestByMode = { ...p.bestByMode };
          for (const m of MODES) {
            const r = Math.floor((remote as Record<string, number>)[m.id] ?? 0);
            if (r > (bestByMode[m.id] || 0)) {
              bestByMode[m.id] = r;
              changed = true;
            }
          }
          return changed ? { ...p, bestByMode } : p;
        });
      })
      .catch(() => {
        /* noop */
      });
    return () => {
      cancel = true;
    };
  }, [user, deviceId, guestBestsFn]);

  /* ------------------------- BADGES DE NOTIFICATION -------------------------
   * Chaque source déclare une signature de « ce qu'il y a à voir ».
   * Ouvrir l'onglet éteint le badge. Ajouter une source = ajouter une entrée. */
  const badgeSignals = useMemo<Record<string, BadgeSignal>>(() => {
    // Pass : paliers débloqués non réclamés
    const passReady = PASS_REWARDS.reduce(
      (n, _r, i) => n + (i < passTier && !prog.claimed.includes(i) ? 1 : 0),
      0,
    );
    // Quêtes : missions terminées non réclamées
    const missionReady = (["daily", "weekly"] as const).reduce(
      (n, b) =>
        n +
        prog.missions[b].list.filter((m) => {
          const tpl = findTemplate(m.id);
          return tpl && !m.claimed && m.progress >= tpl.target;
        }).length,
      0,
    );
    // Skins : nouveaux skins obtenus
    const ownedCount = prog.owned.length;

    return {
      pass:
        passReady > 0 ? { sig: `t${passTier}:c${prog.claimed.length}`, count: passReady } : null,
      missions:
        missionReady > 0
          ? {
              sig: `m${missionReady}:${prog.missions.daily.seed}:${prog.missions.weekly.seed}`,
              count: missionReady,
            }
          : null,
      leaderboard: { sig: `r${myRank?.rank ?? "na"}`, count: 0 },
      shop: chestLeft > 0 ? { sig: `${chestDayKey()}:${chestLeft}`, count: chestLeft } : null,
      dailyReward: dailyRewardClaimed ? null : { sig: `daily:${loginRewardDay}`, count: 1 },
      skins: ownedCount > 1 ? { sig: `s${ownedCount}`, count: 0 } : null,
    };
  }, [
    passTier,
    prog.claimed,
    prog.missions,
    prog.stats,
    prog.owned,
    myRank,
    chestLeft,
    dailyRewardClaimed,
    loginRewardDay,
  ]);

  const { badge, markSeen } = useBadges(scope, badgeSignals);

  // Ouvrir un onglet = l'avoir consulté.
  useEffect(() => {
    if (!panel) return;
    const id = window.setTimeout(() => markSeen(panel), 400);
    return () => window.clearTimeout(id);
  }, [panel, markSeen]);

  const activePowers = (Object.keys(powers) as Array<keyof typeof powers>).filter(
    (k) => powers[k] > 0,
  );
  const equippedSkinPower = SKIN_POWER_UI[skinPowerFor(equippedSkin.id)];
  const powerKeyMap: Record<string, string> = {
    shield: "shield",
    slow: "slow",
    magnet: "magnet",
    x2: "x2",
  };
  const powerColor: Record<string, string> = {
    shield: "text-glow-cyan",
    slow: "text-glow-magenta",
    magnet: "text-glow-yellow",
    x2: "text-glow-yellow",
  };

  const halloweenEventActive =
    Date.now() >= HALLOWEEN_EVENT_START && Date.now() < HALLOWEEN_EVENT_END;
  const currentModeName = useMemo(
    () => (halloweenRun ? tr("halloweenMode") : tr(MODES.find((m) => m.id === mode)!.nameKey)),
    [halloweenRun, mode, tr],
  );

  return (
    <main className="scanlines relative h-screen w-screen overflow-hidden">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: "none" }}
      />
      {joy && (
        <div
          className="pointer-events-none absolute z-30"
          style={{ left: joy.ox - JOY_R, top: joy.oy - JOY_R, width: JOY_R * 2, height: JOY_R * 2 }}
        >
          <div
            className="absolute inset-0 rounded-full border-2"
            style={{
              borderColor: "color-mix(in srgb, var(--neon-cyan) 70%, transparent)",
              background: "radial-gradient(circle, rgba(0,0,0,0.45), rgba(0,0,0,0.15))",
              boxShadow: "0 0 24px color-mix(in srgb, var(--neon-cyan) 45%, transparent)",
            }}
          />
          <div
            className="absolute rounded-full"
            style={{
              width: 46,
              height: 46,
              left: JOY_R - 23 + joy.dx,
              top: JOY_R - 23 + joy.dy,
              background:
                "radial-gradient(circle at 35% 35%, var(--neon-cyan), var(--neon-magenta))",
              boxShadow: "0 0 22px color-mix(in srgb, var(--neon-magenta) 70%, transparent)",
            }}
          />
        </div>
      )}
      <div className="scanlines-overlay" />
      {needNick && <NicknameGate onSave={saveNickname} tr={tr} onSignOut={signOut} />}

      {recordFlash && (
        <div className="pointer-events-none absolute inset-0 z-40 animate-[hud-flash_0.9s_ease-out]" />
      )}
      <NeonNotifications list={notifs} onDismiss={dismissNotif} />
      {secondCharges > 0 && (
        <div className="pointer-events-none absolute bottom-24 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#7dff9b]/60 bg-black/50 px-4 py-1 text-xs font-bold tracking-widest text-[#7dff9b]">
          ✚ ×{secondCharges}
        </div>
      )}

      {/* HUD */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between p-3 sm:p-6">
        <div className="panel-neon pointer-events-auto rounded-xl px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
            {tr("score")}
          </div>
          <div className="font-display text-3xl font-black text-glow-cyan tabular-nums">
            {score}
          </div>
          <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            {tr("best")} : <span className="text-glow-yellow">{best}</span>
          </div>
          {running &&
            (mode === "blitz" || mode === "surge" || mode === "treasure" || duoActive) && (
              <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                {tr("time")} : <span className="text-glow-magenta">{timeLeft}s</span>
              </div>
            )}
          {running && mode === "surge" && (
            <div
              className={`mt-1 text-[10px] font-black uppercase tracking-[0.12em] ${isSurgeWave(stateRef.current.t) ? "text-red-300 animate-pulse" : "text-glow-yellow"}`}
            >
              {isSurgeWave(stateRef.current.t)
                ? `⚠ ${tr("riftActive")}`
                : isSurgeTelegraph(stateRef.current.t)
                  ? `⌁ ${tr("riftWarning")}`
                  : ""}
            </div>
          )}
          {running && mode === "treasure" && (
            <div className="mt-1 text-[10px] font-black uppercase tracking-[0.12em] text-glow-cyan">
              💠 {relicsCarried}/6 · {tr("relicsBanked")}: {relicsDelivered}
            </div>
          )}
          {running && halloweenRun && (
            <>
              <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#ffb347]">
                🎃 {halloweenRunPumpkins}
              </div>
              <div className="mt-1 text-[9px] font-bold uppercase tracking-[0.12em] text-[#d4a4ff]">
                {tr(
                  timeLeft > 60
                    ? "halloweenPhaseDusk"
                    : timeLeft > 30
                      ? "halloweenPhaseHaunt"
                      : "halloweenPhaseMidnight",
                )}
              </div>
            </>
          )}
          {duoActive && (
            <>
              <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                🤝 {tr("duoTeamScore")} :{" "}
                <span className="text-glow-yellow tabular-nums">{duoTeamScore}</span>
              </div>
              <DuoPartnerCard partner={duo.partner} myScore={score} tr={tr} />
            </>
          )}
        </div>

        <div className="flex flex-col items-end gap-2">
          {running && (
            <button
              onClick={() => setMuted((m) => !m)}
              className="panel-neon pointer-events-auto rounded-lg px-3 py-2 text-xs font-bold uppercase tracking-widest text-glow-cyan transition hover:scale-105"
            >
              {muted ? `🔇 ${tr("muted")}` : `🔊 ${tr("sound")}`}
            </button>
          )}
          {running && (
            <button
              onClick={() => {
                const s = stateRef.current;
                s.running = false;
                s.over = true;
                setRunning(false);
                setGameOver(false);
                setRewardEarned(null);
              }}
              className="panel-neon pointer-events-auto rounded-lg px-3 py-2 text-xs font-bold uppercase tracking-widest text-glow-magenta transition hover:scale-105"
            >
              ✕ {tr("quit")}
            </button>
          )}
          {combo > 1 && running && (
            <div className="panel-neon rounded-xl px-4 py-2 animate-scale-in">
              <div className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                {tr("combo")}
              </div>
              <div className="font-display text-2xl font-black text-glow-magenta tabular-nums">
                ×{combo}
              </div>
            </div>
          )}
        </div>
      </header>

      {activePowers.length > 0 && running && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-10 flex justify-center gap-2 px-4">
          {activePowers.map((k) => (
            <div key={k} className="panel-neon float-y rounded-full px-4 py-2">
              <span className={`text-xs font-bold uppercase tracking-[0.2em] ${powerColor[k]}`}>
                {tr(powerKeyMap[k])} · {Math.ceil(powers[k] / 1000)}s
              </span>
            </div>
          ))}
        </div>
      )}

      {running && countdown === 0 && !(duoActive && duo.me?.state === "down") && (
        <button
          onClick={() => {
            if (skinPowerCooldownUi === 0) skinPowerRequestRef.current = true;
          }}
          disabled={skinPowerCooldownUi > 0}
          aria-label={`${tr("activatePower")}: ${tr(equippedSkinPower.key)}`}
          className="pointer-events-auto absolute right-4 top-24 z-30 flex min-w-32 flex-col items-center rounded-2xl border px-4 py-3 text-center transition hover:scale-105 disabled:scale-100 disabled:opacity-60"
          style={{
            borderColor: `${equippedSkin.colors[1]}99`,
            background: `linear-gradient(145deg, ${equippedSkin.colors[1]}30, rgba(0,0,0,0.82))`,
            boxShadow: `0 0 20px ${equippedSkin.colors[1]}44`,
          }}
        >
          <span className="text-2xl leading-none" aria-hidden="true">
            {equippedSkinPower.icon}
          </span>
          <span className="mt-1 text-[9px] font-black uppercase tracking-[0.16em]">
            {skinPowerCooldownUi > 0
              ? `${tr("cooldown")} ${skinPowerCooldownUi}s`
              : tr("activatePower")}
          </span>
          <span className="mt-1 max-w-28 truncate text-[9px] uppercase tracking-wider text-glow-cyan">
            {tr(equippedSkinPower.key)}
          </span>
          {skinPowerActiveUi > 0 && (
            <span className="mt-1 text-[9px] uppercase tracking-wider text-glow-yellow">
              {tr("powerActive")} {skinPowerActiveUi}s
            </span>
          )}
        </button>
      )}

      {/* COOP : allié à terre → réanimation */}
      {duoActive && duo.partnerDown && duo.me?.state === "alive" && duo.partner && (
        <div className="absolute inset-x-0 bottom-24 z-30 flex flex-col items-center gap-2 px-4">
          <div className="panel-neon pulse-glow rounded-full px-5 py-2 text-xs font-black uppercase tracking-[0.25em] text-glow-magenta">
            ⚠ {tr("duoPartnerDown")}
          </div>
          <button
            onClick={() => duo.revivePartner()}
            className="rounded-2xl border border-[color:var(--neon-cyan)] bg-gradient-to-r from-[color:var(--neon-cyan)]/30 to-[color:var(--neon-magenta)]/30 px-8 py-4 font-display text-base font-black uppercase tracking-[0.3em] text-glow-cyan transition hover:scale-105"
          >
            ✚ {tr("duoRevive")}
          </button>
        </div>
      )}

      {/* COOP : je suis à terre → compte à rebours */}
      {duoActive && duo.me?.state === "down" && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/55 backdrop-blur-sm">
          <div className="font-display text-4xl font-black uppercase tracking-[0.2em] text-glow-magenta animate-pulse">
            {tr("duoYouDown")}
          </div>
          <div className="font-display text-6xl font-black text-glow-yellow tabular-nums">
            {Math.ceil(duoDownMs / 1000)}
          </div>
          <div className="text-[11px] uppercase tracking-[0.25em] text-muted-foreground">
            {tr("duoWaitRevive")}
          </div>
        </div>
      )}

      {toast && (
        <div className="pointer-events-none absolute inset-x-0 top-24 z-30 flex justify-center animate-fade-in">
          <div className="panel-neon rounded-full px-5 py-2 text-xs font-bold uppercase tracking-[0.25em] text-glow-yellow">
            {toast}
          </div>
        </div>
      )}

      {/* MAIN MENU */}
      {!running && !panel && (
        <div className="main-menu-shell absolute inset-0 z-20 overflow-y-auto p-3 sm:p-6">
          <div className="main-menu panel-neon mx-auto my-auto w-full max-w-5xl animate-fade-in">
            <header className="main-menu__header">
              <div className="flex min-w-0 items-center gap-3 sm:gap-5">
                <img className="main-menu__logo" src="/icon-512.png" alt="" aria-hidden="true" />
                <div className="min-w-0 text-left">
                  <p className="main-menu__eyebrow">{tr("tagline")}</p>
                  <h1 className="main-menu__title">
                    <span>NEON</span> <strong>RUSH</strong>
                  </h1>
                  <p className="main-menu__description">{tr("intro")}</p>
                </div>
              </div>
              <div className="main-menu__account">
                {user ? (
                  <>
                    <span className="main-menu__account-name">
                      {prog.displayName ?? user.email ?? "Compte"}
                    </span>
                    <button onClick={signOut} className="main-menu__account-action">
                      {tr("signOut")}
                    </button>
                  </>
                ) : (
                  <Link to="/auth" className="main-menu__account-action">
                    {tr("signIn")}
                  </Link>
                )}
              </div>
            </header>

            <div className="main-menu__status">
              <div className="main-menu__stat">
                <Gamepad2 aria-hidden="true" />
                <span>
                  <small>{tr("mode")}</small>
                  <strong>
                    {tr(MODES.find((item) => item.id === mode)?.nameKey ?? "modeClassic")}
                  </strong>
                </span>
              </div>
              <div className="main-menu__stat main-menu__stat--coins">
                <span className="main-menu__coin-mark" aria-hidden="true">
                  ✦
                </span>
                <span>
                  <small>{tr("coins")}</small>
                  <strong>{prog.coins.toLocaleString()}</strong>
                </span>
              </div>
              <div className="main-menu__stat">
                <BarChart3 aria-hidden="true" />
                <span>
                  <small>{tr("best")}</small>
                  <strong>{best.toLocaleString()}</strong>
                </span>
              </div>
            </div>

            {gameOver && (
              <div className="main-menu__result">
                <div>
                  <small>
                    {tr("final")} · {currentModeName}
                  </small>
                  <strong>{score.toLocaleString()}</strong>
                </div>
                <div>
                  <small>{tr("record")}</small>
                  <strong className="text-glow-yellow">{best.toLocaleString()}</strong>
                </div>
                {rewardEarned && (
                  <div className="main-menu__rewards">
                    <span className="text-glow-yellow">+{rewardEarned.coins} ✦</span>
                    <span className="text-glow-cyan">+{rewardEarned.xp} XP</span>
                    {rewardEarned.skin && (
                      <span className="text-glow-magenta">✧ {rewardEarned.skin}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="main-menu__actions">
              <button
                type="button"
                onClick={() =>
                  start(mode, halloweenRun ? { durationMs: 90_000, halloween: true } : undefined)
                }
                className="main-menu__play touch-manipulation"
              >
                {gameOver ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />}
                <span>
                  <small>{gameOver ? tr("replay") : tr("play")}</small>
                  <strong>{currentModeName}</strong>
                </span>
                <span className="main-menu__play-arrow" aria-hidden="true">
                  ↗
                </span>
              </button>
              {gameOver && (
                <button onClick={share} className="main-menu__share">
                  <Share2 aria-hidden="true" />
                  {tr("share")}
                </button>
              )}
            </div>

            <section className="mt-3 rounded-2xl border border-[color:var(--neon-yellow)]/50 bg-gradient-to-r from-[color:var(--neon-yellow)]/10 via-black/30 to-[color:var(--neon-magenta)]/10 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Gift className="h-5 w-5 text-glow-yellow" aria-hidden="true" />
                  <div>
                    <div className="font-display text-xs font-black uppercase tracking-[0.2em] text-glow-yellow">
                      {tr("dailyReward")}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {tr("dayStreak")} {nextLoginStreak}
                    </div>
                  </div>
                </div>
                <div className="text-right text-[10px] font-bold text-glow-cyan">
                  +{dailyReward.coins} 🪙 · +{dailyReward.xp} XP
                </div>
              </div>
              <div className="my-2 grid grid-cols-7 gap-1">
                {DAILY_LOGIN_REWARDS.map((reward, index) => (
                  <div
                    key={index}
                    className={`rounded-md border py-1 text-center text-[9px] ${index === dailyRewardIndex ? "border-[color:var(--neon-yellow)] bg-[color:var(--neon-yellow)]/15 text-glow-yellow" : "border-border/40 bg-black/20 text-muted-foreground"}`}
                    title={`+${reward.coins} coins · +${reward.xp} XP`}
                  >
                    {index + 1}
                  </div>
                ))}
              </div>
              <button
                onClick={claimDailyReward}
                disabled={dailyRewardClaimed}
                className="w-full rounded-lg bg-[color:var(--neon-yellow)]/15 py-2 text-[10px] font-black uppercase tracking-[0.25em] text-glow-yellow disabled:opacity-50"
              >
                {dailyRewardClaimed ? tr("dailyClaimed") : tr("claimDailyReward")}
                {!dailyRewardClaimed && badge("dailyReward") && <span className="ml-2">●</span>}
              </button>
            </section>

            <div className="main-menu__section-heading">
              <span>{lang === "fr" ? "EXPLORER" : lang === "es" ? "EXPLORAR" : "EXPLORE"}</span>
              <i />
            </div>
            <nav className="main-menu__nav" aria-label={tr("menu")}>
              <button
                onClick={() => setPanel("modes")}
                className="main-menu__nav-button main-menu__nav-button--cyan"
              >
                <span className="main-menu__nav-icon">
                  <Gamepad2 aria-hidden="true" />
                </span>
                <span>{tr("mode")}</span>
              </button>
              <button
                onClick={() => setPanel("halloween")}
                className="main-menu__nav-button main-menu__nav-button--magenta"
              >
                <span className="main-menu__nav-icon" aria-hidden="true">
                  🎃
                </span>
                <span>{tr("halloween")}</span>
              </button>
              <button
                onClick={() => setPanel("shop")}
                className="main-menu__nav-button main-menu__nav-button--yellow"
              >
                <span className="main-menu__nav-icon">
                  <ShoppingBag aria-hidden="true" />
                </span>
                <span>{tr("shop")}</span>
                {badge("shop") && <NotifBadge count={badge("shop")!.count} />}
              </button>
              <button
                onClick={() => setPanel("skins")}
                className="main-menu__nav-button main-menu__nav-button--magenta"
              >
                <span className="main-menu__nav-icon">
                  <Sparkles aria-hidden="true" />
                </span>
                <span>{tr("skins")}</span>
                {badge("skins") && <NotifBadge />}
              </button>
              <button
                onClick={() => setPanel("pass")}
                className="main-menu__nav-button main-menu__nav-button--yellow"
              >
                <span className="main-menu__nav-icon">
                  <Crown aria-hidden="true" />
                </span>
                <span>{tr("pass")}</span>
                {badge("pass") && <NotifBadge count={badge("pass")!.count} />}
              </button>
              <button
                onClick={() => setPanel("missions")}
                className="main-menu__nav-button main-menu__nav-button--cyan"
              >
                <span className="main-menu__nav-icon">
                  <Target aria-hidden="true" />
                </span>
                <span>{tr("missions")}</span>
                {badge("missions") && <NotifBadge count={badge("missions")!.count} />}
              </button>
              <button
                onClick={() => setPanel("leaderboard")}
                className="main-menu__nav-button main-menu__nav-button--yellow"
              >
                <span className="main-menu__nav-icon">
                  <Globe2 aria-hidden="true" />
                </span>
                <span>{tr("leaderboard")}</span>
                {badge("leaderboard") && <NotifBadge />}
              </button>
              <button
                onClick={() => setPanel("profile")}
                className="main-menu__nav-button main-menu__nav-button--magenta"
              >
                <span className="main-menu__nav-icon">
                  <UserRound aria-hidden="true" />
                </span>
                <span>{tr("profile")}</span>
              </button>
              <button
                onClick={() => setPanel("settings")}
                className="main-menu__nav-button main-menu__nav-button--cyan main-menu__nav-button--wide"
              >
                <span className="main-menu__nav-icon">
                  <Settings2 aria-hidden="true" />
                </span>
                <span>{tr("settings")}</span>
              </button>
            </nav>

            <footer className="main-menu__footer">
              <span>
                <HelpCircle aria-hidden="true" /> {tr("controls1")}
              </span>
              <span>
                <Gamepad2 aria-hidden="true" /> {tr("controls2")}
              </span>
              <span>
                <Handshake aria-hidden="true" /> NEON RUSH
              </span>
            </footer>
          </div>
        </div>
      )}

      {/* CHEST OPENING CINEMATIC */}
      {chestFx && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="text-center">
            <div
              className={
                chestFx.stage === "shake" ? "chest-shake text-7xl" : "chest-reveal text-7xl"
              }
              style={{ filter: `drop-shadow(0 0 30px ${RARITY_COLOR[chestFx.rarity]})` }}
            >
              {chestFx.stage === "shake" ? "🎁" : "✨"}
            </div>
            {chestFx.stage === "reveal" && (
              <div className="mt-5 animate-fade-in">
                <div
                  className="mx-auto h-20 w-20 rounded-full"
                  style={{
                    background: `radial-gradient(circle at 30% 30%, ${chestFx.colors[0]}, ${chestFx.colors[1]} 50%, ${chestFx.colors[2]})`,
                    boxShadow: `0 0 60px ${RARITY_COLOR[chestFx.rarity]}`,
                  }}
                />
                <div
                  className="mt-4 font-display text-xs font-black uppercase tracking-[0.4em]"
                  style={{
                    color: RARITY_COLOR[chestFx.rarity],
                    textShadow: `0 0 14px ${RARITY_COLOR[chestFx.rarity]}`,
                  }}
                >
                  {chestFx.rarity}
                </div>
                <div className="mt-1 font-display text-2xl font-black text-glow-cyan">
                  {chestFx.name}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-PANELS */}
      {!running && panel && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-4 overflow-y-auto">
          <div className="panel-neon w-full max-w-lg rounded-2xl p-6 animate-fade-in my-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-2xl font-black text-glow-cyan uppercase tracking-widest">
                {tr(panel === "modes" ? "mode" : panel)}
              </h2>
              <button
                onClick={() => setPanel(null)}
                className="panel-neon rounded-lg px-3 py-1 text-xs uppercase tracking-widest text-glow-magenta"
              >
                {tr("back")}
              </button>
            </div>

            {panel === "halloween" && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-[#ff8c1a]/50 bg-gradient-to-br from-[#ff8c1a]/15 via-[#57205f]/20 to-black/40 p-4 text-center">
                  <div className="text-5xl animate-pulse" aria-hidden="true">
                    🎃 👻
                  </div>
                  <p className="mt-3 text-sm text-foreground">{tr("halloweenIntro")}</p>
                  <p className="mt-2 text-[10px] uppercase tracking-[0.2em] text-[#ffb347]">
                    {tr("halloweenDate")}
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">{tr("halloweenCollect")}</p>
                  <div className="mt-3 font-display text-lg font-black text-[#ffb347]">
                    🎃 {tr("halloweenPumpkins")}: {prog.halloweenPumpkins}
                  </div>
                  <button
                    onClick={() => {
                      if (halloweenEventActive)
                        void start("blitz", { durationMs: 90_000, halloween: true });
                    }}
                    disabled={!halloweenEventActive}
                    className="mt-3 w-full rounded-xl border border-[#ff8c1a]/70 bg-[#ff8c1a]/20 px-4 py-3 font-display text-xs font-black uppercase tracking-[0.2em] text-[#ffc04d] transition hover:scale-[1.02] disabled:opacity-50"
                  >
                    {halloweenEventActive ? tr("halloweenPlay") : tr("halloweenEnded")}
                  </button>
                </section>
                <div className="space-y-2">
                  {HALLOWEEN_REWARDS.map((reward) => {
                    const claimed = prog.halloweenClaims.includes(reward.id);
                    const ready = prog.halloweenPumpkins >= reward.pumpkins;
                    const rewardLabel =
                      reward.id === "pumpkin-coins"
                        ? "halloweenRewardCoins"
                        : reward.id === "jackolantern-skin"
                          ? "halloweenRewardJack"
                          : "halloweenRewardWraith";
                    return (
                      <div
                        key={reward.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[#ff8c1a]/25 bg-black/25 p-3"
                      >
                        <div>
                          <div className="text-xs font-bold text-foreground">{tr(rewardLabel)}</div>
                          <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                            🎃 {reward.pumpkins}
                          </div>
                        </div>
                        <button
                          onClick={() => claimHalloweenReward(reward.id)}
                          disabled={!ready || claimed}
                          className="rounded-lg bg-[#ff8c1a]/15 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-[#ffc04d] disabled:opacity-45"
                        >
                          {claimed
                            ? tr("halloweenClaimed")
                            : ready
                              ? tr("halloweenClaim")
                              : `${tr("halloweenNeed")} ${reward.pumpkins - prog.halloweenPumpkins}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {panel === "modes" && (
              <div className="space-y-2">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      setMode(m.id);
                      setHalloweenRun(false);
                      showToast(tr(m.nameKey));
                    }}
                    className={`w-full rounded-xl border p-3 text-left transition ${mode === m.id ? "border-[color:var(--neon-cyan)] bg-[color:var(--neon-cyan)]/10" : "border-border/50 bg-black/20 hover:border-[color:var(--neon-magenta)]"}`}
                  >
                    <div className="font-display text-lg font-black text-glow-cyan uppercase tracking-widest">
                      {tr(m.nameKey)}
                    </div>
                    <div className="text-xs text-muted-foreground">{tr(m.descKey)}</div>
                    <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-glow-yellow">
                      {tr("best")}: {prog.bestByMode[m.id]}
                    </div>
                  </button>
                ))}
                <button
                  onClick={() => setPanel("duo")}
                  className="w-full rounded-xl border border-[color:var(--neon-magenta)]/60 bg-[color:var(--neon-magenta)]/10 p-3 text-left transition hover:border-[color:var(--neon-magenta)]"
                >
                  <div className="font-display text-lg font-black text-glow-magenta uppercase tracking-widest">
                    🤝 {tr("duo")}
                  </div>
                  <div className="text-xs text-muted-foreground">{tr("duoDesc")}</div>
                  <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-glow-yellow">
                    {tr("best")} · {tr("duoTeamScore")}: {prog.duoBest ?? 0}
                  </div>
                </button>
              </div>
            )}

            {panel === "skins" && (
              <div>
                <div className="mb-3 flex items-center justify-between text-xs uppercase tracking-[0.2em]">
                  <span className="text-glow-cyan">
                    {tr("ownedCount")} · {prog.owned.length}/{SKINS.length}
                  </span>
                  <button
                    onClick={() => setPanel("shop")}
                    className="panel-neon rounded-lg px-3 py-1 text-glow-yellow hover:scale-105 transition"
                  >
                    🎁 {tr("shop")}
                  </button>
                </div>
                <p className="mb-3 text-[11px] text-muted-foreground">{tr("collectionDesc")}</p>
                <div className="grid grid-cols-2 gap-2 max-h-[60vh] overflow-y-auto">
                  {SKINS.map((sk) => {
                    const owned = prog.owned.includes(sk.id);
                    const eq = prog.equipped === sk.id;
                    const rc = RARITY_COLOR[sk.rarity];
                    const isDronePrime = sk.id === "drone";
                    return (
                      <div
                        key={sk.id}
                        className={`rounded-xl border p-3 relative ${owned ? "" : "opacity-45"}`}
                        style={{
                          borderColor: `${rc}55`,
                          background: `linear-gradient(180deg, ${rc}10, rgba(0,0,0,0.35))`,
                        }}
                      >
                        {isDronePrime && (
                          <div className="skin-collab-badge" aria-label={tr("skinCollabBadge")}>
                            <span aria-hidden="true">🔗</span>
                            {tr("skinCollabBadge")}
                          </div>
                        )}
                        <div
                          className={`skin-preview ${sk.id === "jackolantern" ? "skin-preview--pumpkin" : `skin-preview--${sk.rarity}`} mx-auto h-12 w-12`}
                          style={{
                            background: owned
                              ? `linear-gradient(145deg, ${sk.colors[0]}, ${sk.colors[1]} 52%, ${sk.colors[2]})`
                              : "rgba(255,255,255,0.06)",
                            filter: owned ? `drop-shadow(0 0 8px ${rc})` : "none",
                          }}
                        >
                          <span />
                          <i />
                        </div>
                        <div className="mt-2 text-center text-xs font-bold uppercase tracking-widest">
                          {owned ? sk.name : "???"}
                        </div>
                        <div
                          className="text-center text-[10px] uppercase tracking-[0.25em] font-bold"
                          style={{ color: rc, textShadow: `0 0 8px ${rc}` }}
                        >
                          {sk.rarity}
                        </div>
                        <div className="mt-2 flex items-center justify-center gap-2 text-[9px] font-bold uppercase tracking-wider text-glow-cyan">
                          <span
                            className={`skin-preview skin-preview--${sk.rarity} grid h-5 w-5 place-items-center`}
                            style={{
                              background: `linear-gradient(145deg, ${sk.colors[0]}, ${sk.colors[1]} 52%, ${sk.colors[2]})`,
                            }}
                            aria-hidden="true"
                          >
                            <span />
                            <i />
                          </span>
                          <span>
                            {SKIN_POWER_UI[skinPowerFor(sk.id)].icon}{" "}
                            {tr(SKIN_POWER_UI[skinPowerFor(sk.id)].key)}
                          </span>
                        </div>
                        <div
                          className="mt-1 text-center text-[9px] font-bold uppercase tracking-wider"
                          style={{ color: rc }}
                        >
                          ⚡ {Math.round(SKIN_POWER_BALANCE[sk.rarity].strength * 100)}% ·{" "}
                          {SKIN_POWER_BALANCE[sk.rarity].durationMs / 1000}s
                        </div>
                        {isDronePrime && (
                          <div className="mt-1 text-center text-[8px] font-medium uppercase tracking-wider text-glow-cyan/80">
                            {tr("skinCollabPartner")}
                          </div>
                        )}
                        <button
                          onClick={() => equipSkin(sk.id)}
                          disabled={!owned || eq}
                          className={`mt-2 w-full rounded-lg px-2 py-1 text-[10px] font-bold uppercase tracking-widest transition ${eq ? "bg-[color:var(--neon-cyan)]/20 text-glow-cyan" : owned ? "bg-black/40 text-glow-magenta hover:scale-105" : "bg-black/40 text-muted-foreground"}`}
                        >
                          {eq ? tr("equipped") : owned ? tr("equip") : tr("notOwnedYet")}
                        </button>
                        {isDronePrime && (
                          <button
                            type="button"
                            onClick={() => window.open("https://jeudrone.vercel.app", "_blank", "noopener,noreferrer")}
                            className="collab-discover-btn"
                            aria-label={tr("skinCollabDiscover")}
                          >
                            <span aria-hidden="true">🔗</span>
                            {tr("skinCollabDiscover")}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {panel === "shop" && (
              <div>
                <div className="mb-3 flex items-center justify-between text-xs uppercase tracking-[0.2em]">
                  <span className="text-glow-yellow">🪙 {prog.coins}</span>
                  <span className="text-glow-cyan">
                    {tr("chestsLeft")} · {chestLeft}/{DAILY_CHEST_LIMIT}
                  </span>
                </div>
                <p className="mb-4 text-[11px] text-muted-foreground">{tr("shopDesc")}</p>
                <div className="rounded-2xl border border-[color:var(--neon-yellow)]/50 bg-gradient-to-b from-[color:var(--neon-yellow)]/10 to-black/40 p-5 text-center">
                  <div className="mx-auto text-5xl">🎁</div>
                  <div className="mt-2 font-display text-lg font-black uppercase tracking-[0.25em] text-glow-yellow">
                    {tr("openChest")}
                  </div>
                  <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                    {tr("resetIn")} {chestResetLabel}
                  </div>
                  <div className="mt-3 flex flex-wrap justify-center gap-1 text-[9px] uppercase tracking-[0.2em]">
                    {(["common", "rare", "epic", "legendary", "mythic"] as Rarity[]).map((r) => (
                      <span
                        key={r}
                        className="rounded-full px-2 py-1"
                        style={{ color: RARITY_COLOR[r], border: `1px solid ${RARITY_COLOR[r]}55` }}
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                  <button
                    onClick={openChest}
                    disabled={chestLeft <= 0 || prog.coins < CHEST_COST}
                    className={`mt-4 w-full rounded-xl px-4 py-3 font-display text-sm font-black uppercase tracking-[0.3em] transition ${chestLeft <= 0 || prog.coins < CHEST_COST ? "bg-black/40 text-muted-foreground" : "bg-[color:var(--neon-magenta)]/20 text-glow-magenta hover:scale-[1.02]"}`}
                  >
                    {chestLeft <= 0 ? tr("dailyLimit") : `${tr("buy")} · ${CHEST_COST} 🪙`}
                  </button>
                </div>
                <div className="mt-5 max-h-[42vh] space-y-4 overflow-y-auto pr-1">
                  {(Object.keys(VISUAL_SHOP_ITEMS) as VisualCategory[]).map((category) => {
                    const labelKey =
                      category === "background"
                        ? "visualBackgrounds"
                        : category === "orb"
                          ? "visualOrbs"
                          : "visualSpikes";
                    const equipped =
                      category === "background"
                        ? prog.backgroundStyle
                        : category === "orb"
                          ? prog.orbStyle
                          : prog.spikeStyle;
                    return (
                      <section key={category}>
                        <h3 className="mb-2 font-display text-xs font-black uppercase tracking-[0.2em] text-glow-cyan">
                          {tr(labelKey)}
                        </h3>
                        <div className="grid grid-cols-2 gap-2">
                          {VISUAL_SHOP_ITEMS[category].map((item) => {
                            const owned = prog.ownedVisuals.includes(`${category}:${item.id}`);
                            const active = equipped === item.id;
                            return (
                              <div
                                key={item.id}
                                className="rounded-xl border border-white/10 bg-black/30 p-3"
                              >
                                <div
                                  className="mb-2 h-9 rounded-lg border border-white/20"
                                  style={{
                                    background: `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})`,
                                    boxShadow: `0 0 14px ${item.colors[0]}55`,
                                  }}
                                  aria-hidden="true"
                                />
                                <div className="text-[10px] font-bold uppercase tracking-wider">
                                  {tr(item.nameKey)}
                                </div>
                                <button
                                  onClick={() => buyVisual(category, item.id)}
                                  disabled={active || (!owned && prog.coins < item.price)}
                                  className="mt-2 w-full rounded-lg bg-black/50 px-2 py-2 text-[9px] font-black uppercase tracking-wider text-glow-yellow disabled:opacity-50"
                                >
                                  {active
                                    ? tr("visualEquipped")
                                    : owned
                                      ? tr("visualOwned")
                                      : `${tr("buy")} · ${item.price} 🪙`}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            )}

            {panel === "pass" && (
              <div>
                <section className="mb-4 rounded-2xl border border-[color:var(--neon-magenta)]/40 bg-gradient-to-br from-[color:var(--neon-magenta)]/15 via-[color:var(--neon-cyan)]/10 to-black/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-display text-sm font-black uppercase tracking-[0.16em] text-glow-magenta">
                        {tr("passSeason")}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {tr("passSeasonDesc")}
                      </p>
                    </div>
                    <div className="shrink-0 rounded-xl border border-[color:var(--neon-yellow)]/40 bg-black/30 px-3 py-2 text-center">
                      <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                        {tr("tier")}
                      </div>
                      <div className="font-display text-xl font-black text-glow-yellow">
                        {passTier}
                        <span className="text-xs text-muted-foreground">/{PASS_TIERS}</span>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-[10px] uppercase tracking-[0.15em]">
                    <span className="text-glow-cyan">{tr("passRewardsSummary")}</span>
                    <span className="text-glow-yellow">{prog.xp} XP</span>
                  </div>
                </section>
                <div className="mb-3">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.2em]">
                    <span className="text-glow-cyan">
                      {passTier >= PASS_TIERS
                        ? tr("passComplete")
                        : `${PASS_XP_PER_TIER - (prog.xp % PASS_XP_PER_TIER)} XP · ${tr("passProgress")}`}
                    </span>
                    <span className="text-muted-foreground">{tr("passGemBonus")} / 10</span>
                  </div>
                  <div className="mt-1 h-2 w-full rounded-full bg-black/40 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[color:var(--neon-cyan)] to-[color:var(--neon-magenta)]"
                      style={{ width: `${passProgressPct}%` }}
                    />
                  </div>
                </div>
                <div
                  ref={passListRef}
                  className="grid grid-cols-2 gap-2 max-h-[50vh] overflow-y-auto"
                >
                  {PASS_REWARDS.map((r, i) => {
                    const unlocked = i < passTier;
                    const claimed = prog.claimed.includes(i);
                    const rewardSkin =
                      r.type === "skin" ? SKINS.find((skin) => skin.id === r.value) : null;
                    const isSkinTier = r.type === "skin";
                    const isCurrent = i === Math.min(passTier, PASS_TIERS - 1);
                    const label =
                      r.type === "coins"
                        ? `${r.value} 🪙`
                        : r.type === "xp"
                          ? `+${r.value} XP`
                          : r.type === "chest"
                            ? `🎁 ×${r.value}`
                            : `✨ ${rewardSkin?.name ?? r.value}`;
                    return (
                      <div
                        key={i}
                        data-tier={i}
                        className={`rounded-xl border p-3 text-center ${isSkinTier ? "border-[color:var(--neon-magenta)] bg-[color:var(--neon-magenta)]/10" : unlocked ? "border-[color:var(--neon-cyan)]/60 bg-[color:var(--neon-cyan)]/10" : "border-border/40 bg-black/20 opacity-60"} ${isCurrent ? "ring-2 ring-[color:var(--neon-yellow)]" : ""}`}
                      >
                        <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                          {tr("tier")} {i + 1}
                          {isSkinTier
                            ? ` · ${i === PASS_TIERS - 1 ? tr("exclusive") : tr("passSkinReward")}`
                            : ""}
                        </div>
                        <div className="mt-1 font-display text-sm font-bold text-glow-yellow">
                          {label}
                        </div>
                        {(i + 1) % 10 === 0 && (
                          <div className="mt-1 text-[9px] font-bold uppercase tracking-wider text-glow-cyan">
                            {tr("passGemBonus")}
                          </div>
                        )}
                        <button
                          onClick={() => claimTier(i)}
                          disabled={!unlocked || claimed}
                          className={`mt-2 w-full rounded-lg px-2 py-1 text-[10px] font-bold uppercase tracking-widest ${claimed ? "bg-black/30 text-muted-foreground" : unlocked ? "bg-[color:var(--neon-magenta)]/20 text-glow-magenta hover:scale-105 transition" : "bg-black/30 text-muted-foreground"}`}
                        >
                          {claimed ? tr("claimed") : unlocked ? tr("claim") : tr("locked")}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {panel === "missions" && (
              <div className="space-y-4 max-h-[65vh] overflow-y-auto">
                {(["daily", "weekly"] as const).map((bucket) => (
                  <div key={bucket}>
                    <div className="mb-2 text-xs uppercase tracking-[0.3em] text-glow-cyan">
                      {tr(bucket)}
                    </div>
                    <div className="space-y-2">
                      {prog.missions[bucket].list.map((m) => {
                        const tpl = findTemplate(m.id);
                        if (!tpl) return null;
                        const pct = Math.min(100, (m.progress / tpl.target) * 100);
                        const ready = m.progress >= tpl.target && !m.claimed;
                        return (
                          <div
                            key={m.id}
                            className="rounded-xl border border-border/50 bg-black/30 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-xs font-bold uppercase tracking-widest text-glow-cyan">
                                {tr(tpl.titleKey)}
                              </div>
                              <div className="text-[10px] uppercase tracking-[0.2em] text-glow-yellow whitespace-nowrap">
                                +{tpl.coins}🪙 · +{tpl.xp}XP
                              </div>
                            </div>
                            <div className="mt-2 h-2 w-full rounded-full bg-black/40 overflow-hidden">
                              <div
                                className="h-full bg-gradient-to-r from-[color:var(--neon-cyan)] to-[color:var(--neon-magenta)]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="mt-1 flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                              <span>
                                {Math.floor(m.progress)}/{tpl.target}
                              </span>
                              <button
                                onClick={() => claimMission(m.id)}
                                disabled={!ready}
                                className={`rounded-lg px-2 py-1 font-bold ${m.claimed ? "bg-black/30 text-muted-foreground" : ready ? "bg-[color:var(--neon-magenta)]/20 text-glow-magenta hover:scale-105 transition" : "bg-black/30 text-muted-foreground"}`}
                              >
                                {m.claimed ? tr("claimed") : ready ? tr("claim") : tr("locked")}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {panel === "profile" && (
              <div className="space-y-4 max-h-[68vh] overflow-y-auto">
                <section className="rounded-2xl border border-[color:var(--neon-cyan)]/40 bg-[color:var(--neon-cyan)]/10 p-4">
                  <div className="flex items-center gap-3">
                    <UserRound className="h-8 w-8 text-glow-cyan" aria-hidden="true" />
                    <div className="min-w-0">
                      <h3 className="truncate font-display text-lg font-black text-glow-cyan">
                        {prog.displayName || tr("guestPlayer")}
                      </h3>
                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                        {user ? tr("accountProfile") : tr("guestProfile")}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <label className="col-span-2 text-[10px] uppercase tracking-widest text-muted-foreground">
                      {tr("changeNickname")}
                      <input
                        value={profileNameDraft}
                        onChange={(event) => {
                          setProfileNameDraft(event.target.value);
                          if (!/smile/i.test(event.target.value)) setProfileNamePassword("");
                        }}
                        minLength={3}
                        maxLength={20}
                        autoComplete="nickname"
                        className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-foreground outline-none focus:border-[color:var(--neon-cyan)]"
                      />
                    </label>
                    {/smile/i.test(profileNameDraft) && (
                      <label className="col-span-2 text-[10px] uppercase tracking-widest text-muted-foreground">
                        {tr("smilePasswordPrompt")}
                        <input
                          type="password"
                          value={profileNamePassword}
                          onChange={(event) => setProfileNamePassword(event.target.value)}
                          autoComplete="off"
                          className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-foreground outline-none focus:border-[color:var(--neon-cyan)]"
                        />
                      </label>
                    )}
                    <button
                      onClick={() => void saveProfileNickname()}
                      disabled={
                        profileSaving || profileNameDraft.trim() === (prog.displayName ?? "")
                      }
                      className="col-span-2 rounded-lg bg-[color:var(--neon-magenta)]/20 px-3 py-2 text-xs font-black uppercase tracking-widest text-glow-magenta disabled:opacity-40"
                    >
                      {profileSaving ? "…" : tr("saveNickname")}
                    </button>
                    {profileError && (
                      <p role="alert" className="col-span-2 text-xs text-red-300">
                        {profileError}
                      </p>
                    )}
                  </div>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    {tr("statsTrackingNote")}
                  </p>
                </section>

                <section>
                  <h3 className="mb-2 font-display text-xs font-black uppercase tracking-[0.2em] text-glow-yellow">
                    {tr("careerStats")}
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      [tr("statRuns"), lifetimeRuns.toLocaleString()],
                      [tr("statScoreTotal"), (prog.stats.scoreTotal ?? 0).toLocaleString()],
                      [
                        tr("statAverageScore"),
                        prog.stats.trackedRuns
                          ? Math.round(
                              (prog.stats.scoreTotal ?? 0) / prog.stats.trackedRuns,
                            ).toLocaleString()
                          : "0",
                      ],
                      [tr("statPlayTime"), formatPlayTime(prog.stats.playTimeMs ?? 0)],
                      [tr("statLongestRun"), formatPlayTime(prog.stats.bestSurvivalMs ?? 0)],
                      [tr("statOrbs"), (prog.stats.orbs ?? 0).toLocaleString()],
                      [tr("statPowerups"), (prog.stats.powers ?? 0).toLocaleString()],
                      [tr("statBestCombo"), (prog.stats.bestCombo ?? 0).toLocaleString()],
                      [tr("statDuoRuns"), (prog.stats.duoRuns ?? 0).toLocaleString()],
                      [tr("statRevives"), (prog.stats.revives ?? 0).toLocaleString()],
                      [tr("statCollection"), `${prog.owned.length}/${SKINS.length}`],
                      [tr("statLevel"), `${prog.level} · ${prog.xp.toLocaleString()} XP`],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        className="rounded-xl border border-white/10 bg-black/25 p-3"
                      >
                        <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                          {label}
                        </div>
                        <div className="mt-1 font-display text-sm font-black text-glow-cyan">
                          {value}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 font-display text-xs font-black uppercase tracking-[0.2em] text-glow-magenta">
                    {tr("modeRecords")}
                  </h3>
                  <div className="space-y-1">
                    {MODES.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between rounded-lg border border-white/10 bg-black/25 px-3 py-2"
                      >
                        <span className="text-xs font-bold">{tr(item.nameKey)}</span>
                        <span className="text-right">
                          <span className="block font-display text-sm font-black text-glow-yellow">
                            {(prog.bestByMode[item.id] ?? 0).toLocaleString()}
                          </span>
                          <span className="block text-[9px] text-muted-foreground">
                            {(prog.stats[`${item.id}Runs`] ?? 0).toLocaleString()} {tr("statRuns")}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {panel === "leaderboard" && (
              <div>
                <div className="mb-3 grid grid-cols-3 gap-1 text-[10px] uppercase tracking-[0.2em]">
                  {[
                    ...MODES.map((m) => ({ id: m.id, label: tr(m.nameKey) })),
                    { id: "halloween" as const, label: tr("halloweenMode") },
                  ].map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setLbMode(m.id)}
                      className={`rounded-lg py-2 font-bold ${lbMode === m.id ? "bg-[color:var(--neon-cyan)]/20 text-glow-cyan" : "bg-black/30 text-muted-foreground"}`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {myRank && (
                  <div className="mb-3 rounded-xl border border-[color:var(--neon-magenta)]/60 bg-[color:var(--neon-magenta)]/10 p-3 text-center">
                    <div className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                      {tr("myRank")}
                    </div>
                    <div className="font-display text-2xl font-black text-glow-magenta">
                      #{myRank.rank ?? "—"}{" "}
                      <span className="text-sm text-muted-foreground">/ {myRank.total}</span>
                    </div>
                    <div className="text-[10px] uppercase tracking-[0.2em] text-glow-yellow">
                      {myRank.score} pts
                    </div>
                  </div>
                )}
                <div className="text-[10px] uppercase tracking-[0.2em] text-glow-cyan text-center mb-2">
                  🌍 {tr("top100")} ·{" "}
                  <span className="text-glow-yellow">● {tr("liveUpdates")}</span>
                </div>
                <div className="space-y-1 max-h-[45vh] overflow-y-auto">
                  {lbError && (
                    <div role="alert" className="py-2 text-center text-xs text-destructive">
                      {tr("leaderboardLoadError")}
                    </div>
                  )}
                  {lbLoading && lbRows.length === 0 && (
                    <div className="text-center text-xs text-muted-foreground py-4">…</div>
                  )}
                  {lbRows.map((row, idx) => {
                    const isMe = user
                      ? user.id === row.user_id
                      : row.guest && row.display_name === prog.displayName;
                    return (
                      <div
                        key={`${lbMode}-${idx}-${row.guest ? "g" : "a"}-${row.user_id ?? row.display_name}`}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${isMe ? "border-[color:var(--neon-cyan)] bg-[color:var(--neon-cyan)]/10" : "border-border/40 bg-black/20"}`}
                      >
                        <span
                          className={`font-display font-black text-sm w-8 shrink-0 ${idx === 0 ? "text-glow-yellow" : idx < 3 ? "text-glow-magenta" : "text-muted-foreground"}`}
                        >
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => row.display_name && setPublicProfileName(row.display_name)}
                          disabled={!row.display_name}
                          aria-label={`${tr("openPlayerProfile")}: ${row.display_name || "Anon"}`}
                          title={tr("openPlayerProfile")}
                          className="min-w-0 flex-1 truncate text-left text-xs font-bold uppercase tracking-widest hover:text-glow-cyan focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--neon-cyan)] disabled:opacity-60"
                        >
                          {row.display_name || "Anon"}
                        </button>
                        <span className="font-display font-black text-glow-cyan tabular-nums">
                          {row.score}
                        </span>
                        <button
                          type="button"
                          onClick={() => row.display_name && setPublicProfileName(row.display_name)}
                          disabled={!row.display_name}
                          aria-label={`${tr("openPlayerProfile")}: ${row.display_name || "Anon"}`}
                          title={tr("openPlayerProfile")}
                          className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-[color:var(--neon-cyan)]/40 px-2 text-glow-cyan transition hover:bg-[color:var(--neon-cyan)]/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--neon-cyan)] disabled:opacity-40"
                        >
                          <UserRound size={14} aria-hidden="true" />
                          <span className="whitespace-nowrap text-[9px] font-bold uppercase">
                            {tr("profile")}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                  {!lbLoading && lbRows.length === 0 && (
                    <div className="text-center text-xs text-muted-foreground py-4">—</div>
                  )}
                </div>
                {publicProfileName && (
                  <section
                    ref={publicProfileRef}
                    role="region"
                    aria-label={tr("playerProfile")}
                    className="mt-3 max-h-[60vh] overflow-y-auto rounded-xl border border-[color:var(--neon-magenta)]/40 bg-black/40 p-3"
                  >
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="font-display text-sm font-black text-glow-magenta">
                        {publicProfileName}
                      </h3>
                      <button
                        onClick={() => setPublicProfileName(null)}
                        className="rounded-md px-2 py-1 text-xs text-muted-foreground"
                      >
                        {tr("closeProfile")}
                      </button>
                    </div>
                    {publicProfileLoading ? (
                      <p className="text-xs text-muted-foreground">…</p>
                    ) : publicProfile ? (
                      <>
                        {publicProfile.equipped_skin && (
                          <p className="mb-2 text-[10px] uppercase tracking-wider text-muted-foreground">
                            {tr("equipped")}:{" "}
                            {SKINS.find((skin) => skin.id === publicProfile.equipped_skin)?.name ??
                              publicProfile.equipped_skin}
                          </p>
                        )}
                        {!publicProfile.guest ? (
                          <div className="grid grid-cols-2 gap-2">
                            {[
                              [tr("statRuns"), (publicProfile.stats.runs ?? 0).toLocaleString()],
                              [
                                tr("statScoreTotal"),
                                (publicProfile.stats.scoreTotal ?? 0).toLocaleString(),
                              ],
                              [
                                tr("statAverageScore"),
                                publicProfile.stats.trackedRuns
                                  ? Math.round(
                                      (publicProfile.stats.scoreTotal ?? 0) /
                                        publicProfile.stats.trackedRuns,
                                    ).toLocaleString()
                                  : "0",
                              ],
                              [
                                tr("statPlayTime"),
                                formatPlayTime(publicProfile.stats.playTimeMs ?? 0),
                              ],
                              [
                                tr("statLongestRun"),
                                formatPlayTime(publicProfile.stats.bestSurvivalMs ?? 0),
                              ],
                              [tr("statOrbs"), (publicProfile.stats.orbs ?? 0).toLocaleString()],
                              [
                                tr("statPowerups"),
                                (publicProfile.stats.powers ?? 0).toLocaleString(),
                              ],
                              [
                                tr("statBestCombo"),
                                (publicProfile.stats.bestCombo ?? 0).toLocaleString(),
                              ],
                              [
                                tr("statDuoRuns"),
                                (publicProfile.stats.duoRuns ?? 0).toLocaleString(),
                              ],
                              [
                                tr("statRevives"),
                                (publicProfile.stats.revives ?? 0).toLocaleString(),
                              ],
                              [
                                tr("statLevel"),
                                `${publicProfile.level ?? 1} · ${publicProfile.xp?.toLocaleString() ?? "—"} XP`,
                              ],
                              [
                                tr("statCollection"),
                                `${publicProfile.skin_count ?? 0}/${SKINS.length}`,
                              ],
                            ].map(([label, value]) => (
                              <div key={label} className="rounded-lg bg-white/5 p-2">
                                <div className="text-[9px] uppercase tracking-wider text-muted-foreground">
                                  {label}
                                </div>
                                <strong>{value}</strong>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mb-2 text-[10px] text-muted-foreground">
                            {tr("guestPublicStatsNotice")}
                          </p>
                        )}
                        <div className="mt-2 space-y-1">
                          {[
                            ...MODES.map((item) => ({
                              id: item.id,
                              label: tr(item.nameKey),
                            })),
                            { id: "halloween", label: tr("halloweenMode") },
                          ].map((item) => (
                            <div key={item.id} className="flex justify-between text-xs">
                              <span>{item.label}</span>
                              <strong className="text-glow-yellow">
                                {(publicProfile.best_by_mode[item.id] ?? 0).toLocaleString()}
                              </strong>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {tr(publicProfileLoadError ? "profileLoadError" : "profileUnavailable")}
                      </p>
                    )}
                  </section>
                )}
              </div>
            )}

            {panel === "duo" && (
              <DuoLobby
                duo={duo}
                tr={tr}
                code={duoCode}
                setCode={setDuoCode}
                onCopy={(c) => {
                  navigator.clipboard?.writeText(c).catch(() => {
                    /* noop */
                  });
                  showToast(tr("duoCopied"));
                }}
                teamRecord={prog.duoBest ?? 0}
                onClose={() => setPanel(null)}
              />
            )}

            {panel === "settings" && (
              <div>
                <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground mb-2">
                  {tr("language")}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {LANGS.map((l) => (
                    <button
                      key={l.code}
                      onClick={() => setLang(l.code)}
                      className={`rounded-xl border p-3 transition ${lang === l.code ? "border-[color:var(--neon-cyan)] bg-[color:var(--neon-cyan)]/10" : "border-border/50 bg-black/20 hover:border-[color:var(--neon-magenta)]"}`}
                    >
                      <div className="text-2xl">{l.flag}</div>
                      <div className="mt-1 text-[11px] font-bold uppercase tracking-widest text-glow-cyan">
                        {l.label}
                      </div>
                    </button>
                  ))}
                </div>
                <div className="mt-4 text-xs uppercase tracking-[0.2em] text-muted-foreground mb-2">
                  {tr("sound")}
                </div>
                <button
                  onClick={() => setMuted((m) => !m)}
                  className="w-full panel-neon rounded-lg py-2 text-xs uppercase tracking-widest text-glow-yellow"
                >
                  {muted ? `🔇 ${tr("muted")}` : `🔊 ${tr("sound")}`}
                </button>
                <button
                  onClick={() => {
                    tutorialPendingRef.current = false;
                    setTutorialStep(0);
                    setTutorialVisible(true);
                  }}
                  className="mt-3 w-full panel-neon rounded-lg py-2 text-xs uppercase tracking-widest text-glow-cyan"
                >
                  {tr("tutorialReplay")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {tutorialVisible && (
        <div
          className="tutorial-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tutorial-title"
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              event.preventDefault();
              setTutorialStep((step) => Math.min(TUTORIAL_STEPS.length - 1, step + 1));
            } else if (event.key === "ArrowLeft") {
              event.preventDefault();
              setTutorialStep((step) => Math.max(0, step - 1));
            } else if (event.key === "Escape") {
              completeTutorial();
            }
          }}
        >
          <div className="tutorial-card panel-neon">
            <div className="flex items-center justify-between gap-3">
              <div className="text-left">
                <div className="text-[10px] uppercase tracking-[0.35em] text-glow-cyan">
                  NEON RUSH · {tr("tutorialOverview")}
                </div>
                <h2
                  id="tutorial-title"
                  className="mt-1 font-display text-xl font-black uppercase tracking-[0.12em] text-glow-magenta"
                >
                  {tr("tutorialTitle")}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">{tr("tutorialIntro")}</p>
              </div>
              <button
                type="button"
                onClick={completeTutorial}
                className="rounded-lg px-2 py-1 text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
              >
                {tr("tutorialSkip")}
              </button>
            </div>
            <div className="mt-5 flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              <span aria-live="polite">
                {tr("tutorialStep")} {tutorialStep + 1} / {TUTORIAL_STEPS.length}
              </span>
              <span aria-hidden="true">← →</span>
            </div>
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/50"
              role="progressbar"
              aria-label={tr("tutorialOverview")}
              aria-valuemin={1}
              aria-valuemax={TUTORIAL_STEPS.length}
              aria-valuenow={tutorialStep + 1}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-[color:var(--neon-cyan)] to-[color:var(--neon-magenta)] transition-all duration-300"
                style={{ width: `${((tutorialStep + 1) / TUTORIAL_STEPS.length) * 100}%` }}
              />
            </div>
            <div className="mt-7 min-h-56" aria-live="polite">
              <div
                className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-[color:var(--neon-cyan)]/60 bg-[color:var(--neon-cyan)]/10 text-4xl text-glow-cyan"
                aria-hidden="true"
              >
                {TUTORIAL_STEPS[tutorialStep]!.icon}
              </div>
              <h3 className="mt-5 font-display text-lg font-black uppercase tracking-[0.08em] text-glow-cyan">
                {tr(TUTORIAL_STEPS[tutorialStep]!.title)}
              </h3>
              <p className="mt-3 text-left text-sm leading-relaxed text-foreground/90">
                {tr(TUTORIAL_STEPS[tutorialStep]!.body)}
              </p>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTutorialStep((step) => Math.max(0, step - 1))}
                disabled={tutorialStep === 0}
                className="rounded-xl border border-white/15 bg-black/30 px-3 py-3 font-display text-xs font-bold uppercase tracking-widest text-muted-foreground transition hover:border-white/40 disabled:opacity-35"
              >
                {tr("tutorialPrevious")}
              </button>
              {tutorialStep < TUTORIAL_STEPS.length - 1 ? (
                <button
                  type="button"
                  autoFocus
                  onClick={() =>
                    setTutorialStep((step) => Math.min(TUTORIAL_STEPS.length - 1, step + 1))
                  }
                  className="rounded-xl border border-[color:var(--neon-cyan)] bg-gradient-to-r from-[color:var(--neon-cyan)]/20 to-[color:var(--neon-magenta)]/20 px-3 py-3 font-display text-xs font-black uppercase tracking-widest text-glow-cyan transition hover:scale-[1.02]"
                >
                  {tr("tutorialNext")}
                </button>
              ) : (
                <button
                  type="button"
                  autoFocus
                  onClick={completeTutorial}
                  className="rounded-xl border border-[color:var(--neon-cyan)] bg-gradient-to-r from-[color:var(--neon-cyan)]/20 to-[color:var(--neon-magenta)]/20 px-3 py-3 font-display text-xs font-black uppercase tracking-widest text-glow-cyan transition hover:scale-[1.02]"
                >
                  {tr("tutorialFinish")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {introVisible && (
        <div className="neon-intro" aria-label="NEON RUSH">
          <div className="neon-intro__stars" aria-hidden="true">
            {Array.from({ length: 16 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
          <div className="neon-intro__grid" aria-hidden="true" />
          <div className="neon-intro__portal" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="neon-intro__content">
            <img className="neon-intro__emblem" src="/icon-512.png" alt="" />
            <p className="neon-intro__eyebrow">{tr("tagline")}</p>
            <h1 className="neon-intro__title">
              <span>NEON</span> <strong>RUSH</strong>
            </h1>
            <div className="neon-intro__laser" aria-hidden="true">
              <span />
            </div>
            <p className="neon-intro__ready">
              {lang === "fr"
                ? "PRÊT À JOUER"
                : lang === "es"
                  ? "LISTO PARA JUGAR"
                  : "READY TO PLAY"}
            </p>
          </div>
          <button
            className="neon-intro__skip"
            onClick={finishIntro}
            aria-label={
              lang === "fr"
                ? "Passer l’introduction"
                : lang === "es"
                  ? "Saltar introducción"
                  : "Skip intro"
            }
          >
            {lang === "fr" ? "PASSER L’INTRO" : lang === "es" ? "SALTAR INTRO" : "SKIP INTRO"}
            <span aria-hidden="true">↗</span>
          </button>
        </div>
      )}
    </main>
  );
}