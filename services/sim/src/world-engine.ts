import {
  adaptiveTraitKeys,
  clamp,
  createId,
  createDefaultWorldConfig,
  distanceSquared,
  eventLabels,
  indexOfCell,
  type AgentMode,
  type AgentGenome,
  type AgentState,
  type GridLayers,
  type SimEvent,
  type SpeciesEvolutionStats,
  type SpeciesTemplate,
  type SystemEventType,
  type TerrainType,
  type WorldEvolutionStats,
  type WorldLogEvent,
  type WorldLogMetrics,
  type WorldCommand,
  type WorldConfig,
  type WorldSnapshot,
  type WorldStats,
  type WorldSummary,
} from "@sandbox/shared";
import { Mulberry32, hashNoise } from "./random.js";

const terrainCodes: Record<TerrainType, number> = {
  soil: 0,
  water: 1,
  forest: 2,
  rock: 3,
  ash: 4,
};

const codeToTerrain = ["soil", "water", "forest", "rock", "ash"] as const;

interface MutableAgent extends AgentState {
  alive: boolean;
}

interface AgentProfile {
  maxAge: number;
  baseEnergy: number;
  maxEnergy: number;
  perception: number;
  reproductionThreshold: number;
  reproductionCost: number;
  attack: number;
  defense: number;
  aggression: number;
  cohesion: number;
  idleMetabolism: number;
  moveMetabolism: number;
  fertilityBias: number;
  biteSize: number;
  feedGainMultiplier: number;
  hazardMultiplier: number;
  killRewardMultiplier: number;
  conserveThreshold: number;
}

interface SenseResult {
  predator?: MutableAgent;
  prey?: MutableAgent;
  flora?: { x: number; y: number; score: number };
  fertile?: { x: number; y: number; score: number };
}

interface ReproductionContext {
  sameSpeciesNearby: number;
  nearbyPrey: number;
  nearbyPredators: number;
  localSupport: number;
  crowdingPressure: number;
  resourcePressure: number;
  dominancePressure: number;
  scarcityRelief: number;
  preyFieldOpportunity: number;
  recoveryPressure: number;
  hazardPressure: number;
}

interface EvolutionAccumulator {
  population: number;
  generationSum: number;
  traitSums: AgentGenome;
  traitSquares: AgentGenome;
}

interface WorldEngineOptions {
  onLogEvent?: (event: WorldLogEvent) => void;
  runId?: string;
}

const traitLabels: Record<keyof AgentGenome, string> = {
  fertility: "繁衍驱动",
  efficiency: "代谢效率",
  resilience: "生存韧性",
  instinct: "感知本能",
  mobility: "迁徙机动",
  thrift: "节能储备",
  ferocity: "猎杀势能",
};

function createGenomeAccumulator(): EvolutionAccumulator {
  return {
    population: 0,
    generationSum: 0,
    traitSums: createZeroGenome(),
    traitSquares: createZeroGenome(),
  };
}

function createZeroGenome(): AgentGenome {
  return {
    fertility: 0,
    efficiency: 0,
    resilience: 0,
    instinct: 0,
    mobility: 0,
    thrift: 0,
    ferocity: 0,
  };
}

export class WorldEngine {
  private readonly config: WorldConfig;
  private readonly width: number;
  private readonly height: number;
  private readonly rng: Mulberry32;
  private readonly terrain: Uint8Array;
  private readonly fertility: Float32Array;
  private readonly resources: Float32Array;
  private readonly hazard: Float32Array;
  private readonly occupancy: Int32Array;
  private readonly speciesMap: Map<string, SpeciesTemplate>;
  private readonly onLogEvent: ((event: WorldLogEvent) => void) | undefined;
  private readonly runId: string;

  private agents: MutableAgent[] = [];
  private running = true;
  private speedMultiplier = 1;
  private tickCount = 0;
  private nextAgentId = 1;
  private stepAccumulator = 0;
  private births = 0;
  private deaths = 0;
  private recentEvents: SimEvent[] = [];
  private logSequence = 0;
  private speciesCountsCache: Record<string, number>;
  private livingAgentsCache = 0;

  constructor(config: WorldConfig = createDefaultWorldConfig(), options?: WorldEngineOptions) {
    this.config = config;
    this.width = config.width;
    this.height = config.height;
    this.rng = new Mulberry32(config.seed);
    this.terrain = new Uint8Array(this.width * this.height);
    this.fertility = new Float32Array(this.width * this.height);
    this.resources = new Float32Array(this.width * this.height);
    this.hazard = new Float32Array(this.width * this.height);
    this.occupancy = new Int32Array(this.width * this.height);
    this.speciesMap = new Map(config.species.map((species) => [species.id, species]));
    this.speciesCountsCache = Object.fromEntries(config.species.map((species) => [species.id, 0]));
    this.onLogEvent = options?.onLogEvent;
    this.runId = options?.runId ?? `${config.id}:${config.seed}`;

    this.seedTerrain();
    this.seedPopulation();
    this.refreshPopulationCache();
  }

  getWorldConfig(): WorldConfig {
    return this.config;
  }

  getTick(): number {
    return this.tickCount;
  }

  tickFrame(): boolean {
    if (!this.running) {
      return false;
    }

    this.stepAccumulator += this.speedMultiplier;
    let stepped = false;

    while (this.stepAccumulator >= 1) {
      this.stepAccumulator -= 1;
      this.step();
      stepped = true;
    }

    return stepped;
  }

  applyCommand(command: WorldCommand): void {
    switch (command.type) {
      case "spawn-species":
        this.spawnSpecies(command.speciesId, command.count, command.x, command.y);
        break;
      case "brush-terrain":
        this.paintTerrain(command.x, command.y, command.radius, command.terrain);
        break;
      case "brush-resource":
        this.paintResources(command.x, command.y, command.radius, command.amount);
        break;
      case "trigger-event":
        this.triggerSystemEvent(command.eventType);
        break;
      case "set-running":
        this.running = command.running;
        break;
      case "set-speed":
        this.speedMultiplier = clamp(command.multiplier, 0.25, 20);
        break;
      default: {
        const exhaustiveCheck: never = command;
        throw new Error(`Unhandled command: ${JSON.stringify(exhaustiveCheck)}`);
      }
    }
  }

  getSummary(): WorldSummary {
    const livingAgents = this.agents.filter((agent) => agent.alive).length;

    return {
      id: this.config.id,
      name: this.config.name,
      description: this.config.description,
      width: this.width,
      height: this.height,
      livingAgents,
      tick: this.tickCount,
      running: this.running,
    };
  }

  buildSnapshot(options?: { includeGrid?: boolean }): WorldSnapshot {
    const includeGrid = options?.includeGrid ?? false;
    const snapshotBase = {
      worldId: this.config.id,
      name: this.config.name,
      tick: this.tickCount,
      width: this.width,
      height: this.height,
      species: this.config.species.map((species) => ({
        id: species.id,
        label: species.label,
        color: species.color,
      })),
      agents: this.agents.filter((agent) => agent.alive).map((agent) => ({
        id: agent.id,
        speciesId: agent.speciesId,
        x: agent.x,
        y: agent.y,
        age: agent.age,
        generation: agent.generation,
        energy: Math.round(agent.energy),
        hp: Math.round(agent.hp),
        mode: agent.mode,
        direction: agent.direction,
        genome: this.roundGenome(agent.genome),
      })),
      stats: this.computeStats(),
      recentEvents: [...this.recentEvents],
    };

    return includeGrid ? { ...snapshotBase, grid: this.serializeGrid() } : snapshotBase;
  }

  private serializeGrid(): GridLayers {
    return {
      terrain: Array.from(this.terrain),
      fertility: Array.from(this.fertility, (value) => Math.round(value * 255)),
      resources: Array.from(this.resources, (value) => Math.round(clamp(value, 0, 255))),
      hazard: Array.from(this.hazard, (value) => Math.round(clamp(value, 0, 255))),
    };
  }

  private computeStats(): WorldStats {
    const speciesCounts: Record<string, number> = {};
    let energyTotal = 0;
    let resourceTotal = 0;
    let livingAgents = 0;
    const overallEvolution = createGenomeAccumulator();
    const speciesEvolutionMap = new Map<string, EvolutionAccumulator>();

    for (const species of this.config.species) {
      speciesCounts[species.id] = 0;
      speciesEvolutionMap.set(species.id, createGenomeAccumulator());
    }

    for (const agent of this.agents) {
      if (!agent.alive) {
        continue;
      }

      speciesCounts[agent.speciesId] = (speciesCounts[agent.speciesId] ?? 0) + 1;
      energyTotal += agent.energy;
      livingAgents += 1;
      const speciesEvolution = speciesEvolutionMap.get(agent.speciesId);
      if (speciesEvolution) {
        this.accumulateEvolution(speciesEvolution, agent);
      }
      this.accumulateEvolution(overallEvolution, agent);
    }

    for (const resource of this.resources) {
      resourceTotal += resource;
    }

    const evolutionSpecies: SpeciesEvolutionStats[] = this.config.species
      .map((species) => this.finalizeSpeciesEvolution(species.id, speciesEvolutionMap.get(species.id) ?? createGenomeAccumulator()))
      .filter((entry) => entry.population > 0);
    const evolution: WorldEvolutionStats = {
      adaptiveDiversity: this.finalizeAdaptiveDiversity(overallEvolution),
      avgGeneration:
        overallEvolution.population === 0
          ? 0
          : Number((overallEvolution.generationSum / overallEvolution.population).toFixed(1)),
      species: evolutionSpecies,
    };

    return {
      tick: this.tickCount,
      running: this.running,
      speedMultiplier: this.speedMultiplier,
      livingAgents,
      avgEnergy: livingAgents === 0 ? 0 : Number((energyTotal / livingAgents).toFixed(2)),
      totalResources: Number(resourceTotal.toFixed(2)),
      births: this.births,
      deaths: this.deaths,
      speciesCounts,
      evolution,
    };
  }

  private step(): void {
    this.tickCount += 1;
    this.regrowResources();
    this.syncOccupancy();
    this.refreshPopulationCache();

    for (let index = 0; index < this.agents.length; index += 1) {
      const agent = this.agents[index];

      if (!agent || !agent.alive) {
        continue;
      }

      this.updateAgent(agent, index);
    }

    this.agents = this.agents.filter((agent) => agent.alive);

    if (this.tickCount % 120 === 0 && this.rng.next() < this.config.disasterChance) {
      const eventType: SystemEventType[] = ["bloom", "drought", "wildfire", "storm"];
      this.triggerSystemEvent(eventType[this.rng.int(eventType.length)] ?? "bloom");
    }

    if (this.tickCount % 240 === 0) {
      const stats = this.computeStats();
      if (stats.speciesCounts.predator === 0 || stats.speciesCounts.herbivore === 0) {
        this.pushEvent({
          type: "collapse",
          headline: "生态层崩塌",
          detail: "某一条关键食物链已经消失，整个生态系统正在被迫进入新的平衡。",
          emphasis: "critical",
        });
      }
      this.logEvolutionPulse(stats);
    }

    if (this.tickCount % this.config.snapshotInterval === 0) {
      this.logWorldMetrics();
    }
  }

  private updateAgent(agent: MutableAgent, agentIndex: number): void {
    const species = this.speciesMap.get(agent.speciesId);

    if (!species) {
      agent.alive = false;
      this.refreshPopulationCache();
      return;
    }

    const profile = this.resolveAgentProfile(agent, species);
    agent.age += 1;
    agent.energy -= profile.idleMetabolism;
    agent.hp = clamp(agent.hp + 0.1, 0, profile.maxEnergy);

    const currentCell = indexOfCell(agent.x, agent.y, this.width);
    agent.energy -= (this.hazard[currentCell] ?? 0) * 0.012 * profile.hazardMultiplier;

    const sense = this.scan(agent, agentIndex, species, profile);
    let targetX = agent.x;
    let targetY = agent.y;
    let mode: AgentMode = "wandering";

    const omnivoreShouldHunt =
      species.diet === "omnivore" &&
      sense.prey &&
      (!sense.flora || agent.energy < profile.baseEnergy * 0.72);

    if (sense.predator && agent.speciesId !== "predator") {
      mode = "fleeing";
      const move = this.stepAway(agent.x, agent.y, sense.predator.x, sense.predator.y);
      targetX = move.x;
      targetY = move.y;
    } else if ((species.diet === "meat" && sense.prey) || omnivoreShouldHunt) {
      const prey = sense.prey;
      if (!prey) {
        return;
      }
      mode = "hunting";
      if (!this.isAdjacent(agent.x, agent.y, prey.x, prey.y)) {
        const move = this.stepToward(agent.x, agent.y, prey.x, prey.y);
        targetX = move.x;
        targetY = move.y;
      }
    } else if (agent.energy < profile.reproductionThreshold * 0.9 && species.diet !== "meat" && sense.flora) {
      mode = "foraging";
      const move = this.stepToward(agent.x, agent.y, sense.flora.x, sense.flora.y);
      targetX = move.x;
      targetY = move.y;
    } else if (species.diet === "meat" && agent.energy < profile.baseEnergy * profile.conserveThreshold) {
      mode = "resting";
    } else if (agent.energy < profile.baseEnergy * 0.65) {
      mode = "resting";
    } else if (sense.fertile) {
      mode = "migrating";
      const move = this.stepToward(agent.x, agent.y, sense.fertile.x, sense.fertile.y);
      targetX = move.x;
      targetY = move.y;
    } else {
      const move = this.stepToward(
        agent.x,
        agent.y,
        clamp(agent.x + this.rng.int(3) - 1, 0, this.width - 1),
        clamp(agent.y + this.rng.int(3) - 1, 0, this.height - 1),
      );
      targetX = move.x;
      targetY = move.y;
    }

    agent.mode = mode;
    this.moveAgent(agent, agentIndex, targetX, targetY, species, profile);
    this.tryFeed(agent, species, profile);
    this.tryAttack(agent, species, profile);
    this.tryReproduce(agent, species, profile);
    this.checkMortality(agent, profile);
  }

  private scan(agent: MutableAgent, agentIndex: number, species: SpeciesTemplate, profile: AgentProfile): SenseResult {
    let predator: MutableAgent | undefined;
    let predatorDistance = Number.POSITIVE_INFINITY;
    let prey: MutableAgent | undefined;
    let preyDistance = Number.POSITIVE_INFINITY;
    let flora: SenseResult["flora"];
    let fertile: SenseResult["fertile"];

    for (let dy = -profile.perception; dy <= profile.perception; dy += 1) {
      for (let dx = -profile.perception; dx <= profile.perception; dx += 1) {
        const x = agent.x + dx;
        const y = agent.y + dy;

        if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
          continue;
        }

        const index = indexOfCell(x, y, this.width);
        const distance = distanceSquared(agent.x, agent.y, x, y);

        if (distance === 0) {
          continue;
        }

        if (species.diet !== "meat") {
          const floraScore =
            (this.resources[index] ?? 0) +
            (this.fertility[index] ?? 0) * 90 * profile.fertilityBias -
            (this.hazard[index] ?? 0) * 0.2;
          if (!flora || floraScore > flora.score) {
            flora = { x, y, score: floraScore };
          }
        }

        const terrainCode = this.terrain[index] ?? terrainCodes.soil;
        const fertilityScore =
          (this.fertility[index] ?? 0) * 120 -
          (this.hazard[index] ?? 0) * 0.4 +
          (species.preferredTerrain.includes(codeToTerrain[terrainCode] ?? "soil") ? 18 : 0);
        if (!fertile || fertilityScore > fertile.score) {
          fertile = { x, y, score: fertilityScore };
        }

        const occupied = this.occupancy[index] ?? 0;
        if (occupied === 0) {
          continue;
        }

        const other = this.agents[occupied - 1];
        if (!other || !other.alive || occupied - 1 === agentIndex) {
          continue;
        }

        const otherSpecies = this.speciesMap.get(other.speciesId);
        if (!otherSpecies) {
          continue;
        }
        const otherProfile = this.resolveAgentProfile(other, otherSpecies);

        const isPredator =
          other.speciesId !== agent.speciesId &&
          otherProfile.attack > profile.defense * 1.08 &&
          distance < predatorDistance;
        if (isPredator) {
          predator = other;
          predatorDistance = distance;
        }

        const canHunt =
          other.speciesId !== agent.speciesId &&
          (species.diet === "meat" || species.diet === "omnivore") &&
          otherProfile.defense < profile.attack * 1.22 &&
          distance < preyDistance;
        if (canHunt) {
          prey = other;
          preyDistance = distance;
        }
      }
    }

    const sense: SenseResult = {};
    if (predator) {
      sense.predator = predator;
    }
    if (prey) {
      sense.prey = prey;
    }
    if (flora) {
      sense.flora = flora;
    }
    if (fertile) {
      sense.fertile = fertile;
    }

    return sense;
  }

  private moveAgent(
    agent: MutableAgent,
    agentIndex: number,
    targetX: number,
    targetY: number,
    species: SpeciesTemplate,
    profile: AgentProfile,
  ): void {
    if (targetX === agent.x && targetY === agent.y) {
      return;
    }

    const currentIndex = indexOfCell(agent.x, agent.y, this.width);
    const nextIndex = indexOfCell(targetX, targetY, this.width);
    const terrain = codeToTerrain[this.terrain[nextIndex] ?? terrainCodes.soil] ?? "soil";

    if (!this.isPassable(terrain, species)) {
      return;
    }

    const nextOccupied = this.occupancy[nextIndex] ?? 0;
    if (nextOccupied !== 0 && nextOccupied !== agentIndex + 1) {
      return;
    }

    this.occupancy[currentIndex] = 0;
    this.occupancy[nextIndex] = agentIndex + 1;
    agent.direction = targetX > agent.x ? 1 : targetX < agent.x ? 3 : targetY > agent.y ? 2 : 0;
    agent.x = targetX;
    agent.y = targetY;
    agent.energy -= profile.moveMetabolism;
  }

  private tryFeed(agent: MutableAgent, species: SpeciesTemplate, profile: AgentProfile): void {
    const index = indexOfCell(agent.x, agent.y, this.width);

    if (species.diet === "meat") {
      return;
    }

    const resourceLevel = this.resources[index] ?? 0;
    const bite = Math.min(resourceLevel, profile.biteSize);
    this.resources[index] = clamp(resourceLevel - bite, 0, 255);
    agent.energy = clamp(agent.energy + bite * profile.feedGainMultiplier, 0, profile.maxEnergy);
  }

  private tryAttack(agent: MutableAgent, species: SpeciesTemplate, profile: AgentProfile): void {
    if (species.diet === "flora") {
      return;
    }

    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }

        const x = agent.x + dx;
        const y = agent.y + dy;
        if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
          continue;
        }

        const index = indexOfCell(x, y, this.width);
        const occupied = this.occupancy[index] ?? 0;
        if (occupied === 0) {
          continue;
        }

        const prey = this.agents[occupied - 1];
        if (!prey || !prey.alive || prey.speciesId === agent.speciesId) {
          continue;
        }

        const preySpecies = this.speciesMap.get(prey.speciesId);
        if (!preySpecies) {
          continue;
        }

        const preyProfile = this.resolveAgentProfile(prey, preySpecies);
        if (preyProfile.defense >= profile.attack * 1.32) {
          continue;
        }

        const damage = profile.attack * 0.7 + this.rng.range(0, 6);
        prey.hp -= damage;
        agent.energy -= profile.moveMetabolism * 0.2;

        if (prey.hp <= 0) {
          this.killAgent(prey, "predation");
          const killReward = species.diet === "meat" ? 68 : 36;
          agent.energy = clamp(
            agent.energy + killReward * profile.feedGainMultiplier * profile.killRewardMultiplier,
            0,
            profile.maxEnergy,
          );
        }
        return;
      }
    }
  }

  private tryReproduce(agent: MutableAgent, species: SpeciesTemplate, profile: AgentProfile): void {
    const context = this.collectReproductionContext(agent, species);
    const densityCap =
      species.diet === "meat"
        ? Math.max(3, Math.floor(4 + agent.genome.mobility * 1.4 - context.dominancePressure * 2))
        : Math.max(4, Math.floor(5 + agent.genome.mobility * 1.8 - context.dominancePressure * 2.4));
    const supportPenalty =
      species.diet === "meat"
        ? Math.max(0, 2 - context.nearbyPrey - context.recoveryPressure * 0.9) *
          clamp(10.4 - agent.genome.thrift * 3.2 - agent.genome.ferocity * 1.4, 4.4, 10.4)
        : context.resourcePressure * 24;
    const effectiveThreshold =
      profile.reproductionThreshold +
      context.crowdingPressure * 22 +
      context.dominancePressure * 24 +
      supportPenalty -
      context.scarcityRelief * 12 -
      context.recoveryPressure * (species.diet === "meat" ? 16 : 0);

    if (
      this.livingAgentsCache >= this.config.maxAgents ||
      agent.energy < effectiveThreshold ||
      agent.age < profile.maxAge * (species.diet === "meat" ? 0.1 : 0.15) ||
      context.sameSpeciesNearby >= densityCap
    ) {
      return;
    }

    if (species.diet !== "meat") {
      const minimumSupport = species.diet === "omnivore" ? 48 : 40;
      if (context.localSupport < minimumSupport) {
        return;
      }
    } else if (
      context.nearbyPrey === 0 &&
      agent.energy <
        profile.reproductionThreshold *
          clamp(1.1 - agent.genome.thrift * 0.08 - context.recoveryPressure * 0.12, 0.82, 1.06)
    ) {
      return;
    }

    const neighborCells = this.collectNeighborCells(agent.x, agent.y);
    const spawnCell = neighborCells.find(({ x, y }) => {
      const index = indexOfCell(x, y, this.width);
      const terrain = codeToTerrain[this.terrain[index] ?? terrainCodes.soil] ?? "soil";
      return this.occupancy[index] === 0 && this.isPassable(terrain, species);
    });

    if (!spawnCell) {
      return;
    }

    const childGenome = this.mutateGenome(agent, species, context);
    const childProfile = this.resolveGenomeProfile(species, childGenome);
    const childEnergy = Math.min(childProfile.baseEnergy, childProfile.maxEnergy * 0.82);

    agent.energy -= profile.reproductionCost;
    this.births += 1;
    this.agents.push({
      id: this.nextAgentId++,
      speciesId: species.id,
      x: spawnCell.x,
      y: spawnCell.y,
      age: 0,
      generation: agent.generation + 1,
      energy: childEnergy,
      hp: childEnergy,
      mode: "resting",
      direction: 0,
      genome: childGenome,
      alive: true,
    });
    this.occupancy[indexOfCell(spawnCell.x, spawnCell.y, this.width)] = this.agents.length;
    this.speciesCountsCache[species.id] = (this.speciesCountsCache[species.id] ?? 0) + 1;
    this.livingAgentsCache += 1;

    if (this.births % 24 === 0) {
      const dominantTrait = this.getDominantTrait(childGenome);
      this.pushEvent({
        type: "birth",
        headline: `${species.label} 扩张`,
        detail: `${species.label} 已进入第 ${agent.generation + 1} 代，最新后代更偏向 ${traitLabels[dominantTrait]}。`,
        emphasis: context.dominancePressure > 0.7 ? "warning" : "info",
      });
    }
  }

  private checkMortality(agent: MutableAgent, profile: AgentProfile): void {
    if (agent.age >= profile.maxAge || agent.energy <= 0 || agent.hp <= 0) {
      this.killAgent(agent, "exhaustion");
    }
  }

  private killAgent(agent: MutableAgent, reason: "predation" | "exhaustion"): void {
    if (!agent.alive) {
      return;
    }

    const index = indexOfCell(agent.x, agent.y, this.width);
    this.occupancy[index] = 0;
    this.resources[index] = clamp((this.resources[index] ?? 0) + (reason === "predation" ? 16 : 8), 0, 255);
    agent.alive = false;
    this.deaths += 1;
    this.speciesCountsCache[agent.speciesId] = Math.max(0, (this.speciesCountsCache[agent.speciesId] ?? 1) - 1);
    this.livingAgentsCache = Math.max(0, this.livingAgentsCache - 1);

    if (!this.agents.some((candidate) => candidate.alive && candidate.speciesId === agent.speciesId)) {
      const speciesLabel = this.speciesMap.get(agent.speciesId)?.label ?? agent.speciesId;
      this.pushEvent({
        type: "extinction",
        headline: `${speciesLabel} 归零`,
        detail: `${speciesLabel} 已在当前世界完全消失，食物链结构正在重组。`,
        emphasis: "critical",
      });
    }
  }

  private regrowResources(): void {
    const climatePulse = Math.sin(this.tickCount * this.config.climateDrift * 0.1) * 0.08;

    for (let index = 0; index < this.resources.length; index += 1) {
      const terrain = codeToTerrain[this.terrain[index] ?? terrainCodes.soil] ?? "soil";
      const fertility = this.fertility[index] ?? 0;

      if (terrain !== "water" && terrain !== "rock") {
        const growthBoost = terrain === "forest" ? 1.4 : terrain === "ash" ? 0.55 : 1;
        const delta = fertility * this.config.resourceRegrowth * 12 * (1 + climatePulse) * growthBoost;
        this.resources[index] = clamp((this.resources[index] ?? 0) + delta, 0, 255);
      }

      this.hazard[index] = clamp((this.hazard[index] ?? 0) * 0.96, 0, 255);
    }
  }

  private triggerSystemEvent(type: SystemEventType): void {
    const centerX = this.rng.int(this.width);
    const centerY = this.rng.int(this.height);
    const radius = Math.max(6, Math.floor(Math.min(this.width, this.height) * 0.12));

    for (let y = Math.max(0, centerY - radius); y < Math.min(this.height, centerY + radius); y += 1) {
      for (let x = Math.max(0, centerX - radius); x < Math.min(this.width, centerX + radius); x += 1) {
        const index = indexOfCell(x, y, this.width);
        const distance = Math.sqrt(distanceSquared(centerX, centerY, x, y));
        if (distance > radius) {
          continue;
        }

        switch (type) {
          case "bloom":
            this.resources[index] = clamp((this.resources[index] ?? 0) + 65 - distance * 2, 0, 255);
            this.fertility[index] = clamp((this.fertility[index] ?? 0) + 0.08, 0, 1);
            if (this.terrain[index] === terrainCodes.ash) {
              this.terrain[index] = terrainCodes.soil;
            }
            break;
          case "drought":
            this.resources[index] = clamp((this.resources[index] ?? 0) - 70 + distance * 1.2, 0, 255);
            this.fertility[index] = clamp((this.fertility[index] ?? 0) - 0.1, 0, 1);
            if (this.terrain[index] === terrainCodes.forest && this.rng.next() < 0.2) {
              this.terrain[index] = terrainCodes.ash;
            }
            break;
          case "wildfire":
            this.resources[index] = clamp((this.resources[index] ?? 0) - 90, 0, 255);
            this.hazard[index] = clamp((this.hazard[index] ?? 0) + 120 - distance * 3, 0, 255);
            if (this.rng.next() < 0.3) {
              this.terrain[index] = terrainCodes.ash;
            }
            break;
          case "storm":
            this.hazard[index] = clamp((this.hazard[index] ?? 0) - 120, 0, 255);
            this.resources[index] = clamp((this.resources[index] ?? 0) + 28, 0, 255);
            break;
        }
      }
    }

    const label = eventLabels[type];
    this.pushEvent({
      type,
      headline: label.headline,
      detail: label.detail,
      emphasis: type === "wildfire" || type === "drought" ? "warning" : "info",
    });
  }

  private paintTerrain(x: number, y: number, radius: number, terrain: TerrainType): void {
    this.paintCircle(x, y, radius, (index) => {
      this.terrain[index] = terrainCodes[terrain];
      if (terrain === "water") {
        this.resources[index] = 0;
      }
      if (terrain === "forest") {
        this.fertility[index] = clamp((this.fertility[index] ?? 0) + 0.15, 0, 1);
      }
    });
  }

  private paintResources(x: number, y: number, radius: number, amount: number): void {
    this.paintCircle(x, y, radius, (index) => {
      this.resources[index] = clamp((this.resources[index] ?? 0) + amount, 0, 255);
    });
  }

  private paintCircle(x: number, y: number, radius: number, callback: (index: number) => void): void {
    const left = Math.max(0, x - radius);
    const right = Math.min(this.width - 1, x + radius);
    const top = Math.max(0, y - radius);
    const bottom = Math.min(this.height - 1, y + radius);

    for (let yy = top; yy <= bottom; yy += 1) {
      for (let xx = left; xx <= right; xx += 1) {
        if (distanceSquared(x, y, xx, yy) > radius * radius) {
          continue;
        }
        callback(indexOfCell(xx, yy, this.width));
      }
    }
  }

  private seedTerrain(): void {
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const index = indexOfCell(x, y, this.width);
        const heightNoise = hashNoise(x, y, this.config.seed);
        const fertilityNoise = hashNoise(x + 300, y - 200, this.config.seed + 7);

        let terrain: TerrainType = "soil";
        if (heightNoise < 0.08) {
          terrain = "water";
        } else if (heightNoise < 0.16) {
          terrain = "rock";
        } else if (heightNoise < 0.36) {
          terrain = "forest";
        }

        this.terrain[index] = terrainCodes[terrain];
        const seededFertility = clamp(
          fertilityNoise * (terrain === "forest" ? 1.2 : terrain === "rock" ? 0.2 : 0.9),
          0,
          1,
        );
        this.fertility[index] = seededFertility;
        this.resources[index] = terrain === "water" || terrain === "rock" ? 0 : seededFertility * 180;
      }
    }
  }

  private seedPopulation(): void {
    this.spawnSpecies("herbivore", 520);
    this.spawnSpecies("scavenger", 96);
    this.spawnSpecies("predator", 96);
  }

  private spawnSpecies(speciesId: string, count: number, centerX?: number, centerY?: number): void {
    const species = this.speciesMap.get(speciesId);
    if (!species) {
      throw new Error(`Unknown species: ${speciesId}`);
    }

    let spawned = 0;
    let attempts = 0;
    const clusteredSpawn = centerX !== undefined && centerY !== undefined;
    const localCenterX = centerX ?? this.rng.int(this.width);
    const localCenterY = centerY ?? this.rng.int(this.height);

    while (spawned < count && attempts < count * 24 && this.agents.length < this.config.maxAgents) {
      attempts += 1;
      const x = clusteredSpawn ? clamp(localCenterX + this.rng.int(17) - 8, 0, this.width - 1) : this.rng.int(this.width);
      const y = clusteredSpawn ? clamp(localCenterY + this.rng.int(17) - 8, 0, this.height - 1) : this.rng.int(this.height);
      const index = indexOfCell(x, y, this.width);
      const terrain = codeToTerrain[this.terrain[index] ?? terrainCodes.soil] ?? "soil";
      if (this.occupancy[index] !== 0 || !this.isPassable(terrain, species)) {
        continue;
      }

      const genome = this.createInitialGenome(species);
      const profile = this.resolveGenomeProfile(species, genome);
      const initialEnergy = Math.min(profile.baseEnergy, profile.maxEnergy * 0.8);

      this.agents.push({
        id: this.nextAgentId++,
        speciesId,
        x,
        y,
        age: 0,
        generation: 0,
        energy: initialEnergy,
        hp: initialEnergy,
        mode: "wandering",
        direction: 0,
        genome,
        alive: true,
      });
      this.occupancy[index] = this.agents.length;
      this.speciesCountsCache[speciesId] = (this.speciesCountsCache[speciesId] ?? 0) + 1;
      this.livingAgentsCache += 1;
      spawned += 1;
    }
  }

  private refreshPopulationCache(): void {
    for (const species of this.config.species) {
      this.speciesCountsCache[species.id] = 0;
    }
    this.livingAgentsCache = 0;

    for (const agent of this.agents) {
      if (!agent.alive) {
        continue;
      }

      this.speciesCountsCache[agent.speciesId] = (this.speciesCountsCache[agent.speciesId] ?? 0) + 1;
      this.livingAgentsCache += 1;
    }
  }

  private resolveAgentProfile(agent: MutableAgent, species: SpeciesTemplate): AgentProfile {
    return this.resolveGenomeProfile(species, agent.genome);
  }

  private resolveGenomeProfile(species: SpeciesTemplate, genome: AgentGenome): AgentProfile {
    const maxEnergy = species.maxEnergy * (0.88 + genome.resilience * 0.14 + genome.thrift * 0.04);
    const baseEnergyFactor =
      species.diet === "meat"
        ? 1 + genome.resilience * 0.03 - genome.thrift * 0.08 - genome.ferocity * 0.02
        : 1.01 + genome.resilience * 0.03 - genome.thrift * 0.04;
    const baseEnergy = Math.min(
      maxEnergy * 0.82,
      species.baseEnergy * baseEnergyFactor,
    );
    const reproductionThresholdFactor =
      species.diet === "meat"
        ? 1.14 - genome.fertility * 0.16 + genome.resilience * 0.02 - genome.thrift * 0.12 - genome.ferocity * 0.04
        : 1.16 - genome.fertility * 0.16 + genome.resilience * 0.02 - genome.thrift * 0.06;
    const reproductionCostFactor =
      species.diet === "meat"
        ? 1.06 - genome.fertility * 0.12 + genome.resilience * 0.04 - genome.thrift * 0.08
        : 1.1 - genome.fertility * 0.12 + genome.resilience * 0.04 - genome.thrift * 0.02;
    const idleMetabolismFactor =
      species.diet === "meat"
        ? 1.1 - genome.efficiency * 0.14 - genome.thrift * 0.12
        : 1.14 - genome.efficiency * 0.14 - genome.thrift * 0.06;
    const moveMetabolismFactor =
      species.diet === "meat"
        ? 1.12 - genome.efficiency * 0.08 - genome.mobility * 0.08 - genome.thrift * 0.1 - genome.ferocity * 0.04
        : 1.2 - genome.efficiency * 0.08 - genome.mobility * 0.1 - genome.thrift * 0.06;

    return {
      maxAge: Math.round(species.maxAge * (0.86 + genome.resilience * 0.16 + genome.thrift * 0.04)),
      baseEnergy,
      maxEnergy,
      perception: clamp(Math.round(species.perception * (0.8 + genome.instinct * 0.24 + genome.thrift * 0.02)), 1, 8),
      reproductionThreshold: species.reproductionThreshold * reproductionThresholdFactor,
      reproductionCost: species.reproductionCost * reproductionCostFactor,
      attack: species.attack * (0.8 + genome.instinct * 0.1 + genome.mobility * 0.04 + genome.ferocity * 0.12),
      defense: species.defense * (0.84 + genome.resilience * 0.14 + genome.thrift * 0.06),
      aggression: clamp(species.aggression * (0.84 + genome.instinct * 0.14 + genome.ferocity * 0.08), 0, 1),
      cohesion: clamp(species.cohesion * (0.88 + genome.fertility * 0.08 + genome.thrift * 0.04), 0, 1),
      idleMetabolism: Math.max(0.2, species.idleMetabolism * idleMetabolismFactor),
      moveMetabolism: Math.max(0.3, species.moveMetabolism * moveMetabolismFactor),
      fertilityBias: clamp(species.fertilityBias * (0.88 + genome.efficiency * 0.12 + genome.thrift * 0.04), 0, 2),
      biteSize:
        (species.diet === "omnivore" ? 10 : 20) *
        (species.diet === "omnivore"
          ? 0.88 + genome.efficiency * 0.1 + genome.instinct * 0.04
          : 0.86 + genome.efficiency * 0.12 + genome.instinct * 0.04),
      feedGainMultiplier:
        (species.diet === "omnivore" ? 0.72 : 0.9) *
        (species.diet === "meat"
          ? 0.82 + genome.efficiency * 0.12 + genome.thrift * 0.04 + genome.ferocity * 0.12
          : 0.86 + genome.efficiency * 0.12 + genome.thrift * 0.04),
      hazardMultiplier: clamp(1.18 - genome.resilience * 0.14 - genome.thrift * 0.06, 0.74, 1.08),
      killRewardMultiplier:
        species.diet === "meat"
          ? clamp(0.78 + genome.efficiency * 0.1 + genome.ferocity * 0.18 + genome.thrift * 0.04, 0.82, 1.26)
          : clamp(0.82 + genome.efficiency * 0.08 + genome.ferocity * 0.12, 0.82, 1.18),
      conserveThreshold: clamp(0.58 + genome.thrift * 0.16 + genome.resilience * 0.04, 0.52, 0.84),
    };
  }

  private createInitialGenome(species: SpeciesTemplate): AgentGenome {
    const baseline =
      species.diet === "meat"
        ? { fertility: 0.95, efficiency: 1, resilience: 1.04, instinct: 1.04, mobility: 1.01, thrift: 1.08, ferocity: 1.12 }
        : species.diet === "omnivore"
          ? { fertility: 1, efficiency: 1.03, resilience: 1, instinct: 1.03, mobility: 1.02, thrift: 1, ferocity: 1 }
          : { fertility: 1.05, efficiency: 1.04, resilience: 0.98, instinct: 0.98, mobility: 1, thrift: 0.98, ferocity: 0.92 };

    return {
      fertility: this.clampGenomeTrait(baseline.fertility + this.rng.range(-0.06, 0.06)),
      efficiency: this.clampGenomeTrait(baseline.efficiency + this.rng.range(-0.06, 0.06)),
      resilience: this.clampGenomeTrait(baseline.resilience + this.rng.range(-0.06, 0.06)),
      instinct: this.clampGenomeTrait(baseline.instinct + this.rng.range(-0.06, 0.06)),
      mobility: this.clampGenomeTrait(baseline.mobility + this.rng.range(-0.06, 0.06)),
      thrift: this.clampGenomeTrait(baseline.thrift + this.rng.range(-0.06, 0.06)),
      ferocity: this.clampGenomeTrait(baseline.ferocity + this.rng.range(-0.06, 0.06)),
    };
  }

  private mutateGenome(parent: MutableAgent, species: SpeciesTemplate, context: ReproductionContext): AgentGenome {
    const parentProfile = this.resolveAgentProfile(parent, species);
    const reservePressure = clamp(1 - parent.energy / Math.max(1, parentProfile.baseEnergy), 0, 1.4);
    const preyScarcity = species.diet === "meat" ? clamp(1 - context.nearbyPrey / 3.2, 0, 1.4) : 0;
    const preyOpportunity = clamp(context.nearbyPrey / 4, 0, 1.4);
    const recoveryPressure = species.diet === "meat" ? context.recoveryPressure : 0;
    const mutationBlend = clamp(
      0.1 +
        context.resourcePressure * 0.14 +
        preyScarcity * 0.16 +
        recoveryPressure * 0.1 +
        context.dominancePressure * 0.14 +
        context.hazardPressure * 0.1 +
        reservePressure * 0.1 +
        context.crowdingPressure * 0.08,
      0.1,
      0.44,
    );
    const predatorPressure = clamp(context.nearbyPredators / 3, 0, 1.2);
    const recoverySkew = species.diet === "meat" && recoveryPressure > 0 ? this.rng.next() : 0;
    const target: AgentGenome = {
      fertility:
        1 +
        context.scarcityRelief * 0.06 -
        context.resourcePressure * 0.1 -
        context.crowdingPressure * 0.12 -
        context.dominancePressure * 0.16 -
        reservePressure * 0.08,
      efficiency: 1 + context.resourcePressure * 0.16 + reservePressure * 0.12 + context.hazardPressure * 0.04,
      resilience: 1 + predatorPressure * 0.1 + context.hazardPressure * 0.16 + reservePressure * 0.08,
      instinct: 1 + predatorPressure * 0.08 + preyOpportunity * 0.08 + context.dominancePressure * 0.04,
      mobility: 1 + context.crowdingPressure * 0.1 + predatorPressure * 0.08 + context.dominancePressure * 0.05,
      thrift: 1 + context.resourcePressure * 0.14 + reservePressure * 0.16 + context.dominancePressure * 0.04,
      ferocity: 1 + preyOpportunity * 0.08 + predatorPressure * 0.02,
    };

    if (species.diet === "meat") {
      const encounterScarcity = clamp(preyScarcity - recoveryPressure * 0.45, 0, 1.4);
      target.fertility -= encounterScarcity * 0.1 + reservePressure * 0.08;
      target.fertility += recoveryPressure * 0.22;
      target.efficiency += encounterScarcity * 0.16 + reservePressure * 0.1 + recoveryPressure * 0.04;
      target.resilience += encounterScarcity * 0.1 + recoveryPressure * 0.04;
      target.instinct += preyOpportunity * 0.1 + encounterScarcity * 0.04 + recoveryPressure * 0.1;
      target.mobility += preyOpportunity * 0.04 - encounterScarcity * 0.04 + recoveryPressure * 0.18;
      target.thrift += encounterScarcity * 0.2 + reservePressure * 0.1 - recoveryPressure * 0.08;
      target.ferocity += preyOpportunity * 0.12 + encounterScarcity * 0.06 + context.dominancePressure * 0.04 + recoveryPressure * 0.12;

      if (recoveryPressure > 0.12) {
        if (recoverySkew < 0.5) {
          target.mobility += recoveryPressure * 0.12;
          target.instinct += recoveryPressure * 0.08;
          target.thrift -= recoveryPressure * 0.04;
        } else {
          target.fertility += recoveryPressure * 0.08;
          target.resilience += recoveryPressure * 0.08;
          target.thrift += recoveryPressure * 0.06;
        }
      }
    } else if (species.diet === "omnivore") {
      target.fertility -= context.resourcePressure * 0.08;
      target.efficiency += context.resourcePressure * 0.08;
      target.thrift += context.resourcePressure * 0.08 + reservePressure * 0.05;
      target.ferocity += preyOpportunity * 0.08;
    } else {
      target.fertility += context.scarcityRelief * 0.04;
      target.mobility += context.resourcePressure * 0.04;
      target.thrift += context.resourcePressure * 0.06;
      target.ferocity -= 0.08;
    }

    const childGenome = createZeroGenome();
    for (const trait of adaptiveTraitKeys) {
      const inherited = parent.genome[trait];
      const directed = inherited + (target[trait] - inherited) * mutationBlend;
      const noiseAmplitude = 0.02 + mutationBlend * 0.04 + recoveryPressure * 0.02;
      const noise = this.rng.range(-noiseAmplitude, noiseAmplitude);
      childGenome[trait] = this.clampGenomeTrait(directed + noise);
    }

    return childGenome;
  }

  private collectReproductionContext(agent: MutableAgent, species: SpeciesTemplate): ReproductionContext {
    const sameSpeciesNearby = this.countNearbyAgents(
      agent.x,
      agent.y,
      species.diet === "meat" ? 3 : 2,
      (candidate) => candidate.id !== agent.id && candidate.speciesId === species.id,
    );
    const nearbyPrey =
      species.diet === "meat" || species.diet === "omnivore"
        ? this.countNearbyAgents(
            agent.x,
            agent.y,
            3,
            (candidate) => candidate.id !== agent.id && this.canSpeciesHunt(species, candidate.speciesId),
          )
        : 0;
    const nearbyPredators = this.countNearbyAgents(agent.x, agent.y, 3, (candidate) => {
      if (candidate.id === agent.id || candidate.speciesId === species.id) {
        return false;
      }

      const candidateSpecies = this.speciesMap.get(candidate.speciesId);
      return candidateSpecies ? this.canSpeciesHunt(candidateSpecies, species.id) : false;
    });
    const localSupport = species.diet === "meat" ? 0 : this.sampleLocalResources(agent.x, agent.y, 2);
    const supportTarget = species.diet === "omnivore" ? 52 : 42;
    const balance = this.getPopulationBalance(species.id);
    const preyFieldOpportunity =
      species.diet === "meat" || species.diet === "omnivore" ? this.getPreyFieldOpportunity(species) : 0;
    const recoveryPressure =
      species.diet === "meat"
        ? clamp(balance.scarcityRelief * (0.45 + preyFieldOpportunity * 0.7), 0, 1.4)
        : 0;

    return {
      sameSpeciesNearby,
      nearbyPrey,
      nearbyPredators,
      localSupport,
      crowdingPressure: clamp(sameSpeciesNearby / (species.diet === "meat" ? 4 : 6), 0, 1.6),
      resourcePressure:
        species.diet === "meat"
          ? clamp(1 - nearbyPrey / 2.5, 0, 1.4)
          : clamp(1 - localSupport / supportTarget, 0, 1.4),
      dominancePressure: balance.dominancePressure,
      scarcityRelief: balance.scarcityRelief,
      preyFieldOpportunity,
      recoveryPressure,
      hazardPressure: clamp((this.hazard[indexOfCell(agent.x, agent.y, this.width)] ?? 0) / 120, 0, 1.4),
    };
  }

  private getPopulationBalance(speciesId: string): { dominancePressure: number; scarcityRelief: number } {
    const total = Math.max(1, this.livingAgentsCache);
    const activeSpecies = Object.values(this.speciesCountsCache).filter((count) => count > 0).length;
    const equilibriumShare = activeSpecies <= 0 ? 1 : 1 / activeSpecies;
    const ratio = (this.speciesCountsCache[speciesId] ?? 0) / total;

    return {
      dominancePressure:
        ratio <= equilibriumShare ? 0 : clamp((ratio - equilibriumShare) / Math.max(0.08, 1 - equilibriumShare), 0, 1.2),
      scarcityRelief:
        ratio >= equilibriumShare || equilibriumShare === 0 ? 0 : clamp((equilibriumShare - ratio) / equilibriumShare, 0, 1.2),
    };
  }

  private getPreyFieldOpportunity(species: SpeciesTemplate): number {
    if (species.diet !== "meat" && species.diet !== "omnivore") {
      return 0;
    }

    let huntablePopulation = 0;
    for (const prey of this.config.species) {
      if (this.canSpeciesHunt(species, prey.id)) {
        huntablePopulation += this.speciesCountsCache[prey.id] ?? 0;
      }
    }

    const predators = Math.max(1, this.speciesCountsCache[species.id] ?? 0);
    return clamp(huntablePopulation / predators / (species.diet === "meat" ? 4.5 : 6), 0, 1.4);
  }

  private clampGenomeTrait(value: number): number {
    return Number(clamp(value, 0.72, 1.35).toFixed(3));
  }

  private syncOccupancy(): void {
    this.occupancy.fill(0);
    for (let index = 0; index < this.agents.length; index += 1) {
      const agent = this.agents[index];
      if (!agent || !agent.alive) {
        continue;
      }
      this.occupancy[indexOfCell(agent.x, agent.y, this.width)] = index + 1;
    }
  }

  private countNearbyAgents(
    x: number,
    y: number,
    radius: number,
    predicate: (agent: MutableAgent) => boolean,
  ): number {
    let count = 0;

    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }

        const nextX = x + dx;
        const nextY = y + dy;
        if (nextX < 0 || nextY < 0 || nextX >= this.width || nextY >= this.height) {
          continue;
        }

        const occupied = this.occupancy[indexOfCell(nextX, nextY, this.width)] ?? 0;
        if (occupied === 0) {
          continue;
        }

        const agent = this.agents[occupied - 1];
        if (!agent || !agent.alive || !predicate(agent)) {
          continue;
        }

        count += 1;
      }
    }

    return count;
  }

  private sampleLocalResources(x: number, y: number, radius: number): number {
    let totalResources = 0;
    let cells = 0;

    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const nextX = x + dx;
        const nextY = y + dy;
        if (nextX < 0 || nextY < 0 || nextX >= this.width || nextY >= this.height) {
          continue;
        }

        totalResources += this.resources[indexOfCell(nextX, nextY, this.width)] ?? 0;
        cells += 1;
      }
    }

    return cells === 0 ? 0 : Number((totalResources / cells).toFixed(2));
  }

  private canSpeciesHunt(species: SpeciesTemplate, preySpeciesId: string): boolean {
    const preySpecies = this.speciesMap.get(preySpeciesId);
    if (!preySpecies || preySpecies.id === species.id) {
      return false;
    }

    return preySpecies.defense < species.attack * 1.35;
  }

  private collectNeighborCells(x: number, y: number): Array<{ x: number; y: number }> {
    const cells: Array<{ x: number; y: number }> = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const nextX = x + dx;
        const nextY = y + dy;
        if (nextX < 0 || nextY < 0 || nextX >= this.width || nextY >= this.height) {
          continue;
        }
        cells.push({ x: nextX, y: nextY });
      }
    }

    for (let index = cells.length - 1; index > 0; index -= 1) {
      const swapIndex = this.rng.int(index + 1);
      [cells[index], cells[swapIndex]] = [cells[swapIndex]!, cells[index]!];
    }

    return cells;
  }

  private isAdjacent(ax: number, ay: number, bx: number, by: number): boolean {
    return Math.abs(ax - bx) <= 1 && Math.abs(ay - by) <= 1;
  }

  private stepToward(ax: number, ay: number, bx: number, by: number): { x: number; y: number } {
    return {
      x: clamp(ax + Math.sign(bx - ax), 0, this.width - 1),
      y: clamp(ay + Math.sign(by - ay), 0, this.height - 1),
    };
  }

  private stepAway(ax: number, ay: number, bx: number, by: number): { x: number; y: number } {
    return {
      x: clamp(ax - Math.sign(bx - ax), 0, this.width - 1),
      y: clamp(ay - Math.sign(by - ay), 0, this.height - 1),
    };
  }

  private isPassable(terrain: TerrainType, species: SpeciesTemplate): boolean {
    if (terrain === "water" || terrain === "rock") {
      return false;
    }

    if (species.preferredTerrain.includes(terrain)) {
      return true;
    }

    return terrain === "soil" || terrain === "ash";
  }

  private accumulateEvolution(accumulator: EvolutionAccumulator, agent: MutableAgent): void {
    accumulator.population += 1;
    accumulator.generationSum += agent.generation;

    for (const trait of adaptiveTraitKeys) {
      const value = agent.genome[trait];
      accumulator.traitSums[trait] += value;
      accumulator.traitSquares[trait] += value * value;
    }
  }

  private finalizeSpeciesEvolution(speciesId: string, accumulator: EvolutionAccumulator): SpeciesEvolutionStats {
    return {
      speciesId,
      population: accumulator.population,
      avgGeneration:
        accumulator.population === 0 ? 0 : Number((accumulator.generationSum / accumulator.population).toFixed(1)),
      adaptiveDiversity: this.finalizeAdaptiveDiversity(accumulator),
      avgGenome: this.finalizeAverageGenome(accumulator),
    };
  }

  private finalizeAverageGenome(accumulator: EvolutionAccumulator): AgentGenome {
    if (accumulator.population === 0) {
      return createZeroGenome();
    }

    const avgGenome = createZeroGenome();
    for (const trait of adaptiveTraitKeys) {
      avgGenome[trait] = Number((accumulator.traitSums[trait] / accumulator.population).toFixed(2));
    }

    return avgGenome;
  }

  private finalizeAdaptiveDiversity(accumulator: EvolutionAccumulator): number {
    if (accumulator.population === 0) {
      return 0;
    }

    let spread = 0;
    for (const trait of adaptiveTraitKeys) {
      const mean = accumulator.traitSums[trait] / accumulator.population;
      const variance = Math.max(0, accumulator.traitSquares[trait] / accumulator.population - mean * mean);
      spread += Math.sqrt(variance);
    }

    return Number((spread / adaptiveTraitKeys.length).toFixed(2));
  }

  private roundGenome(genome: AgentGenome): AgentGenome {
    return {
      fertility: Number(genome.fertility.toFixed(2)),
      efficiency: Number(genome.efficiency.toFixed(2)),
      resilience: Number(genome.resilience.toFixed(2)),
      instinct: Number(genome.instinct.toFixed(2)),
      mobility: Number(genome.mobility.toFixed(2)),
      thrift: Number(genome.thrift.toFixed(2)),
      ferocity: Number(genome.ferocity.toFixed(2)),
    };
  }

  private getDominantTrait(genome: AgentGenome): keyof AgentGenome {
    let dominantTrait: keyof AgentGenome = adaptiveTraitKeys[0];
    let dominantValue = genome[dominantTrait];

    for (const trait of adaptiveTraitKeys) {
      if (genome[trait] > dominantValue) {
        dominantTrait = trait;
        dominantValue = genome[trait];
      }
    }

    return dominantTrait;
  }

  private logEvolutionPulse(stats: WorldStats): void {
    const leadSpecies = [...stats.evolution.species].sort((left, right) => right.population - left.population)[0];
    if (!leadSpecies) {
      return;
    }

    const speciesLabel = this.speciesMap.get(leadSpecies.speciesId)?.label ?? leadSpecies.speciesId;
    const dominantTrait = this.getDominantTrait(leadSpecies.avgGenome);
    const dominanceRatio = this.computeDominanceRatio(stats.speciesCounts);

    this.pushEvent({
      type: "adaptation",
      headline: "谱系适应脉冲",
      detail: `${speciesLabel} 平均已演化到第 ${leadSpecies.avgGeneration} 代，当前主导方向为 ${traitLabels[dominantTrait]}，全局适应多样性 ${stats.evolution.adaptiveDiversity.toFixed(2)}。`,
      emphasis: stats.evolution.adaptiveDiversity < 0.05 && dominanceRatio > 0.88 ? "warning" : "info",
    });
  }

  private pushEvent(event: Omit<SimEvent, "id" | "tick">): void {
    const emittedEvent = {
      ...event,
      id: `${event.type}-${this.tickCount}-${this.recentEvents.length}`,
      tick: this.tickCount,
    } satisfies SimEvent;

    this.recentEvents = [emittedEvent, ...this.recentEvents].slice(0, 12);
    this.emitLogEvent({
      source: "sim",
      category:
        event.type === "birth" || event.type === "extinction" || event.type === "collapse" || event.type === "adaptation"
          ? "population"
          : "environment",
      type: `sim.${event.type}`,
      level: event.emphasis,
      message: event.headline,
      detail: event.detail,
      refs: {
        eventIds: [emittedEvent.id],
        snapshotTick: emittedEvent.tick,
      },
      metrics: this.buildLogMetrics(),
    });
  }

  private logWorldMetrics(): void {
    const metrics = this.buildLogMetrics();
    const level =
      (metrics.dominanceRatio ?? 0) > 0.88 || (metrics.avgEnergy ?? 0) < 34
        ? "warning"
        : (metrics.adaptiveDiversity ?? 0) < 0.05 && (metrics.dominanceRatio ?? 0) > 0.84
          ? "warning"
        : (metrics.biodiversity ?? 0) < 0.28
          ? "warning"
          : "info";

    this.emitLogEvent({
      source: "sim",
      category: "world",
      type: "world.metrics",
      level,
      message: "世界指标采样",
      detail: `记录 T${this.tickCount} 的生态状态，用于后续诊断和迭代比较。`,
      metrics,
      refs: {
        snapshotTick: this.tickCount,
      },
    });
  }

  private buildLogMetrics(stats: WorldStats = this.computeStats()): WorldLogMetrics {
    const biodiversity = this.computeBiodiversity(stats.speciesCounts);
    const dominantSpeciesId = this.getDominantSpeciesId(stats.speciesCounts);
    const dominanceRatio = this.computeDominanceRatio(stats.speciesCounts);
    const avgResourcesPerCell = Number((stats.totalResources / (this.width * this.height)).toFixed(2));
    const mortalityRatio = Number((stats.deaths / Math.max(1, stats.births)).toFixed(2));

    return {
      ...stats,
      biodiversity,
      dominantSpeciesId,
      dominanceRatio,
      avgResourcesPerCell,
      adaptiveDiversity: stats.evolution.adaptiveDiversity,
      avgGeneration: stats.evolution.avgGeneration,
      resourcePressure: Number((1 - Math.min(avgResourcesPerCell / 6, 1)).toFixed(2)),
      mortalityRatio,
    };
  }

  private computeBiodiversity(speciesCounts: Record<string, number>): number {
    const total = Object.values(speciesCounts).reduce((sum, count) => sum + count, 0);
    const active = Object.values(speciesCounts).filter((count) => count > 0);

    if (total === 0 || active.length <= 1) {
      return total === 0 ? 0 : 0.12;
    }

    let entropy = 0;
    for (const count of active) {
      const ratio = count / total;
      entropy -= ratio * Math.log(ratio);
    }

    return Number((entropy / Math.log(active.length)).toFixed(2));
  }

  private getDominantSpeciesId(speciesCounts: Record<string, number>): string | null {
    let dominantSpeciesId: string | null = null;
    let dominantCount = 0;

    for (const [speciesId, count] of Object.entries(speciesCounts)) {
      if (count > dominantCount) {
        dominantCount = count;
        dominantSpeciesId = speciesId;
      }
    }

    return dominantSpeciesId;
  }

  private computeDominanceRatio(speciesCounts: Record<string, number>): number {
    const total = Object.values(speciesCounts).reduce((sum, count) => sum + count, 0);
    if (total === 0) {
      return 0;
    }

    const dominantCount = Math.max(...Object.values(speciesCounts), 0);
    return Number((dominantCount / total).toFixed(2));
  }

  private emitLogEvent(event: Omit<WorldLogEvent, "id" | "timestamp" | "worldId" | "runId" | "tick"> & { tick?: number }): void {
    this.onLogEvent?.({
      ...event,
      id: createId(`${event.source}-${event.type}-${this.logSequence++}`, this.tickCount + this.nextAgentId),
      timestamp: new Date().toISOString(),
      worldId: this.config.id,
      runId: this.runId,
      tick: event.tick ?? this.tickCount,
    });
  }
}

export function terrainCodeToColor(code: number): string {
  switch (code) {
    case 1:
      return "#18324d";
    case 2:
      return "#163d2f";
    case 3:
      return "#4e5056";
    case 4:
      return "#4b3a2f";
    default:
      return "#1d2226";
  }
}
