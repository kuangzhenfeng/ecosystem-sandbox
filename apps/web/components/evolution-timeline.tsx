"use client";

import { useMemo } from "react";
import type { AgentGenome, WorldAnalysisReport, WorldLogEvent, WorldSnapshot } from "@sandbox/shared";

const stabilityLabels = {
  stable: "稳定",
  watch: "观察",
  critical: "高危",
} as const;

const traitKeys = ["fertility", "efficiency", "resilience", "instinct", "mobility", "thrift", "ferocity"] as const satisfies ReadonlyArray<
  keyof AgentGenome
>;

const traitLabels: Record<(typeof traitKeys)[number], string> = {
  fertility: "繁衍",
  efficiency: "效率",
  resilience: "韧性",
  instinct: "本能",
  mobility: "机动",
  thrift: "储备",
  ferocity: "猎势",
};

const integerFormatter = new Intl.NumberFormat("zh-CN");

const chartHeight = 320;
const chartPaddingX = 28;
const chartPaddingY = 26;
const minimumChartWidth = 720;
const pointGap = 88;

interface EvolutionTimelineProps {
  analyses: WorldAnalysisReport[];
  latestAnalysis: WorldAnalysisReport | null;
  events: WorldLogEvent[];
  observedSnapshot: WorldSnapshot | null;
  selectedTick: number | null;
  onSelectTick: (tick: number | null) => void;
}

interface TimelinePoint {
  report: WorldAnalysisReport;
  position: number;
  x: number;
  healthY: number;
  generationY: number;
  adaptiveY: number;
}

interface TimelineBand {
  x: number;
  width: number;
  stability: WorldAnalysisReport["stability"];
  tick: number;
}

interface TimelineChart {
  width: number;
  height: number;
  baselineY: number;
  startTick: number;
  endTick: number;
  generationMax: number;
  adaptiveMax: number;
  points: TimelinePoint[];
  bands: TimelineBand[];
  healthPath: string;
  healthAreaPath: string;
  generationPath: string;
  adaptivePath: string;
}

interface TimelineEventMarker {
  event: WorldLogEvent;
  position: number;
}

export function EvolutionTimeline({
  analyses,
  latestAnalysis,
  events,
  observedSnapshot,
  selectedTick,
  onSelectTick,
}: EvolutionTimelineProps) {
  const timeline = useMemo(() => {
    const source = analyses.length > 0 ? analyses : latestAnalysis ? [latestAnalysis] : [];
    return [...source].sort((left, right) => left.windowEndTick - right.windowEndTick);
  }, [analyses, latestAnalysis]);

  const latestReport = timeline.at(-1) ?? latestAnalysis;
  const activeReport =
    selectedTick === null
      ? latestReport ?? null
      : timeline.find((entry) => entry.windowEndTick === selectedTick) ?? latestReport ?? null;

  const chart = useMemo(() => buildTimelineChart(timeline), [timeline]);

  const speciesById = useMemo(
    () => new Map(observedSnapshot?.species.map((entry) => [entry.id, entry]) ?? []),
    [observedSnapshot?.species],
  );
  const evolutionBySpecies = useMemo(
    () => new Map(observedSnapshot?.stats.evolution.species.map((entry) => [entry.speciesId, entry]) ?? []),
    [observedSnapshot?.stats.evolution.species],
  );

  const activeDominantLabel = activeReport?.dominantSpeciesId
    ? speciesById.get(activeReport.dominantSpeciesId)?.label ?? activeReport.dominantSpeciesId
    : "暂无";
  const activeDominantEvolution = activeReport?.dominantSpeciesId
    ? evolutionBySpecies.get(activeReport.dominantSpeciesId) ?? null
    : null;
  const activeWindowEvents = useMemo(() => getActiveWindowEvents(activeReport, events), [activeReport, events]);
  const timelineEvents = useMemo(() => getTimelineEvents(chart, events), [chart, events]);
  const activeTraitRows = useMemo(
    () => buildTraitRows(activeDominantEvolution?.avgGenome),
    [activeDominantEvolution?.avgGenome],
  );
  const activeWindowLabel = activeReport
    ? `T${activeReport.windowStartTick} - T${activeReport.windowEndTick}`
    : "等待完整采样窗口";

  if (!activeReport || !chart) {
    return (
      <section className="evolution-surface">
        <div className="surface-header">
          <div>
            <p className="panel-label">进化时序</p>
            <h3>演化轨道</h3>
          </div>
        </div>
        <p className="section-copy">横轴按诊断窗口推进，用来回看代际推进、适应分化和压力变化。</p>
        <div className="empty-panel">时间轴仍在采样中，等待至少一个完整诊断窗口。</div>
      </section>
    );
  }

  return (
    <section className="evolution-surface">
      <div className="surface-header">
        <div>
          <p className="panel-label">进化时序</p>
          <h3>演化轨道</h3>
        </div>
        <div className="timeline-header-meta">
          <button
            className={`timeline-live-chip ${selectedTick === null ? "selected" : ""}`}
            onClick={() => onSelectTick(null)}
          >
            实时窗口
          </button>
          <div className={`severity-pill ${activeReport.stability}`}>
            {stabilityLabels[activeReport.stability]} / {activeReport.healthScore}
          </div>
        </div>
      </div>
      <p className="section-copy">横轴按时间展开诊断窗口，主线同时对齐健康评分、平均代数、适应多样性与关键扰动。</p>

      <div className="evolution-grid">
        <div className="timeline-stage">
          <div className="timeline-stage-top">
            <dl className="timeline-stage-grid">
              <div>
                <dt>选中窗口</dt>
                <dd>{activeWindowLabel}</dd>
              </div>
              <div>
                <dt>主导物种</dt>
                <dd>{activeDominantLabel}</dd>
              </div>
              <div>
                <dt>平均代数</dt>
                <dd>{formatDecimal(activeReport.avgGeneration, 1)}</dd>
              </div>
              <div>
                <dt>适应多样性</dt>
                <dd>{formatDecimal(activeReport.adaptiveDiversity, 2)}</dd>
              </div>
            </dl>

            <div className="timeline-legend">
              <span className="timeline-legend-item health">健康评分</span>
              <span className="timeline-legend-item generation">平均代数</span>
              <span className="timeline-legend-item adaptive">适应多样性</span>
            </div>
          </div>

          <div className="timeline-scroll">
            <div className="timeline-scroll-inner" style={{ width: `${chart.width}px` }}>
              <div className="timeline-plot">
                <svg
                  className="timeline-chart"
                  viewBox={`0 0 ${chart.width} ${chart.height}`}
                  role="img"
                  aria-label="进化诊断时间轴"
                >
                  <defs>
                    <linearGradient id="timeline-health-fill" x1="0%" x2="0%" y1="0%" y2="100%">
                      <stop offset="0%" stopColor="rgba(242, 166, 97, 0.42)" />
                      <stop offset="100%" stopColor="rgba(242, 166, 97, 0.02)" />
                    </linearGradient>
                  </defs>

                  {chart.bands.map((band) => (
                    <rect
                      key={band.tick}
                      x={band.x}
                      y={chartPaddingY - 4}
                      width={band.width}
                      height={chart.baselineY - chartPaddingY + 8}
                      className={`timeline-band ${band.stability}`}
                    />
                  ))}

                  {[0.25, 0.5, 0.75].map((ratio) => {
                    const y = chartPaddingY + (chart.baselineY - chartPaddingY) * ratio;
                    return (
                      <line
                        key={ratio}
                        x1={chartPaddingX}
                        x2={chart.width - chartPaddingX}
                        y1={y}
                        y2={y}
                        className="timeline-grid-line"
                      />
                    );
                  })}

                  <path d={chart.healthAreaPath} className="timeline-path-area" />
                  <path d={chart.healthPath} className="timeline-path health" />
                  <path d={chart.generationPath} className="timeline-path generation" />
                  <path d={chart.adaptivePath} className="timeline-path adaptive" />

                  {chart.points.map((point) => {
                    const isSelected = point.report.windowEndTick === activeReport.windowEndTick;

                    return (
                      <g key={point.report.windowEndTick}>
                        <line
                          x1={point.x}
                          x2={point.x}
                          y1={chartPaddingY - 4}
                          y2={chart.baselineY + 8}
                          className={`timeline-focus-line ${isSelected ? "selected" : ""}`}
                        />
                        <circle
                          cx={point.x}
                          cy={point.healthY}
                          r={isSelected ? 5.5 : 4}
                          className="timeline-point health"
                        />
                        <circle
                          cx={point.x}
                          cy={point.generationY}
                          r={isSelected ? 4.5 : 3.5}
                          className="timeline-point generation"
                        />
                        <circle
                          cx={point.x}
                          cy={point.adaptiveY}
                          r={isSelected ? 4.5 : 3.5}
                          className="timeline-point adaptive"
                        />
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="timeline-node-track">
                {chart.points.map((point) => {
                  const isLatest = point.report.windowEndTick === latestReport?.windowEndTick;
                  const isSelected = point.report.windowEndTick === activeReport.windowEndTick;

                  return (
                    <button
                      key={point.report.windowEndTick}
                      className={`timeline-node ${point.report.stability} ${isSelected ? "selected" : ""}`}
                      style={{ left: `${point.position * 100}%` }}
                      title={`T${point.report.windowEndTick} / ${stabilityLabels[point.report.stability]}`}
                      onClick={() => onSelectTick(isLatest ? null : point.report.windowEndTick)}
                    >
                      <span className="timeline-node-core" />
                    </button>
                  );
                })}
              </div>

              <div className="timeline-axis">
                <span>T{chart.startTick}</span>
                <span>T{Math.round((chart.startTick + chart.endTick) / 2)}</span>
                <span>T{chart.endTick}</span>
              </div>

              <div className="timeline-event-strip">
                {timelineEvents.map(({ event, position }) => (
                  <button
                    key={event.id}
                    className={`timeline-event ${event.level}`}
                    style={{ left: `${position * 100}%` }}
                    title={`T${event.tick} / ${event.message}`}
                    onClick={() => onSelectTick(resolveNearestTick(chart, event.tick, latestReport?.windowEndTick ?? null))}
                  >
                    <span className="timeline-event-core" />
                  </button>
                ))}
              </div>

              <div className="timeline-range-copy">
                <span>代数上限 {formatDecimal(chart.generationMax, 1)}</span>
                <span>适应上限 {formatDecimal(chart.adaptiveMax, 2)}</span>
              </div>
            </div>
          </div>
        </div>

        <aside className="timeline-detail">
          <div className={`timeline-summary ${activeReport.stability}`}>
            <p className="panel-label">窗口结论</p>
            <h4>{activeReport.summary}</h4>
            <p>{activeReport.aiBrief}</p>
          </div>

          <dl className="timeline-detail-grid">
            <div>
              <dt>健康评分</dt>
              <dd>{formatInteger(activeReport.healthScore)}</dd>
            </div>
            <div>
              <dt>多样性</dt>
              <dd>{formatDecimal(activeReport.biodiversity, 2)}</dd>
            </div>
            <div>
              <dt>压力指数</dt>
              <dd>{formatInteger(activeReport.pressureIndex)}</dd>
            </div>
            <div>
              <dt>证据事件</dt>
              <dd>{formatInteger(activeReport.recentEventIds.length)}</dd>
            </div>
          </dl>

          <div className="timeline-trend-block">
            <div className="timeline-subhead">
              <p className="panel-label">窗口差分</p>
              <h4>变化斜率</h4>
            </div>
            <div className="timeline-trend-list">
              <div className="timeline-trend-row">
                <span>生命体</span>
                <strong>{formatSigned(activeReport.metricDelta.livingAgents)}</strong>
              </div>
              <div className="timeline-trend-row">
                <span>平均能量</span>
                <strong>{formatSigned(activeReport.metricDelta.avgEnergy)}</strong>
              </div>
              <div className="timeline-trend-row">
                <span>出生 / 死亡</span>
                <strong>
                  {formatSigned(activeReport.metricDelta.births)} / {formatSigned(activeReport.metricDelta.deaths)}
                </strong>
              </div>
              <div className="timeline-trend-row">
                <span>适应分化</span>
                <strong>{formatSigned(activeReport.metricDelta.adaptiveDiversity)}</strong>
              </div>
            </div>
          </div>

          <div className="timeline-genome-block">
            <div className="timeline-subhead">
              <p className="panel-label">主导谱系</p>
              <h4>{activeDominantLabel}</h4>
            </div>
            <p className="section-copy">
              {activeDominantEvolution
                ? `当前样本规模 ${formatInteger(activeDominantEvolution.population)}，平均代数 ${formatDecimal(activeDominantEvolution.avgGeneration, 1)}。`
                : "选中窗口缺少主导谱系的平均基因样本。"}
            </p>
            <div className="trait-list">
              {activeTraitRows.map((trait) => (
                <div className="trait-row" key={trait.key}>
                  <span>{trait.label}</span>
                  <div className="trait-bar">
                    <span style={{ width: `${trait.ratio * 100}%` }} />
                  </div>
                  <strong>{trait.value === null ? "--" : formatDecimal(trait.value, 2)}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="timeline-finding-block">
            <div className="timeline-subhead">
              <p className="panel-label">窗口切片</p>
              <h4>关键发现</h4>
            </div>
            <div className="timeline-finding-list">
              {activeReport.findings.slice(0, 3).map((finding) => (
                <article className={`timeline-finding-row ${finding.severity}`} key={finding.id}>
                  <div className="timeline-finding-top">
                    <span>{finding.kind}</span>
                    <span>{finding.metric}</span>
                  </div>
                  <h5>{finding.title}</h5>
                  <p>{finding.summary}</p>
                </article>
              ))}
            </div>
          </div>

          <div className="timeline-evidence-block">
            <div className="timeline-subhead">
              <p className="panel-label">证据事件</p>
              <h4>近期锚点</h4>
            </div>
            <div className="timeline-evidence-list">
              {activeWindowEvents.map((event) => (
                <article className={`timeline-evidence-row ${event.level}`} key={event.id}>
                  <div className="timeline-evidence-head">
                    <span className="event-tick">T{event.tick}</span>
                    <h5>{event.message}</h5>
                  </div>
                  {event.detail ? <p>{event.detail}</p> : null}
                </article>
              ))}
              {activeWindowEvents.length === 0 ? <div className="empty-inline">当前事件窗口没有可用证据锚点。</div> : null}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}

function buildTimelineChart(reports: WorldAnalysisReport[]): TimelineChart | null {
  if (reports.length === 0) {
    return null;
  }

  const width = Math.max(minimumChartWidth, reports.length * pointGap);
  const baselineY = chartHeight - chartPaddingY;
  const startTick = reports[0]?.windowEndTick ?? 0;
  const endTick = reports[reports.length - 1]?.windowEndTick ?? startTick;
  const generationMax = Math.max(...reports.map((report) => report.avgGeneration), 6);
  const adaptiveMax = Math.max(...reports.map((report) => report.adaptiveDiversity), 0.08);
  const span = Math.max(1, endTick - startTick);

  const points = reports.map((report) => {
    const position = reports.length === 1 ? 0.5 : (report.windowEndTick - startTick) / span;
    const x = chartPaddingX + position * (width - chartPaddingX * 2);

    return {
      report,
      position,
      x,
      healthY: resolveChartY(report.healthScore, 0, 100, baselineY),
      generationY: resolveChartY(report.avgGeneration, 0, generationMax, baselineY),
      adaptiveY: resolveChartY(report.adaptiveDiversity, 0, adaptiveMax, baselineY),
    } satisfies TimelinePoint;
  });

  const bands = points.map((point, index) => {
    const previous = points[index - 1];
    const next = points[index + 1];
    const x = previous ? (previous.x + point.x) / 2 : chartPaddingX;
    const endX = next ? (point.x + next.x) / 2 : width - chartPaddingX;

    return {
      x,
      width: endX - x,
      stability: point.report.stability,
      tick: point.report.windowEndTick,
    } satisfies TimelineBand;
  });

  return {
    width,
    height: chartHeight,
    baselineY,
    startTick,
    endTick,
    generationMax,
    adaptiveMax,
    points,
    bands,
    healthPath: buildLinePath(points, "healthY"),
    healthAreaPath: buildAreaPath(points, "healthY", baselineY),
    generationPath: buildLinePath(points, "generationY"),
    adaptivePath: buildLinePath(points, "adaptiveY"),
  };
}

function getTimelineEvents(chart: TimelineChart | null, events: WorldLogEvent[]): TimelineEventMarker[] {
  if (!chart) {
    return [];
  }

  const span = Math.max(1, chart.endTick - chart.startTick);

  return [...events]
    .filter((event) => event.tick >= chart.startTick && event.tick <= chart.endTick)
    .sort((left, right) => left.tick - right.tick)
    .slice(-10)
    .map((event) => ({
      event,
      position: (event.tick - chart.startTick) / span,
    }));
}

function getActiveWindowEvents(activeReport: WorldAnalysisReport | null, events: WorldLogEvent[]): WorldLogEvent[] {
  if (!activeReport) {
    return [];
  }

  const eventsById = new Map(events.map((event) => [event.id, event]));
  const evidence = activeReport.recentEventIds
    .map((eventId) => eventsById.get(eventId))
    .filter((event): event is WorldLogEvent => event !== undefined);

  if (evidence.length > 0) {
    return evidence;
  }

  return [...events]
    .filter((event) => event.tick >= activeReport.windowStartTick && event.tick <= activeReport.windowEndTick)
    .sort((left, right) => right.tick - left.tick)
    .slice(0, 4);
}

function buildTraitRows(genome: AgentGenome | undefined): Array<{
  key: (typeof traitKeys)[number];
  label: string;
  value: number | null;
  ratio: number;
}> {
  return traitKeys.map((key) => {
    const value = genome?.[key] ?? null;

    return {
      key,
      label: traitLabels[key],
      value,
      ratio: value === null ? 0 : clampRatio(value / 2),
    };
  });
}

function resolveNearestTick(chart: TimelineChart, tick: number, latestTick: number | null): number | null {
  const nearest = chart.points.reduce((best, point) =>
    Math.abs(point.report.windowEndTick - tick) < Math.abs(best.report.windowEndTick - tick) ? point : best,
  );

  if (latestTick !== null && nearest.report.windowEndTick === latestTick) {
    return null;
  }

  return nearest.report.windowEndTick;
}

function resolveChartY(value: number, minimum: number, maximum: number, baselineY: number): number {
  const normalized = maximum === minimum ? 0.5 : clampRatio((value - minimum) / (maximum - minimum));
  return baselineY - normalized * (baselineY - chartPaddingY);
}

function buildLinePath(points: TimelinePoint[], key: "healthY" | "generationY" | "adaptiveY"): string {
  return points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point[key]}`).join(" ");
}

function buildAreaPath(points: TimelinePoint[], key: "healthY", baselineY: number): string {
  if (points.length === 0) {
    return "";
  }

  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];

  if (!firstPoint || !lastPoint) {
    return "";
  }

  return `${buildLinePath(points, key)} L ${lastPoint.x} ${baselineY} L ${firstPoint.x} ${baselineY} Z`;
}

function clampRatio(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function formatInteger(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "--";
  }

  return integerFormatter.format(Math.round(value));
}

function formatDecimal(value: number | null | undefined, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "--";
  }

  return value.toLocaleString("zh-CN", {
    minimumFractionDigits: 0,
    maximumFractionDigits,
  });
}

function formatSigned(value: number): string {
  if (value === 0) {
    return "0";
  }

  const absoluteValue = Math.abs(value);
  const formatted =
    absoluteValue >= 100
      ? integerFormatter.format(Math.round(absoluteValue))
      : absoluteValue.toLocaleString("zh-CN", {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        });

  return `${value > 0 ? "+" : "-"}${formatted}`;
}
