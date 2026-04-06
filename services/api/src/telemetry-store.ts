import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { WorldAnalysisReport, WorldLogEvent } from "@sandbox/shared";

export class WorldTelemetryStore {
  private readonly events: WorldLogEvent[] = [];
  private readonly analyses: WorldAnalysisReport[] = [];
  private writeQueue = Promise.resolve();

  constructor(
    private readonly worldId: string,
    private readonly runId: string,
  ) {}

  appendEvent(event: WorldLogEvent): void {
    this.events.push(event);
    if (this.events.length > 480) {
      this.events.splice(0, this.events.length - 480);
    }
    this.queueWrite("events.jsonl", event);
  }

  appendAnalysis(report: WorldAnalysisReport): void {
    this.analyses.push(report);
    if (this.analyses.length > 64) {
      this.analyses.splice(0, this.analyses.length - 64);
    }
    this.queueWrite("analysis.jsonl", report);
  }

  getEventWindow(limit = 80): WorldLogEvent[] {
    return this.events.slice(-limit).reverse();
  }

  getEventTimeline(limit = 320): WorldLogEvent[] {
    return this.events.slice(-limit);
  }

  getLatestAnalysis(): WorldAnalysisReport | null {
    return this.analyses[this.analyses.length - 1] ?? null;
  }

  getAnalyses(limit = 12): WorldAnalysisReport[] {
    return this.analyses.slice(-limit);
  }

  private queueWrite(filename: string, payload: WorldLogEvent | WorldAnalysisReport): void {
    const targetDirectory = path.resolve(process.cwd(), "logs", this.worldId);
    const serialized = `${JSON.stringify(payload)}\n`;

    this.writeQueue = this.writeQueue
      .then(async () => {
        await mkdir(targetDirectory, { recursive: true });
        await appendFile(path.join(targetDirectory, filename), serialized, "utf8");
      })
      .catch((error) => {
        console.error(`[telemetry-store:${this.worldId}:${this.runId}]`, error);
      });
  }
}
