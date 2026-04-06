import { z } from "zod";

export const terrainTypes = ["soil", "water", "forest", "rock", "ash"] as const;
export type TerrainType = (typeof terrainTypes)[number];

export const diets = ["flora", "meat", "omnivore"] as const;
export type DietType = (typeof diets)[number];

export const adaptiveTraitKeys = ["fertility", "efficiency", "resilience", "instinct", "mobility", "thrift", "ferocity"] as const;
export type AdaptiveTraitKey = (typeof adaptiveTraitKeys)[number];

export const agentModes = [
  "wandering",
  "foraging",
  "fleeing",
  "hunting",
  "resting",
  "migrating",
] as const;
export type AgentMode = (typeof agentModes)[number];

export const systemEventTypes = ["bloom", "drought", "wildfire", "storm"] as const;
export type SystemEventType = (typeof systemEventTypes)[number];

export interface SpeciesTemplate {
  id: string;
  label: string;
  color: string;
  diet: DietType;
  maxAge: number;
  baseEnergy: number;
  maxEnergy: number;
  speed: number;
  perception: number;
  reproductionThreshold: number;
  reproductionCost: number;
  attack: number;
  defense: number;
  aggression: number;
  cohesion: number;
  idleMetabolism: number;
  moveMetabolism: number;
  preferredTerrain: TerrainType[];
  fertilityBias: number;
}

export interface AgentGenome {
  fertility: number;
  efficiency: number;
  resilience: number;
  instinct: number;
  mobility: number;
  thrift: number;
  ferocity: number;
}

export interface WorldConfig {
  id: string;
  name: string;
  description: string;
  seed: number;
  width: number;
  height: number;
  tickRate: number;
  maxAgents: number;
  resourceRegrowth: number;
  climateDrift: number;
  disasterChance: number;
  snapshotInterval: number;
  species: SpeciesTemplate[];
}

export interface AgentState {
  id: number;
  speciesId: string;
  x: number;
  y: number;
  age: number;
  generation: number;
  energy: number;
  hp: number;
  mode: AgentMode;
  direction: number;
  genome: AgentGenome;
}

export interface SimEvent {
  id: string;
  tick: number;
  type: SystemEventType | "birth" | "collapse" | "extinction" | "adaptation";
  headline: string;
  detail: string;
  emphasis: "info" | "warning" | "critical";
}

export interface SpeciesEvolutionStats {
  speciesId: string;
  population: number;
  avgGeneration: number;
  adaptiveDiversity: number;
  avgGenome: AgentGenome;
}

export interface WorldEvolutionStats {
  adaptiveDiversity: number;
  avgGeneration: number;
  species: SpeciesEvolutionStats[];
}

export interface WorldStats {
  tick: number;
  running: boolean;
  speedMultiplier: number;
  livingAgents: number;
  avgEnergy: number;
  totalResources: number;
  births: number;
  deaths: number;
  speciesCounts: Record<string, number>;
  evolution: WorldEvolutionStats;
}

export interface GridLayers {
  terrain: number[];
  fertility: number[];
  resources: number[];
  hazard: number[];
}

export interface SpeciesDescriptor {
  id: string;
  label: string;
  color: string;
}

export interface WorldSnapshot {
  worldId: string;
  name: string;
  tick: number;
  width: number;
  height: number;
  species: SpeciesDescriptor[];
  grid?: GridLayers;
  agents: AgentState[];
  stats: WorldStats;
  recentEvents: SimEvent[];
}

export interface WorldSummary {
  id: string;
  name: string;
  description: string;
  width: number;
  height: number;
  livingAgents: number;
  tick: number;
  running: boolean;
}

export const worldLogSources = ["sim", "api", "analysis"] as const;
export type WorldLogSource = (typeof worldLogSources)[number];

export const worldLogCategories = [
  "world",
  "population",
  "environment",
  "command",
  "performance",
  "connection",
  "analysis",
] as const;
export type WorldLogCategory = (typeof worldLogCategories)[number];

export interface WorldLogMetrics extends Partial<WorldStats> {
  biodiversity?: number;
  dominantSpeciesId?: string | null;
  dominanceRatio?: number;
  avgResourcesPerCell?: number;
  adaptiveDiversity?: number;
  avgGeneration?: number;
  resourcePressure?: number;
  mortalityRatio?: number;
  tickDurationMs?: number;
  snapshotBytes?: number;
}

export interface WorldLogRefs {
  snapshotTick?: number;
  eventIds?: string[];
  commandType?: WorldCommand["type"];
}

export interface WorldLogEvent {
  id: string;
  timestamp: string;
  worldId: string;
  runId: string;
  tick: number;
  source: WorldLogSource;
  category: WorldLogCategory;
  type: string;
  level: "info" | "warning" | "critical";
  message: string;
  detail?: string;
  metrics?: WorldLogMetrics;
  refs?: WorldLogRefs;
  payload?: Record<string, unknown>;
}

export const analysisFindingKinds = ["risk", "pattern", "opportunity"] as const;
export type AnalysisFindingKind = (typeof analysisFindingKinds)[number];

export const analysisPriorities = ["now", "next", "watch"] as const;
export type AnalysisPriority = (typeof analysisPriorities)[number];

export interface WorldAnalysisFinding {
  id: string;
  title: string;
  kind: AnalysisFindingKind;
  severity: "info" | "warning" | "critical";
  summary: string;
  metric: string;
  evidenceEventIds: string[];
}

export interface WorldAnalysisRecommendation {
  id: string;
  priority: AnalysisPriority;
  action: string;
  rationale: string;
}

export interface WorldAnalysisMetricDelta {
  livingAgents: number;
  avgEnergy: number;
  totalResources: number;
  births: number;
  deaths: number;
  biodiversity: number;
  dominanceRatio: number;
  adaptiveDiversity: number;
}

export interface WorldAnalysisReport {
  worldId: string;
  runId: string;
  generatedAt: string;
  windowStartTick: number;
  windowEndTick: number;
  healthScore: number;
  stability: "stable" | "watch" | "critical";
  summary: string;
  aiBrief: string;
  dominantSpeciesId: string | null;
  biodiversity: number;
  adaptiveDiversity: number;
  avgGeneration: number;
  pressureIndex: number;
  recentEventIds: string[];
  findings: WorldAnalysisFinding[];
  recommendations: WorldAnalysisRecommendation[];
  metricDelta: WorldAnalysisMetricDelta;
}

export type WorldStreamMessage =
  | {
      type: "snapshot";
      payload: WorldSnapshot;
    }
  | {
      type: "telemetry";
      payload: WorldLogEvent;
    }
  | {
      type: "analysis";
      payload: WorldAnalysisReport;
    };

export type WorldCommand =
  | {
      type: "spawn-species";
      speciesId: string;
      count: number;
      x?: number;
      y?: number;
    }
  | {
      type: "brush-terrain";
      terrain: TerrainType;
      x: number;
      y: number;
      radius: number;
    }
  | {
      type: "brush-resource";
      amount: number;
      x: number;
      y: number;
      radius: number;
    }
  | {
      type: "trigger-event";
      eventType: SystemEventType;
    }
  | {
      type: "set-running";
      running: boolean;
    }
  | {
      type: "set-speed";
      multiplier: number;
    };

export const speciesSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  color: z.string().regex(/^#/),
  diet: z.enum(diets),
  maxAge: z.number().positive(),
  baseEnergy: z.number().positive(),
  maxEnergy: z.number().positive(),
  speed: z.number().positive(),
  perception: z.number().int().min(1).max(8),
  reproductionThreshold: z.number().positive(),
  reproductionCost: z.number().positive(),
  attack: z.number().nonnegative(),
  defense: z.number().nonnegative(),
  aggression: z.number().min(0).max(1),
  cohesion: z.number().min(0).max(1),
  idleMetabolism: z.number().positive(),
  moveMetabolism: z.number().positive(),
  preferredTerrain: z.array(z.enum(terrainTypes)).min(1),
  fertilityBias: z.number().min(0).max(2),
});

export const worldConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  seed: z.number().int(),
  width: z.number().int().min(32).max(256),
  height: z.number().int().min(32).max(256),
  tickRate: z.number().int().min(1).max(30),
  maxAgents: z.number().int().min(100).max(20000),
  resourceRegrowth: z.number().min(0).max(1),
  climateDrift: z.number().min(0).max(1),
  disasterChance: z.number().min(0).max(1),
  snapshotInterval: z.number().int().min(1).max(300),
  species: z.array(speciesSchema).min(1),
});

export const worldCommandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("spawn-species"),
    speciesId: z.string().min(1),
    count: z.number().int().min(1).max(1000),
    x: z.number().int().optional(),
    y: z.number().int().optional(),
  }),
  z.object({
    type: z.literal("brush-terrain"),
    terrain: z.enum(terrainTypes),
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    radius: z.number().int().min(1).max(24),
  }),
  z.object({
    type: z.literal("brush-resource"),
    amount: z.number().min(1).max(255),
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    radius: z.number().int().min(1).max(24),
  }),
  z.object({
    type: z.literal("trigger-event"),
    eventType: z.enum(systemEventTypes),
  }),
  z.object({
    type: z.literal("set-running"),
    running: z.boolean(),
  }),
  z.object({
    type: z.literal("set-speed"),
    multiplier: z.number().min(0.25).max(20),
  }),
]);
