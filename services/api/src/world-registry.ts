import { performance } from "node:perf_hooks";
import { WebSocket } from "ws";
import {
  createDefaultWorldConfig,
  createId,
  worldCommandSchema,
  worldConfigSchema,
  type WorldAnalysisReport,
  type WorldCommand,
  type WorldLogEvent,
  type WorldLogMetrics,
  type WorldSnapshot,
  type WorldStats,
  type WorldStreamMessage,
  type WorldSummary,
} from "@sandbox/shared";
import { WorldEngine } from "@sandbox/sim";
import { WorldTelemetryStore } from "./telemetry-store.js";
import { analyzeWorldTelemetry } from "./world-analysis.js";

interface RuntimeState {
  engine: WorldEngine;
  sockets: Set<WebSocket>;
  replays: WorldSnapshot[];
  telemetry: WorldTelemetryStore;
  runId: string;
  timer?: NodeJS.Timeout;
}

interface CreateWorldInput {
  id?: string;
  name?: string;
  description?: string;
  seed?: number;
}

export class WorldRegistry {
  private readonly runtimes = new Map<string, RuntimeState>();

  constructor() {
    const world = this.createWorld({
      id: "public-world",
      name: "伊甸协议",
      description: "一个非商业化的公共像素生态世界，种群会在实时竞争、适应与崩塌中持续演化。",
      seed: 42,
    });
    this.publishWorld(world.id);
  }

  listWorlds(): WorldSummary[] {
    return [...this.runtimes.values()].map(({ engine }) => engine.getSummary());
  }

  createWorld(input: CreateWorldInput): WorldSummary {
    const seed = input.seed ?? Math.floor(Math.random() * 10_000);
    const config = createDefaultWorldConfig(input.id ?? `world-${seed}`, seed);
    const worldConfig = worldConfigSchema.parse({
      ...config,
      name: input.name ?? config.name,
      description: input.description ?? config.description,
    });
    const runId = createId("run", seed);
    const telemetry = new WorldTelemetryStore(worldConfig.id, runId);
    let runtimeRef: RuntimeState | undefined;

    const runtime: RuntimeState = {
      engine: new WorldEngine(worldConfig, {
        runId,
        onLogEvent: (event) => {
          telemetry.appendEvent(event);
          if (runtimeRef) {
            this.broadcastRuntimeMessage(runtimeRef, {
              type: "telemetry",
              payload: event,
            });
          }
        },
      }),
      sockets: new Set(),
      replays: [],
      telemetry,
      runId,
    };
    runtimeRef = runtime;

    const initialSnapshot = runtime.engine.buildSnapshot({ includeGrid: true });
    runtime.replays.push(initialSnapshot);
    this.runtimes.set(worldConfig.id, runtime);

    this.appendRuntimeEvent(runtime, {
      source: "api",
      category: "world",
      type: "world.created",
      level: "info",
      message: `已创建世界 ${worldConfig.name}`,
      detail: "已启用结构化日志与诊断闭环。",
      tick: initialSnapshot.tick,
      refs: {
        snapshotTick: initialSnapshot.tick,
      },
      metrics: buildSnapshotMetrics(initialSnapshot),
      payload: {
        seed: worldConfig.seed,
        width: worldConfig.width,
        height: worldConfig.height,
      },
    });
    this.refreshAnalysis(runtime, initialSnapshot);

    return runtime.engine.getSummary();
  }

  publishWorld(id: string): WorldSummary {
    const runtime = this.getRuntime(id);
    if (!runtime.timer) {
      const interval = Math.round(1000 / runtime.engine.getWorldConfig().tickRate);

      this.appendRuntimeEvent(runtime, {
        source: "api",
        category: "world",
        type: "world.published",
        level: "info",
        message: "世界已进入持续运行状态",
        detail: `调度频率约为每秒 ${runtime.engine.getWorldConfig().tickRate} Tick。`,
        tick: runtime.engine.getTick(),
      });

      runtime.timer = setInterval(() => {
        const startedAt = performance.now();
        const previousTick = runtime.engine.getTick();
        const stepped = runtime.engine.tickFrame();
        if (!stepped) {
          return;
        }

        const tick = runtime.engine.getTick();
        const snapshotInterval = runtime.engine.getWorldConfig().snapshotInterval;
        const crossedSnapshotBoundary =
          Math.floor(previousTick / snapshotInterval) !== Math.floor(tick / snapshotInterval);
        const includeGrid =
          Math.floor(previousTick / (snapshotInterval * 4)) !== Math.floor(tick / (snapshotInterval * 4));
        const snapshot = runtime.engine.buildSnapshot({ includeGrid });

        if (crossedSnapshotBoundary) {
          runtime.replays = [...runtime.replays, snapshot].slice(-64);
          const tickDurationMs = Number((performance.now() - startedAt).toFixed(2));
          const snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot), "utf8");

          this.appendRuntimeEvent(runtime, {
            source: "api",
            category: "performance",
            type: "performance.snapshot",
            level: tickDurationMs > 24 ? "warning" : "info",
            message: "完成一次性能采样",
            detail: `Tick ${tick} 已写入回放窗口，并更新诊断。`,
            tick,
            refs: {
              snapshotTick: tick,
            },
            metrics: buildSnapshotMetrics(snapshot, {
              tickDurationMs,
              snapshotBytes,
            }),
          });
          this.refreshAnalysis(runtime, snapshot);
        }

        this.broadcastRuntimeMessage(runtime, {
          type: "snapshot",
          payload: snapshot,
        });
      }, interval);
    }

    return runtime.engine.getSummary();
  }

  getState(id: string, includeGrid: boolean): WorldSnapshot {
    return this.getRuntime(id).engine.buildSnapshot({ includeGrid });
  }

  getReplays(id: string): WorldSnapshot[] {
    return this.getRuntime(id).replays;
  }

  getEvents(id: string, limit = 80): WorldLogEvent[] {
    return this.getRuntime(id).telemetry.getEventWindow(limit);
  }

  getLatestAnalysis(id: string): WorldAnalysisReport | null {
    return this.getRuntime(id).telemetry.getLatestAnalysis();
  }

  getAnalyses(id: string, limit = 24): WorldAnalysisReport[] {
    return this.getRuntime(id).telemetry.getAnalyses(limit);
  }

  applyCommand(id: string, input: unknown): WorldSnapshot {
    const command = worldCommandSchema.parse(input) as WorldCommand;
    const runtime = this.getRuntime(id);
    runtime.engine.applyCommand(command);

    const snapshot = runtime.engine.buildSnapshot({ includeGrid: true });
    this.appendRuntimeEvent(runtime, {
      source: "api",
      category: "command",
      type: "command.applied",
      level: "info",
      message: describeCommand(command),
      detail: "命令已写入世界并同步到所有观察端。",
      tick: snapshot.tick,
      refs: {
        snapshotTick: snapshot.tick,
        commandType: command.type,
      },
      metrics: buildSnapshotMetrics(snapshot),
      payload: command as unknown as Record<string, unknown>,
    });
    this.refreshAnalysis(runtime, snapshot);
    this.broadcastRuntimeMessage(runtime, {
      type: "snapshot",
      payload: snapshot,
    });

    return snapshot;
  }

  attachSocket(id: string, socket: WebSocket): void {
    const runtime = this.getRuntime(id);
    runtime.sockets.add(socket);

    this.broadcastRuntimeMessage(runtime, {
      type: "snapshot",
      payload: runtime.engine.buildSnapshot({ includeGrid: true }),
    }, socket);

    const latestAnalysis = runtime.telemetry.getLatestAnalysis();
    if (latestAnalysis) {
      this.broadcastRuntimeMessage(
        runtime,
        {
          type: "analysis",
          payload: latestAnalysis,
        },
        socket,
      );
    }

    this.appendRuntimeEvent(runtime, {
      source: "api",
      category: "connection",
      type: "connection.opened",
      level: "info",
      message: "新的观察终端已接入",
      detail: "已开始推送世界快照、结构化事件与诊断报告。",
      tick: runtime.engine.getTick(),
    });

    socket.on("close", () => {
      runtime.sockets.delete(socket);
      this.appendRuntimeEvent(runtime, {
        source: "api",
        category: "connection",
        type: "connection.closed",
        level: "info",
        message: "观察终端已断开",
        detail: "实时推送已停止。",
        tick: runtime.engine.getTick(),
      });
    });
  }

  shutdown(): void {
    for (const runtime of this.runtimes.values()) {
      if (runtime.timer) {
        clearInterval(runtime.timer);
      }
      for (const socket of runtime.sockets) {
        socket.close();
      }
    }
  }

  private refreshAnalysis(runtime: RuntimeState, snapshot: WorldSnapshot): void {
    const report = analyzeWorldTelemetry({
      snapshot,
      events: runtime.telemetry.getEventTimeline(),
      runId: runtime.runId,
    });

    runtime.telemetry.appendAnalysis(report);
    this.broadcastRuntimeMessage(runtime, {
      type: "analysis",
      payload: report,
    });

    this.appendRuntimeEvent(runtime, {
      source: "analysis",
      category: "analysis",
      type: "analysis.generated",
      level: report.stability === "critical" ? "critical" : report.stability === "watch" ? "warning" : "info",
      message: "诊断窗口已更新",
      detail: report.summary,
      tick: snapshot.tick,
      refs: {
        snapshotTick: snapshot.tick,
        eventIds: report.recentEventIds,
      },
      metrics: {
        ...buildSnapshotMetrics(snapshot),
        biodiversity: report.biodiversity,
      },
      payload: {
        healthScore: report.healthScore,
        stability: report.stability,
        pressureIndex: report.pressureIndex,
      },
    });
  }

  private appendRuntimeEvent(
    runtime: RuntimeState,
    event: Omit<WorldLogEvent, "id" | "timestamp" | "worldId" | "runId">,
  ): void {
    const payload: WorldLogEvent = {
      ...event,
      id: createId(`${event.source}-${event.type}`, event.tick + runtime.engine.getTick() + 1),
      timestamp: new Date().toISOString(),
      worldId: runtime.engine.getWorldConfig().id,
      runId: runtime.runId,
    };

    runtime.telemetry.appendEvent(payload);
    this.broadcastRuntimeMessage(runtime, {
      type: "telemetry",
      payload,
    });
  }

  private broadcastRuntimeMessage(runtime: RuntimeState, message: WorldStreamMessage, targetSocket?: WebSocket): void {
    const serialized = JSON.stringify(message);
    if (targetSocket) {
      if (targetSocket.readyState === WebSocket.OPEN) {
        targetSocket.send(serialized);
      }
      return;
    }

    for (const socket of runtime.sockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(serialized);
      }
    }
  }

  private getRuntime(id: string): RuntimeState {
    const runtime = this.runtimes.get(id);
    if (!runtime) {
      throw new Error(`Unknown world: ${id}`);
    }

    return runtime;
  }
}

function buildSnapshotMetrics(snapshot: WorldSnapshot, extra?: Partial<WorldLogMetrics>): WorldLogMetrics {
  const biodiversity = computeBiodiversity(snapshot.stats);
  const dominantSpeciesId = getDominantSpeciesId(snapshot.stats);
  const dominanceRatio = computeDominanceRatio(snapshot.stats);
  const avgResourcesPerCell = Number((snapshot.stats.totalResources / (snapshot.width * snapshot.height)).toFixed(2));
  const adaptiveDiversity = snapshot.stats.evolution.adaptiveDiversity;
  const avgGeneration = snapshot.stats.evolution.avgGeneration;

  return {
    ...snapshot.stats,
    biodiversity,
    dominantSpeciesId,
    dominanceRatio,
    avgResourcesPerCell,
    adaptiveDiversity,
    avgGeneration,
    resourcePressure: Number((1 - Math.min(avgResourcesPerCell / 6, 1)).toFixed(2)),
    mortalityRatio: Number((snapshot.stats.deaths / Math.max(1, snapshot.stats.births)).toFixed(2)),
    ...extra,
  };
}

function computeBiodiversity(stats: WorldStats): number {
  const total = Object.values(stats.speciesCounts).reduce((sum, count) => sum + count, 0);
  const activeSpecies = Object.values(stats.speciesCounts).filter((count) => count > 0);

  if (total === 0 || activeSpecies.length <= 1) {
    return total === 0 ? 0 : 0.12;
  }

  let entropy = 0;
  for (const count of activeSpecies) {
    const ratio = count / total;
    entropy -= ratio * Math.log(ratio);
  }

  return Number((entropy / Math.log(activeSpecies.length)).toFixed(2));
}

function computeDominanceRatio(stats: WorldStats): number {
  const total = Object.values(stats.speciesCounts).reduce((sum, count) => sum + count, 0);
  if (total === 0) {
    return 0;
  }

  return Number((Math.max(...Object.values(stats.speciesCounts), 0) / total).toFixed(2));
}

function getDominantSpeciesId(stats: WorldStats): string | null {
  let dominantSpeciesId: string | null = null;
  let dominantCount = 0;

  for (const [speciesId, count] of Object.entries(stats.speciesCounts)) {
    if (count > dominantCount) {
      dominantCount = count;
      dominantSpeciesId = speciesId;
    }
  }

  return dominantSpeciesId;
}

function describeCommand(command: WorldCommand): string {
  switch (command.type) {
    case "spawn-species":
      return `已投放 ${command.speciesId} × ${command.count}`;
    case "brush-resource":
      return `已补充半径 ${command.radius} 的资源场`;
    case "brush-terrain":
      return `已改写半径 ${command.radius} 的 ${command.terrain} 地形`;
    case "trigger-event":
      return `已触发 ${command.eventType} 环境事件`;
    case "set-running":
      return command.running ? "已恢复世界运行" : "已暂停世界";
    case "set-speed":
      return `已将世界倍率设为 ${command.multiplier}x`;
    default: {
      const exhaustiveCheck: never = command;
      return JSON.stringify(exhaustiveCheck);
    }
  }
}
