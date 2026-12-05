export type SkinId =
  | "cyan"
  | "magenta"
  | "lime"
  | "coral"
  | "mint"
  | "gold"
  | "plasma"
  | "ember"
  | "ice"
  | "bubble"
  | "dusk"
  | "ghost"
  | "void"
  | "aurora"
  | "solar"
  | "prism"
  | "rainbow"
  | "phoenix"
  | "quantum"
  | "singularity"
  | "eclipse"
  | "azure"
  | "rose"
  | "olive"
  | "sand"
  | "sky"
  | "obsidian"
  | "topaz"
  | "jade"
  | "cobalt"
  | "ruby"
  | "nebula"
  | "vortex"
  | "chroma"
  | "arcane"
  | "spectre"
  | "cosmic"
  | "inferno"
  | "tempest"
  | "abyss"
  | "genesis"
  | "jackolantern"
  | "wraith"
  | "drone";

export type Rarity = "common" | "rare" | "epic" | "legendary" | "mythic" | "exclusive";
export type GameMode = "classic" | "hardcore" | "zen" | "blitz" | "surge" | "treasure";

export type Skin = {
  id: SkinId;
  name: string;
  price: number; // 0 when not shop-purchasable
  colors: [string, string, string];
  rarity: Rarity;
  passOnly?: boolean;
  chestOnly?: boolean; // legendary/mythic — never sold in shop
  eventOnly?: boolean;
};

export type SkinPowerId = "magnet" | "combo" | "lucky" | "guardian" | "score" | "cosmetic";
export type BackgroundStyleId = "default" | "nebula" | "aurora" | "sunset";
export type OrbStyleId = "cyan" | "gold" | "rose" | "jade";
export type SpikeStyleId = "neon" | "crystal" | "flame" | "void";
export type VisualCategory = "background" | "orb" | "spikes";

export type VisualItem = {
  id: string;
  nameKey: string;
  price: number;
  colors: string[];
};

export const VISUAL_SHOP_ITEMS: Record<VisualCategory, VisualItem[]> = {
  background: [
    { id: "default", nameKey: "visualDefault", price: 0, colors: ["#0a0816", "#3a1b6a"] },
    { id: "nebula", nameKey: "visualNebula", price: 700, colors: ["#100b26", "#5740a8"] },
    { id: "aurora", nameKey: "visualAurora", price: 1100, colors: ["#071c23", "#1d9b83"] },
    { id: "sunset", nameKey: "visualSunset", price: 1500, colors: ["#24101e", "#e56962"] },
  ],
  orb: [
    { id: "cyan", nameKey: "visualCyanOrbs", price: 0, colors: ["#7bf3ff", "#eaffff"] },
    { id: "gold", nameKey: "visualGoldOrbs", price: 500, colors: ["#ffcc4d", "#fff5bd"] },
    { id: "rose", nameKey: "visualRoseOrbs", price: 650, colors: ["#ff62bd", "#ffe0f4"] },
    { id: "jade", nameKey: "visualJadeOrbs", price: 800, colors: ["#51f2a6", "#ddffed"] },
  ],
  spikes: [
    { id: "neon", nameKey: "visualNeonSpikes", price: 0, colors: ["#ff2e6a", "#ffe0ec"] },
    { id: "crystal", nameKey: "visualCrystalSpikes", price: 600, colors: ["#49d9ff", "#e2fbff"] },
    { id: "flame", nameKey: "visualFlameSpikes", price: 900, colors: ["#ff6a24", "#ffe8a6"] },
    { id: "void", nameKey: "visualVoidSpikes", price: 1200, colors: ["#ad62ff", "#f1dfff"] },
  ],
};

const SKIN_POWER_BY_ID: Partial<Record<SkinId, SkinPowerId>> = {
  cyan: "magnet",
  azure: "magnet",
  plasma: "magnet",
  ice: "magnet",
  cobalt: "magnet",
  jade: "magnet",
  sky: "magnet",
  vortex: "magnet",
  tempest: "magnet",
  magenta: "score",
  coral: "score",
  ember: "score",
  ruby: "score",
  inferno: "score",
  phoenix: "score",
  rose: "score",
  lime: "combo",
  mint: "combo",
  aurora: "combo",
  rainbow: "combo",
  chroma: "combo",
  genesis: "combo",
  jackolantern: "guardian",
  wraith: "guardian",
  gold: "lucky",
  bubble: "lucky",
  solar: "lucky",
  prism: "lucky",
  topaz: "lucky",
  cosmic: "lucky",
  obsidian: "guardian",
  ghost: "guardian",
  void: "guardian",
  singularity: "guardian",
  eclipse: "guardian",
  abyss: "guardian",
  dusk: "score",
  olive: "score",
  sand: "score",
  nebula: "score",
  arcane: "score",
  spectre: "score",
  quantum: "score",
  drone: "cosmetic",
};

export const skinPowerFor = (id: SkinId): SkinPowerId => SKIN_POWER_BY_ID[id] ?? "score";

export const SKIN_POWER_BALANCE: Record<
  Rarity,
  { durationMs: number; cooldownMs: number; strength: number }
> = {
  common: { durationMs: 3200, cooldownMs: 24000, strength: 0.75 },
  rare: { durationMs: 4000, cooldownMs: 22000, strength: 0.9 },
  epic: { durationMs: 5000, cooldownMs: 20000, strength: 1.1 },
  legendary: { durationMs: 6000, cooldownMs: 18000, strength: 1.35 },
  mythic: { durationMs: 7000, cooldownMs: 16000, strength: 1.6 },
  exclusive: { durationMs: 6000, cooldownMs: 18000, strength: 1.35 },
};

export const DAILY_LOGIN_REWARDS = [
  { coins: 100, xp: 50 },
  { coins: 150, xp: 75 },
  { coins: 200, xp: 100 },
  { coins: 250, xp: 125 },
  { coins: 300, xp: 150 },
  { coins: 400, xp: 200 },
  { coins: 700, xp: 350 },
] as const;

export const SKINS: Skin[] = [
  // ---------- Common (5) — simple color swaps ----------
  {
    id: "cyan",
    name: "Cyan",
    price: 0,
    colors: ["#ffffff", "#c88cff", "#a050ff"],
    rarity: "common",
  },
  {
    id: "magenta",
    name: "Magenta",
    price: 300,
    colors: ["#ffffff", "#ff7bd1", "#ff2e9a"],
    rarity: "common",
  },
  {
    id: "lime",
    name: "Lime",
    price: 300,
    colors: ["#e8ffd0", "#a8ff5c", "#3ddc4a"],
    rarity: "common",
  },
  {
    id: "coral",
    name: "Coral",
    price: 300,
    colors: ["#ffefe0", "#ff9a7b", "#ff5236"],
    rarity: "common",
  },
  {
    id: "mint",
    name: "Mint",
    price: 300,
    colors: ["#e6fff5", "#7bf3c8", "#12c084"],
    rarity: "common",
  },

  // ---------- Rare (6) — new trail + small particles ----------
  {
    id: "gold",
    name: "Gold",
    price: 900,
    colors: ["#fff8d0", "#ffd76b", "#ff9a2b"],
    rarity: "rare",
  },
  {
    id: "plasma",
    name: "Plasma",
    price: 900,
    colors: ["#ffffff", "#7bf3ff", "#2a6bff"],
    rarity: "rare",
  },
  {
    id: "ember",
    name: "Ember",
    price: 900,
    colors: ["#fff0d6", "#ffb36b", "#c33021"],
    rarity: "rare",
  },
  { id: "ice", name: "Ice", price: 900, colors: ["#e8f8ff", "#9ee0ff", "#4a8dd6"], rarity: "rare" },
  {
    id: "bubble",
    name: "Bubble",
    price: 900,
    colors: ["#ffe8f8", "#ff9cd8", "#c94ec6"],
    rarity: "rare",
  },
  {
    id: "dusk",
    name: "Dusk",
    price: 900,
    colors: ["#ffd9e8", "#c084fc", "#4a2c8f"],
    rarity: "rare",
  },

  // ---------- Epic (5) — new effects, pulsing aura ----------
  {
    id: "ghost",
    name: "Ghost",
    price: 2500,
    colors: ["#f0f0ff", "#a0a0d0", "#404060"],
    rarity: "epic",
  },
  {
    id: "void",
    name: "Void",
    price: 2500,
    colors: ["#3b1e7a", "#8b3ff5", "#000000"],
    rarity: "epic",
  },
  {
    id: "aurora",
    name: "Aurora",
    price: 2500,
    colors: ["#c9ffea", "#7bf3ff", "#8bff7b"],
    rarity: "epic",
  },
  {
    id: "solar",
    name: "Solar",
    price: 2500,
    colors: ["#fff2a0", "#ffb020", "#ff4020"],
    rarity: "epic",
  },
  {
    id: "prism",
    name: "Prism",
    price: 2500,
    colors: ["#ffffff", "#ff7bd1", "#7bf3ff"],
    rarity: "epic",
  },

  // ---------- Legendary (3) — chest only, big glow + long trail ----------
  {
    id: "rainbow",
    name: "Rainbow",
    price: 0,
    colors: ["#ff2e6a", "#fff17a", "#7bf3ff"],
    rarity: "legendary",
    chestOnly: true,
  },
  {
    id: "phoenix",
    name: "Phoenix",
    price: 0,
    colors: ["#fff8d0", "#ff8020", "#c31020"],
    rarity: "legendary",
    chestOnly: true,
  },
  {
    id: "quantum",
    name: "Quantum",
    price: 0,
    colors: ["#e0f8ff", "#5b8dff", "#ff2ea8"],
    rarity: "legendary",
    chestOnly: true,
  },

  // ---------- Mythic (1) — chest only, aura + unique sound ----------
  {
    id: "singularity",
    name: "Singularity",
    price: 0,
    colors: ["#ffffff", "#c39bff", "#000000"],
    rarity: "mythic",
    chestOnly: true,
  },

  // ---------- Exclusive Battle Pass reward ----------
  {
    id: "eclipse",
    name: "Eclipse",
    price: 0,
    colors: ["#ffffff", "#8b5cff", "#0b0620"],
    rarity: "exclusive",
    passOnly: true,
  },

  // ---------- Extra Commons ----------
  {
    id: "azure",
    name: "Azure",
    price: 300,
    colors: ["#e8f3ff", "#7bb3ff", "#2050c8"],
    rarity: "common",
  },
  {
    id: "rose",
    name: "Rose",
    price: 300,
    colors: ["#fff0f5", "#ffb0c8", "#e04070"],
    rarity: "common",
  },
  {
    id: "olive",
    name: "Olive",
    price: 300,
    colors: ["#f5f8d0", "#c8d060", "#6a7a20"],
    rarity: "common",
  },
  {
    id: "sand",
    name: "Sand",
    price: 300,
    colors: ["#fff5e0", "#f0c88a", "#a06a20"],
    rarity: "common",
  },
  {
    id: "sky",
    name: "Sky",
    price: 300,
    colors: ["#f0faff", "#a8dcff", "#4a90d6"],
    rarity: "common",
  },

  // ---------- Extra Rares ----------
  {
    id: "obsidian",
    name: "Obsidian",
    price: 900,
    colors: ["#c8c8d8", "#6a6a80", "#101018"],
    rarity: "rare",
  },
  {
    id: "topaz",
    name: "Topaz",
    price: 900,
    colors: ["#fff8d0", "#ffb060", "#c08020"],
    rarity: "rare",
  },
  {
    id: "jade",
    name: "Jade",
    price: 900,
    colors: ["#d8fff0", "#60d0a0", "#207050"],
    rarity: "rare",
  },
  {
    id: "cobalt",
    name: "Cobalt",
    price: 900,
    colors: ["#e0e8ff", "#6080e8", "#1030a0"],
    rarity: "rare",
  },
  {
    id: "ruby",
    name: "Ruby",
    price: 900,
    colors: ["#ffe0e8", "#ff5070", "#a01030"],
    rarity: "rare",
  },

  // ---------- Extra Epics ----------
  {
    id: "nebula",
    name: "Nebula",
    price: 2500,
    colors: ["#e0d0ff", "#a060ff", "#301060"],
    rarity: "epic",
  },
  {
    id: "vortex",
    name: "Vortex",
    price: 2500,
    colors: ["#d0f0ff", "#40b0e0", "#101040"],
    rarity: "epic",
  },
  {
    id: "chroma",
    name: "Chroma",
    price: 2500,
    colors: ["#ff70a0", "#70e0ff", "#a0ff70"],
    rarity: "epic",
  },
  {
    id: "arcane",
    name: "Arcane",
    price: 2500,
    colors: ["#f0e0ff", "#c080ff", "#4020a0"],
    rarity: "epic",
  },
  {
    id: "spectre",
    name: "Spectre",
    price: 2500,
    colors: ["#e0fff8", "#80d8c8", "#204048"],
    rarity: "epic",
  },

  // ---------- Extra Legendaries ----------
  {
    id: "cosmic",
    name: "Cosmic",
    price: 0,
    colors: ["#ffd0ff", "#8060ff", "#000030"],
    rarity: "legendary",
    chestOnly: true,
  },
  {
    id: "inferno",
    name: "Inferno",
    price: 0,
    colors: ["#fff0c0", "#ff6020", "#800000"],
    rarity: "legendary",
    chestOnly: true,
  },
  {
    id: "tempest",
    name: "Tempest",
    price: 0,
    colors: ["#d8f0ff", "#60a0ff", "#101050"],
    rarity: "legendary",
    chestOnly: true,
  },
  {
    id: "abyss",
    name: "Abyss",
    price: 0,
    colors: ["#a0e0ff", "#2060a0", "#000010"],
    rarity: "legendary",
    chestOnly: true,
  },

  // ---------- Extra Mythic ----------
  {
    id: "genesis",
    name: "Genesis",
    price: 0,
    colors: ["#ffffff", "#ffd0f0", "#200040"],
    rarity: "mythic",
    chestOnly: true,
  },
  {
    id: "drone",
    name: "Drone Prime",
    price: 0,
    colors: ["#00f3ff", "#7c3aed", "#0d0d1a"],
    rarity: "mythic",
    chestOnly: true,
  },
  {
    id: "jackolantern",
    name: "Jack O'Lantern",
    price: 0,
    colors: ["#fff2b0", "#ff8c1a", "#572000"],
    rarity: "legendary",
    eventOnly: true,
  },
  {
    id: "wraith",
    name: "Wraith",
    price: 0,
    colors: ["#f3e8ff", "#a855f7", "#25104a"],
    rarity: "mythic",
    eventOnly: true,
  },
];

/* ---------------- Rarity metadata & FX ---------------- */
export const RARITY_COLOR: Record<Rarity, string> = {
  common: "#c8d0e0",
  rare: "#7bf3ff",
  epic: "#c39bff",
  legendary: "#ffd76b",
  mythic: "#ff2e9a",
  exclusive: "#8b5cff",
};

// In-game visual/audio FX applied to the player based on the equipped skin's rarity.
export type SkinFx = {
  trailLen: number; // number of trail points kept
  particles: number; // extra multiplier for pickup burst
  pulse: number; // scale amplitude (0 = none)
  aura: number; // outer aura radius multiplier (0 = none)
  soundBoost: number; // extra tone layered on pickup (0 = none)
};
export const RARITY_FX: Record<Rarity, SkinFx> = {
  common: { trailLen: 22, particles: 1, pulse: 0, aura: 0, soundBoost: 0 },
  rare: { trailLen: 34, particles: 1.4, pulse: 0.03, aura: 0, soundBoost: 0 },
  epic: { trailLen: 44, particles: 1.8, pulse: 0.06, aura: 1.4, soundBoost: 0.3 },
  legendary: { trailLen: 60, particles: 2.3, pulse: 0.09, aura: 1.9, soundBoost: 0.6 },
  mythic: { trailLen: 80, particles: 3.0, pulse: 0.12, aura: 2.6, soundBoost: 1.0 },
  exclusive: { trailLen: 55, particles: 2.0, pulse: 0.08, aura: 1.7, soundBoost: 0.5 },
};

/* ---------------- Chest drop weights ---------------- */
// Chances of drawing a skin of each rarity from a chest.
// passOnly (Exclusive) is NEVER dropped by chests.
export const CHEST_WEIGHTS: Record<Exclude<Rarity, "exclusive">, number> = {
  common: 55,
  rare: 27,
  epic: 12,
  legendary: 5,
  mythic: 1,
};

// Coin equivalent when a chest rolls a rarity but the player already owns
// every skin of that rarity — value scales with rarity so mythic dupes still feel great.
export const RARITY_COIN_VALUE: Record<Exclude<Rarity, "exclusive">, number> = {
  common: 120,
  rare: 350,
  epic: 900,
  legendary: 2200,
  mythic: 6000,
};

export type ChestReward =
  | { type: "skin"; skin: SkinId; rarity: Exclude<Rarity, "exclusive"> }
  | { type: "coins"; coins: number; rarity: Exclude<Rarity, "exclusive"> };

// Roll a chest reward. If the rolled rarity's pool is empty (all owned), the
// player gets the coin equivalent of THAT rarity instead of rerolling.
export const rollChestReward = (ownedIds: SkinId[]): ChestReward => {
  const rarities = Object.keys(CHEST_WEIGHTS) as Array<Exclude<Rarity, "exclusive">>;
  const total = rarities.reduce((a, r) => a + CHEST_WEIGHTS[r], 0);
  let roll = Math.random() * total;
  let picked: Exclude<Rarity, "exclusive"> = "common";
  for (const r of rarities) {
    if (roll < CHEST_WEIGHTS[r]) {
      picked = r;
      break;
    }
    roll -= CHEST_WEIGHTS[r];
  }
  const pool = SKINS.filter(
    (s) => s.rarity === picked && !s.passOnly && !s.eventOnly && !ownedIds.includes(s.id),
  );
  if (pool.length > 0) {
    const s = pool[Math.floor(Math.random() * pool.length)];
    return { type: "skin", skin: s.id, rarity: picked };
  }
  return { type: "coins", coins: RARITY_COIN_VALUE[picked], rarity: picked };
};

// Kept for backwards-compat; prefer rollChestReward.
export const drawChestSkin = (ownedIds: SkinId[]): { skin: SkinId; rarity: Rarity } | null => {
  const r = rollChestReward(ownedIds);
  return r.type === "skin" ? { skin: r.skin, rarity: r.rarity } : null;
};

export const CHEST_COST = 500;

export const HALLOWEEN_EVENT_START = Date.UTC(2026, 9, 1);
export const HALLOWEEN_EVENT_END = Date.UTC(2026, 10, 2);
export const HALLOWEEN_REWARDS = [
  { id: "pumpkin-coins", pumpkins: 15, kind: "coins", amount: 300 },
  { id: "jackolantern-skin", pumpkins: 40, kind: "skin", skin: "jackolantern" },
  { id: "wraith-skin", pumpkins: 90, kind: "skin", skin: "wraith" },
] as const;

export const REWARD_MULT: Record<GameMode, number> = {
  zen: 0.75,
  classic: 1,
  blitz: 1.1,
  hardcore: 1.25,
  surge: 1.2,
  treasure: 1.15,
};

export const MODES: { id: GameMode; nameKey: string; descKey: string }[] = [
  { id: "classic", nameKey: "modeClassic", descKey: "modeClassicDesc" },
  { id: "hardcore", nameKey: "modeHardcore", descKey: "modeHardcoreDesc" },
  { id: "surge", nameKey: "modeSurge", descKey: "modeSurgeDesc" },
  { id: "treasure", nameKey: "modeTreasure", descKey: "modeTreasureDesc" },
  { id: "blitz", nameKey: "modeBlitz", descKey: "modeBlitzDesc" },
];

/* ---------------- Battle Pass — 100 tiers ---------------- */
export const PASS_TIERS = 100;
export const PASS_XP_PER_TIER = 350;

export type PassReward = { type: "coins" | "xp" | "chest" | "skin"; value: number | SkinId };

// The 100-tier Neon Odyssey pass keeps tier indexes stable for existing claims.
export const PASS_REWARDS: PassReward[] = Array.from({ length: PASS_TIERS }, (_, i) => {
  const tier = i + 1;
  if (tier === 100) return { type: "skin", value: "eclipse" };
  if (tier === 75) return { type: "skin", value: "singularity" };
  if (tier === 50) return { type: "skin", value: "phoenix" };
  if (tier === 25) return { type: "skin", value: "cosmic" };
  if (tier % 20 === 0) return { type: "chest", value: 2 };
  if (tier % 10 === 0) return { type: "chest", value: 1 };
  if (tier % 5 === 0) return { type: "xp", value: 250 + tier * 2 };
  return { type: "coins", value: 100 + tier * 6 };
});

/* ---------------- Missions ---------------- */
export type MissionStat =
  "orbs" | "score" | "combo" | "runs" | "powers" | "blitzRuns" | "hardcoreScore";
export type MissionTemplate = {
  id: string;
  stat: MissionStat;
  target: number;
  xp: number;
  coins: number;
  titleKey: string;
};

export const DAILY_TEMPLATES: MissionTemplate[] = [
  { id: "d_orbs_50", stat: "orbs", target: 50, xp: 120, coins: 60, titleKey: "mDailyOrbs50" },
  { id: "d_orbs_120", stat: "orbs", target: 120, xp: 200, coins: 100, titleKey: "mDailyOrbs120" },
  { id: "d_score_500", stat: "score", target: 500, xp: 150, coins: 80, titleKey: "mDailyScore500" },
  {
    id: "d_score_1500",
    stat: "score",
    target: 1500,
    xp: 260,
    coins: 140,
    titleKey: "mDailyScore1500",
  },
  { id: "d_combo_10", stat: "combo", target: 10, xp: 140, coins: 70, titleKey: "mDailyCombo10" },
  { id: "d_combo_20", stat: "combo", target: 20, xp: 240, coins: 120, titleKey: "mDailyCombo20" },
  { id: "d_runs_3", stat: "runs", target: 3, xp: 100, coins: 50, titleKey: "mDailyRuns3" },
  { id: "d_powers_5", stat: "powers", target: 5, xp: 160, coins: 80, titleKey: "mDailyPowers5" },
];

export const WEEKLY_TEMPLATES: MissionTemplate[] = [
  { id: "w_orbs_600", stat: "orbs", target: 600, xp: 900, coins: 500, titleKey: "mWeeklyOrbs600" },
  {
    id: "w_score_12000",
    stat: "score",
    target: 12000,
    xp: 1200,
    coins: 700,
    titleKey: "mWeeklyScore12k",
  },
  { id: "w_combo_35", stat: "combo", target: 35, xp: 1000, coins: 600, titleKey: "mWeeklyCombo35" },
  { id: "w_runs_20", stat: "runs", target: 20, xp: 800, coins: 450, titleKey: "mWeeklyRuns20" },
  { id: "w_blitz_5", stat: "blitzRuns", target: 5, xp: 900, coins: 550, titleKey: "mWeeklyBlitz5" },
  {
    id: "w_hard_3000",
    stat: "hardcoreScore",
    target: 3000,
    xp: 1400,
    coins: 800,
    titleKey: "mWeeklyHard3k",
  },
  {
    id: "w_powers_25",
    stat: "powers",
    target: 25,
    xp: 900,
    coins: 500,
    titleKey: "mWeeklyPowers25",
  },
];

export type MissionState = { id: string; progress: number; claimed: boolean };
export type MissionsBucket = { seed: string; list: MissionState[] };
export type MissionsData = { daily: MissionsBucket; weekly: MissionsBucket };

const seedRand = (seed: string) => {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pickN = <T>(arr: T[], n: number, seed: string): T[] => {
  const r = seedRand(seed);
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
};

export const dailySeed = () => {
  const d = new Date();
  return `d-${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
};
export const weeklySeed = () => {
  const d = new Date();
  const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const days = Math.floor((d.getTime() - jan1.getTime()) / 86400000);
  const week = Math.floor((days + jan1.getUTCDay()) / 7);
  return `w-${d.getUTCFullYear()}-${week}`;
};

export const generateMissions = (): MissionsData => ({
  daily: {
    seed: dailySeed(),
    list: pickN(DAILY_TEMPLATES, 3, dailySeed()).map((t) => ({
      id: t.id,
      progress: 0,
      claimed: false,
    })),
  },
  weekly: {
    seed: weeklySeed(),
    list: pickN(WEEKLY_TEMPLATES, 3, weeklySeed()).map((t) => ({
      id: t.id,
      progress: 0,
      claimed: false,
    })),
  },
});

export const refreshMissionsIfNeeded = (m: MissionsData | undefined): MissionsData => {
  const ds = dailySeed(),
    ws = weeklySeed();
  if (!m) return generateMissions();
  const normalizeBucket = (
    bucket: MissionsBucket | undefined,
    seed: string,
    templates: MissionTemplate[],
  ): MissionsBucket =>
    bucket?.seed === seed &&
    bucket.list.every((mission) => templates.some((template) => template.id === mission.id))
      ? bucket
      : {
          seed,
          list: pickN(templates, 3, seed).map((template) => {
            const previous = bucket?.list.find((mission) => mission.id === template.id);
            return previous ?? { id: template.id, progress: 0, claimed: false };
          }),
        };
  const daily = normalizeBucket(m.daily, ds, DAILY_TEMPLATES);
  const weekly = normalizeBucket(m.weekly, ws, WEEKLY_TEMPLATES);
  return { daily, weekly };
};

export const findTemplate = (id: string): MissionTemplate | undefined =>
  DAILY_TEMPLATES.find((t) => t.id === id) || WEEKLY_TEMPLATES.find((t) => t.id === id);

/* ---------------- Progression storage ---------------- */
export type Progression = {
  coins: number;
  /** Monnaie premium, gagnée uniquement via succès, Battle Pass et offres. */
  gems: number;
  xp: number;
  /** Niveau dérivé de l'XP (calculé, jamais choisi par le client). */
  level: number;
  claimed: number[];
  owned: SkinId[];
  equipped: SkinId;
  ownedVisuals: string[];
  backgroundStyle: BackgroundStyleId;
  orbStyle: OrbStyleId;
  spikeStyle: SpikeStyleId;
  bestByMode: Record<GameMode, number>;
  missions: MissionsData;
  /** Coffres possédés (gagnés via Pass / boutique). */
  inventory: { coinChests?: number; gemChests?: number };
  /** Succès réclamés. */
  achievements: Record<string, { claimed?: boolean }>;
  /** Statistiques cumulées de carrière. */
  stats: Record<string, number>;
  /** Anciennes données d'achats conservées pour compatibilité, sans effet en jeu. */
  purchases: string[];
  /** Ancien chargement conservé pour compatibilité, sans effet en jeu. */
  loadout: string[];
  /** Jour UTC du compteur de coffres + coffres ouverts ce jour-là. */
  chestDay?: string;
  chestUsed?: number;
  dailyLoginDay?: string;
  dailyLoginStreak: number;
  displayName?: string;
  /** Meilleur score d'équipe en Duo Coop (jamais un score individuel). */
  duoBest?: number;
  /** Réanimations de coéquipier effectuées au total. */
  duoRevives?: number;
  /** Citrouilles récoltées pendant l'événement Halloween. */
  halloweenPumpkins: number;
  /** Récompenses Halloween déjà réclamées. */
  halloweenClaims: string[];
};

const KEY = "neon-rush-prog-v2";

export const defaultProg = (): Progression => ({
  coins: 0,
  gems: 0,
  xp: 0,
  level: 1,
  claimed: [],
  owned: ["cyan"],
  equipped: "cyan",
  ownedVisuals: ["background:default", "orb:cyan", "spikes:neon"],
  backgroundStyle: "default",
  orbStyle: "cyan",
  spikeStyle: "neon",
  bestByMode: { classic: 0, hardcore: 0, zen: 0, blitz: 0, surge: 0, treasure: 0 },
  missions: generateMissions(),
  inventory: {},
  achievements: {},
  stats: {},
  purchases: [],
  loadout: [],
  chestDay: undefined,
  chestUsed: 0,
  dailyLoginDay: undefined,
  dailyLoginStreak: 0,
  duoBest: 0,
  duoRevives: 0,
  halloweenPumpkins: 0,
  halloweenClaims: [],
});

/**
 * Portée de sauvegarde locale :
 * - `null` = progression de l'APPAREIL (invité, personne de connecté)
 * - `<userId>` = cache local de la progression DU COMPTE (jamais mélangé avec l'invité)
 */
export type ProgScope = string | null;
const scopedKey = (scope: ProgScope) => (scope ? `${KEY}:u:${scope}` : KEY);

const sanitize = (p: Partial<Progression>): Progression => {
  const merged: Progression = { ...defaultProg(), ...p };
  const validIds = new Set(SKINS.map((s) => s.id));
  merged.owned = (merged.owned || []).filter((id) => validIds.has(id));
  if (!merged.owned.includes("cyan")) merged.owned.push("cyan");
  if (!validIds.has(merged.equipped)) merged.equipped = "cyan";
  const visualIds = new Set(
    Object.entries(VISUAL_SHOP_ITEMS).flatMap(([category, items]) =>
      items.map((item) => `${category}:${item.id}`),
    ),
  );
  merged.ownedVisuals = (merged.ownedVisuals || []).filter((id) => visualIds.has(id));
  for (const id of defaultProg().ownedVisuals) {
    if (!merged.ownedVisuals.includes(id)) merged.ownedVisuals.push(id);
  }
  if (!VISUAL_SHOP_ITEMS.background.some((item) => item.id === merged.backgroundStyle))
    merged.backgroundStyle = "default";
  if (!VISUAL_SHOP_ITEMS.orb.some((item) => item.id === merged.orbStyle)) merged.orbStyle = "cyan";
  if (!VISUAL_SHOP_ITEMS.spikes.some((item) => item.id === merged.spikeStyle))
    merged.spikeStyle = "neon";
  if (!merged.ownedVisuals.includes(`background:${merged.backgroundStyle}`))
    merged.backgroundStyle = "default";
  if (!merged.ownedVisuals.includes(`orb:${merged.orbStyle}`)) merged.orbStyle = "cyan";
  if (!merged.ownedVisuals.includes(`spikes:${merged.spikeStyle}`)) merged.spikeStyle = "neon";
  merged.dailyLoginStreak = Math.max(0, Math.floor(merged.dailyLoginStreak || 0));
  merged.halloweenPumpkins = Math.max(0, Math.floor(merged.halloweenPumpkins || 0));
  merged.halloweenClaims = Array.from(new Set(merged.halloweenClaims || []));
  merged.missions = refreshMissionsIfNeeded(merged.missions);
  return merged;
};

export const loadProg = (scope: ProgScope = null): Progression => {
  if (typeof window === "undefined") return defaultProg();
  try {
    const raw = localStorage.getItem(scopedKey(scope));
    if (!raw) return defaultProg();
    return sanitize(JSON.parse(raw));
  } catch {
    return defaultProg();
  }
};
export const saveProg = (p: Progression, scope: ProgScope = null) => {
  try {
    localStorage.setItem(scopedKey(scope), JSON.stringify(p));
  } catch {
    /* noop */
  }
};
