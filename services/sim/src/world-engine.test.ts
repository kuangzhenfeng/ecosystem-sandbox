import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultWorldConfig } from "@sandbox/shared";
import { WorldEngine } from "./world-engine.js";

function neutralGenome() {
  return {
    fertility: 1,
    efficiency: 1,
    resilience: 1,
    instinct: 1,
    mobility: 1,
    thrift: 1,
    ferocity: 1,
  };
}

test("world engine is deterministic for the same seed", () => {
  const config = createDefaultWorldConfig("deterministic", 99);
  const left = new WorldEngine(config);
  const right = new WorldEngine(config);

  for (let index = 0; index < 24; index += 1) {
    left.tickFrame();
    right.tickFrame();
  }

  assert.deepEqual(left.buildSnapshot({ includeGrid: true }), right.buildSnapshot({ includeGrid: true }));
});

test("spawn command grows the population", () => {
  const engine = new WorldEngine(createDefaultWorldConfig("spawn-check", 21));
  const before = engine.buildSnapshot().stats.livingAgents;

  engine.applyCommand({
    type: "spawn-species",
    speciesId: "herbivore",
    count: 25,
    x: 24,
    y: 24,
  });

  const after = engine.buildSnapshot().stats.livingAgents;
  assert.equal(after >= before + 1, true);
});

test("set-speed command accepts 20x", () => {
  const engine = new WorldEngine(createDefaultWorldConfig("speed-check", 31));

  engine.applyCommand({
    type: "set-speed",
    multiplier: 20,
  });

  const snapshot = engine.buildSnapshot();
  assert.equal(snapshot.stats.speedMultiplier, 20);
});

test("wildfire event injects hazard into the grid", () => {
  const engine = new WorldEngine(createDefaultWorldConfig("wildfire-check", 11));
  const before = engine.buildSnapshot({ includeGrid: true }).grid;
  engine.applyCommand({ type: "trigger-event", eventType: "wildfire" });
  const after = engine.buildSnapshot({ includeGrid: true }).grid;

  assert.ok(before);
  assert.ok(after);
  const beforeHazard = before.hazard.reduce((sum, value) => sum + value, 0);
  const afterHazard = after.hazard.reduce((sum, value) => sum + value, 0);
  assert.equal(afterHazard > beforeHazard, true);
});

test("crowded herbivore cluster stops reproducing", () => {
  const config = createDefaultWorldConfig("herbivore-crowding", 7);
  const engine = new WorldEngine(config) as any;
  const herbivore = config.species.find((species) => species.id === "herbivore");

  assert.ok(herbivore);

  engine.agents = [];
  engine.occupancy.fill(0);
  engine.births = 0;

  const center = { x: 20, y: 20 };
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const index = (center.y + dy) * config.width + center.x + dx;
      engine.resources[index] = 255;
    }
  }

  engine.agents = [
    {
      id: 1,
      speciesId: "herbivore",
      x: center.x,
      y: center.y,
      age: 120,
      generation: 0,
      energy: herbivore.maxEnergy,
      hp: herbivore.maxEnergy,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 2,
      speciesId: "herbivore",
      x: 18,
      y: 20,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 3,
      speciesId: "herbivore",
      x: 22,
      y: 20,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 4,
      speciesId: "herbivore",
      x: 20,
      y: 18,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 5,
      speciesId: "herbivore",
      x: 20,
      y: 22,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 6,
      speciesId: "herbivore",
      x: 18,
      y: 18,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 7,
      speciesId: "herbivore",
      x: 22,
      y: 22,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
  ];
  engine.syncOccupancy();
  engine.refreshPopulationCache();
  const profile = engine.resolveAgentProfile(engine.agents[0], herbivore);

  engine.tryReproduce(engine.agents[0], herbivore, profile);

  assert.equal(engine.births, 0);
  assert.equal(engine.agents.length, 7);
});

test("herbivore can still reproduce when local density is low", () => {
  const config = createDefaultWorldConfig("herbivore-reproduction", 8);
  const engine = new WorldEngine(config) as any;
  const herbivore = config.species.find((species) => species.id === "herbivore");

  assert.ok(herbivore);

  engine.agents = [];
  engine.occupancy.fill(0);
  engine.births = 0;

  const center = { x: 30, y: 30 };
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const index = (center.y + dy) * config.width + center.x + dx;
      engine.resources[index] = 255;
    }
  }

  engine.agents = [
    {
      id: 1,
      speciesId: "herbivore",
      x: center.x,
      y: center.y,
      age: 120,
      generation: 0,
      energy: herbivore.maxEnergy,
      hp: herbivore.maxEnergy,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 2,
      speciesId: "herbivore",
      x: 28,
      y: 30,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
    {
      id: 3,
      speciesId: "herbivore",
      x: 30,
      y: 28,
      age: 80,
      generation: 0,
      energy: 100,
      hp: 100,
      mode: "resting",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
  ];
  engine.syncOccupancy();
  engine.refreshPopulationCache();
  const profile = engine.resolveAgentProfile(engine.agents[0], herbivore);

  engine.tryReproduce(engine.agents[0], herbivore, profile);

  assert.equal(engine.births, 1);
  assert.equal(engine.agents.length, 4);
});

test("offspring inherits lineage and mutates genome under pressure", () => {
  const config = createDefaultWorldConfig("evolution-lineage", 13);
  const engine = new WorldEngine(config) as any;
  const herbivore = config.species.find((species) => species.id === "herbivore");

  assert.ok(herbivore);

  engine.agents = [];
  engine.occupancy.fill(0);
  engine.births = 0;

  const center = { x: 40, y: 40 };
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const index = (center.y + dy) * config.width + center.x + dx;
      engine.resources[index] = 220;
      engine.hazard[index] = 24;
    }
  }

  engine.agents = [
    {
      id: 1,
      speciesId: "herbivore",
      x: center.x,
      y: center.y,
      age: 140,
      generation: 3,
      energy: 160,
      hp: 120,
      mode: "resting",
      direction: 0,
      genome: {
        fertility: 1.08,
        efficiency: 0.96,
        resilience: 1.02,
        instinct: 0.97,
        mobility: 1.04,
        thrift: 1.03,
        ferocity: 0.94,
      },
      alive: true,
    },
    {
      id: 2,
      speciesId: "scavenger",
      x: 43,
      y: 40,
      age: 80,
      generation: 1,
      energy: 100,
      hp: 100,
      mode: "wandering",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    },
  ];
  engine.syncOccupancy();
  engine.refreshPopulationCache();

  const profile = engine.resolveAgentProfile(engine.agents[0], herbivore);
  engine.tryReproduce(engine.agents[0], herbivore, profile);

  assert.equal(engine.births, 1);
  assert.equal(engine.agents.length, 3);

  const child = engine.agents[2];
  assert.equal(child.generation, 4);
  assert.equal(child.speciesId, "herbivore");
  assert.notDeepEqual(child.genome, engine.agents[0].genome);
  const traitKeys = ["fertility", "efficiency", "resilience", "instinct", "mobility", "thrift", "ferocity"] as const;
  assert.equal(
    traitKeys.some((trait) => child.genome[trait] !== engine.agents[0].genome[trait]),
    true,
  );
});

test("rare predator lineage shifts back toward recovery when prey field stays rich", () => {
  const config = createDefaultWorldConfig("predator-recovery", 17);
  const engine = new WorldEngine(config) as any;
  const predator = config.species.find((species) => species.id === "predator");
  const herbivore = config.species.find((species) => species.id === "herbivore");

  assert.ok(predator);
  assert.ok(herbivore);

  engine.agents = [];
  engine.occupancy.fill(0);
  engine.births = 0;

  engine.agents.push({
    id: 1,
    speciesId: "predator",
    x: 20,
    y: 20,
    age: 120,
    generation: 8,
    energy: 152,
    hp: 132,
    mode: "resting",
    direction: 0,
    genome: {
      fertility: 0.82,
      efficiency: 1.08,
      resilience: 1.06,
      instinct: 1.04,
      mobility: 0.9,
      thrift: 1.2,
      ferocity: 1.12,
    },
    alive: true,
  });

  const herbivorePositions = [
    [60, 20],
    [68, 24],
    [76, 28],
    [84, 32],
    [92, 36],
    [100, 40],
    [108, 44],
    [116, 48],
    [124, 52],
    [132, 56],
    [140, 60],
    [148, 64],
  ];

  for (const [index, [x, y]] of herbivorePositions.entries()) {
    engine.agents.push({
      id: index + 2,
      speciesId: "herbivore",
      x,
      y,
      age: 60,
      generation: 2,
      energy: 92,
      hp: 92,
      mode: "foraging",
      direction: 0,
      genome: neutralGenome(),
      alive: true,
    });
  }

  engine.syncOccupancy();
  engine.refreshPopulationCache();

  const profile = engine.resolveAgentProfile(engine.agents[0], predator);
  const context = engine.collectReproductionContext(engine.agents[0], predator);

  assert.equal(context.nearbyPrey, 0);
  assert.ok(context.preyFieldOpportunity >= 1);
  assert.ok(context.recoveryPressure >= 0.8);

  engine.tryReproduce(engine.agents[0], predator, profile);

  assert.equal(engine.births, 1);
  const child = engine.agents.at(-1);
  assert.ok(child);
  assert.equal(child.speciesId, "predator");
  assert.equal(child.generation, 9);
  assert.ok(child.genome.fertility > engine.agents[0].genome.fertility);
  assert.ok(child.genome.mobility >= engine.agents[0].genome.mobility);
});

test("predator lineage survives the old early-extinction window under default evolution", () => {
  const engine = new WorldEngine(createDefaultWorldConfig("predator-lineage", 42));

  engine.applyCommand({
    type: "set-speed",
    multiplier: 20,
  });

  while (engine.getTick() < 5000) {
    engine.tickFrame();
  }

  const snapshot = engine.buildSnapshot({ includeGrid: false });
  assert.ok((snapshot.stats.speciesCounts.predator ?? 0) > 0);
  assert.ok(snapshot.stats.evolution.species.find((entry) => entry.speciesId === "predator")?.avgGeneration ?? 0 >= 1);
});
