"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { AgentGenome, WorldCommand, WorldLogEvent, WorldSnapshot } from "@sandbox/shared";
import { EvolutionTimeline } from "./evolution-timeline";
import { WorldCanvas } from "./world-canvas";
import { useWorldStream } from "./use-world-stream";

type EditorTool = "flora" | "soil" | "forest" | "water" | "herbivore" | "scavenger" | "predator";

const toolLabels: Record<EditorTool, string> = {
  flora: "植被笔刷",
  soil: "土壤笔刷",
  forest: "森林笔刷",
  water: "水域笔刷",
  herbivore: "投放食草体",
  scavenger: "投放杂食体",
  predator: "投放捕食体",
};

const eventButtons: Array<{ label: string; eventType: "bloom" | "drought" | "wildfire" | "storm" }> = [
  { label: "繁茂", eventType: "bloom" },
  { label: "干旱", eventType: "drought" },
  { label: "野火", eventType: "wildfire" },
  { label: "风暴", eventType: "storm" },
];

const stabilityLabels = {
  stable: "稳定",
  watch: "观察",
  critical: "高危",
} as const;

const priorityLabels = {
  now: "立即执行",
  next: "下一轮",
  watch: "持续观察",
} as const;

const speedOptions = [0.5, 1, 2, 4, 10, 20] as const;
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

export function WorldStudio({ worldId }: { worldId: string }) {
  const {
    snapshot,
    replays,
    events,
    analysis,
    analyses,
    connected,
    pending,
    error,
    sendCommand,
    refreshReplays,
    refreshDiagnostics,
  } = useWorldStream(worldId);
  const [tool, setTool] = useState<EditorTool>("flora");
  const [brushRadius, setBrushRadius] = useState(4);
  const [selectedReplayTick, setSelectedReplayTick] = useState<number | null>(null);
  const [selectedAnalysisTick, setSelectedAnalysisTick] = useState<number | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);

  const analysisTimeline = useMemo(() => {
    const source = analyses.length > 0 ? analyses : analysis ? [analysis] : [];
    return [...source].sort((left, right) => left.windowEndTick - right.windowEndTick);
  }, [analyses, analysis]);
  const latestAnalysisTick = analysisTimeline[analysisTimeline.length - 1]?.windowEndTick ?? null;
  const liveSnapshot = snapshot;
  const replaySnapshot = useMemo(
    () => replays.find((entry) => entry.tick === selectedReplayTick) ?? null,
    [replays, selectedReplayTick],
  );
  const observedSnapshot = useDeferredValue<WorldSnapshot | null>(replaySnapshot ?? liveSnapshot);
  const speciesCards = useMemo(
    () =>
      Object.entries(observedSnapshot?.stats.speciesCounts ?? {}).sort((left, right) => right[1] - left[1]),
    [observedSnapshot?.stats.speciesCounts],
  );
  const speciesBreakdown = useMemo(() => {
    const descriptors = new Map(observedSnapshot?.species.map((entry) => [entry.id, entry]) ?? []);
    const evolutionBySpecies = new Map(
      observedSnapshot?.stats.evolution.species.map((entry) => [entry.speciesId, entry]) ?? [],
    );

    return speciesCards.map(([speciesId, count]) => ({
      speciesId,
      count,
      descriptor: descriptors.get(speciesId),
      evolution: evolutionBySpecies.get(speciesId),
    }));
  }, [observedSnapshot?.species, observedSnapshot?.stats.evolution.species, speciesCards]);
  const peakSpeciesCount = speciesCards[0]?.[1] ?? 1;
  const latestAnalysis = analysisTimeline.at(-1) ?? analysis;
  const focusedAnalysis =
    selectedAnalysisTick === null
      ? analysis ?? latestAnalysis ?? null
      : analysisTimeline.find((entry) => entry.windowEndTick === selectedAnalysisTick) ?? analysis ?? latestAnalysis ?? null;
  const focusedStability = focusedAnalysis?.stability ?? "pending";
  const focusedDominantSpeciesLabel = focusedAnalysis?.dominantSpeciesId
    ? observedSnapshot?.species.find((entry) => entry.id === focusedAnalysis.dominantSpeciesId)?.label ??
      focusedAnalysis.dominantSpeciesId
    : "暂无";
  const replayModeLabel = selectedReplayTick === null ? "实时控制模式" : `回放查看 / T${selectedReplayTick}`;
  const connectionLabel = connected ? "实时流已接入" : pending ? "正在建立连线" : "实时流断开";
  const focusedWindowLabel = focusedAnalysis
    ? `T${focusedAnalysis.windowStartTick} - T${focusedAnalysis.windowEndTick}`
    : "等待完整采样窗口";
  const primaryRecommendation = focusedAnalysis?.recommendations[0] ?? analysis?.recommendations[0] ?? null;
  const spotlightEvent = observedSnapshot?.recentEvents[0] ?? null;
  const dominantPopulationShare =
    observedSnapshot && observedSnapshot.stats.livingAgents > 0 ? peakSpeciesCount / observedSnapshot.stats.livingAgents : null;
  const overviewMetrics: Array<{
    label: string;
    value: string;
    hint?: string;
  }> = [
    {
      label: "观测帧",
      value: formatInteger(observedSnapshot?.stats.tick),
      hint: selectedReplayTick === null ? "实时世界刻度" : "回放快照刻度",
    },
    {
      label: "活跃像素",
      value: formatInteger(observedSnapshot?.stats.livingAgents),
      hint: `${formatInteger(speciesBreakdown.length)} 个物种`,
    },
    {
      label: "平均能量",
      value: formatDecimal(observedSnapshot?.stats.avgEnergy, 1),
    },
    {
      label: "多样性",
      value: formatDecimal(focusedAnalysis?.biodiversity, 2),
    },
    {
      label: "平均代数",
      value: formatDecimal(focusedAnalysis?.avgGeneration ?? observedSnapshot?.stats.evolution.avgGeneration, 1),
    },
    {
      label: "适应多样性",
      value: formatDecimal(focusedAnalysis?.adaptiveDiversity ?? observedSnapshot?.stats.evolution.adaptiveDiversity, 2),
    },
  ];
  const liveControlNote =
    selectedReplayTick === null
      ? "当前命令直接写入实时世界。"
      : "你正在查看历史快照，所有指令仍提交到实时世界。";
  const totalObservedPopulation = observedSnapshot?.stats.livingAgents ?? 0;
  const replaySurfaceLabel = selectedReplayTick === null ? "实时模式" : `查看 T${selectedReplayTick}`;

  useEffect(() => {
    if (selectedReplayTick !== null && !replays.some((entry) => entry.tick === selectedReplayTick)) {
      setSelectedReplayTick(null);
      setSelectedAnalysisTick(null);
    }
  }, [replays, selectedReplayTick]);

  useEffect(() => {
    if (selectedAnalysisTick !== null && !analysisTimeline.some((entry) => entry.windowEndTick === selectedAnalysisTick)) {
      setSelectedAnalysisTick(null);
      setSelectedReplayTick(null);
    }
  }, [analysisTimeline, selectedAnalysisTick]);

  async function dispatch(command: WorldCommand) {
    try {
      setCommandError(null);
      await sendCommand(command);
      await refreshReplays();
    } catch (requestError) {
      setCommandError(requestError instanceof Error ? requestError.message : "指令执行失败。");
    }
  }

  async function handleCanvasInteract(position: { x: number; y: number }) {
    if (!liveSnapshot) {
      return;
    }

    if (tool === "flora") {
      await dispatch({ type: "brush-resource", amount: 90, radius: brushRadius, ...position });
      return;
    }

    if (tool === "soil" || tool === "forest" || tool === "water") {
      await dispatch({ type: "brush-terrain", terrain: tool, radius: brushRadius, ...position });
      return;
    }

    await dispatch({
      type: "spawn-species",
      speciesId: tool,
      count: tool === "predator" ? 6 : 16,
      ...position,
    });
  }

  async function handleRefreshDiagnostics() {
    try {
      setCommandError(null);
      await refreshDiagnostics();
    } catch (requestError) {
      setCommandError(requestError instanceof Error ? requestError.message : "诊断刷新失败。");
    }
  }

  function handleSelectReplayTick(tick: number | null) {
    setSelectedReplayTick(tick);

    if (tick === null) {
      setSelectedAnalysisTick(null);
      return;
    }

    if (analysisTimeline.some((entry) => entry.windowEndTick === tick)) {
      setSelectedAnalysisTick(tick === latestAnalysisTick ? null : tick);
      return;
    }

    setSelectedAnalysisTick(null);
  }

  function handleSelectTimelineTick(tick: number | null) {
    if (tick === null) {
      setSelectedAnalysisTick(null);
      setSelectedReplayTick(null);
      return;
    }

    setSelectedAnalysisTick(tick === latestAnalysisTick ? null : tick);
    setSelectedReplayTick(tick === latestAnalysisTick ? null : tick);
  }

  return (
    <main className="control-shell world-shell">
      <section className={`world-command-deck ${focusedStability}`}>
        <div className="world-command-grid">
          <div className="world-deck-copy">
            <Link className="back-link" href="/">
              返回世界大厅
            </Link>
            <p className="eyebrow">生态工作台 / 世界页</p>
            <h1>{liveSnapshot?.name ?? "世界工作台"}</h1>
            <p className="world-mast-copyline">
              先定向，再观察，再干预，最后把时序与证据对到同一窗口。
            </p>
            <div className="world-window-actions">
              <button className="secondary-button" onClick={() => void handleRefreshDiagnostics()}>
                刷新诊断
              </button>
              <button className="ghost-button" onClick={() => void refreshReplays()}>
                刷新回放
              </button>
              {selectedReplayTick !== null || selectedAnalysisTick !== null ? (
                <button className="ghost-button" onClick={() => handleSelectTimelineTick(null)}>
                  返回实时
                </button>
              ) : null}
            </div>
          </div>

          <div className="world-deck-status">
            <div className="world-mast-rail">
              <div className="header-status">
                <span className="status-dot" data-running={connected} />
                <span>{connectionLabel}</span>
              </div>
              <div className="mode-pill">{replayModeLabel}</div>
              <div className={`severity-pill ${focusedStability}`}>
                {focusedAnalysis ? `${stabilityLabels[focusedAnalysis.stability]} / ${focusedAnalysis.healthScore}` : "等待诊断"}
              </div>
            </div>

            <div className="world-health-score">
              <span>{formatInteger(focusedAnalysis?.healthScore)}</span>
              <small>{focusedAnalysis ? `${stabilityLabels[focusedAnalysis.stability]} / 当前窗口` : "采样中"}</small>
            </div>
          </div>
        </div>

        <div className="world-command-detail">
          <div className="world-window-copy">
            <p className="panel-label">当前诊断窗口</p>
            <h2>{focusedAnalysis?.summary ?? "等待首个诊断窗口"}</h2>
            <p>{focusedAnalysis?.aiBrief ?? "实时流已接入，等待完整采样窗口。"}</p>
          </div>

          <div className="world-window-side">
            <dl className="world-window-meta">
              <div>
                <dt>窗口范围</dt>
                <dd>{focusedWindowLabel}</dd>
              </div>
              <div>
                <dt>主导物种</dt>
                <dd>{focusedDominantSpeciesLabel}</dd>
              </div>
              <div>
                <dt>压力指数</dt>
                <dd>{formatInteger(focusedAnalysis?.pressureIndex)}</dd>
              </div>
              <div>
                <dt>证据事件</dt>
                <dd>{formatInteger(focusedAnalysis?.recentEventIds.length)}</dd>
              </div>
            </dl>

            {primaryRecommendation ? (
              <div className="world-window-note">
                <span className="priority-badge">{priorityLabels[primaryRecommendation.priority]}</span>
                <div>
                  <strong>{primaryRecommendation.action}</strong>
                  <p>{primaryRecommendation.rationale}</p>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <dl className="world-command-metrics">
          {overviewMetrics.map((metric) => (
            <div className="world-command-metric" key={metric.label}>
              <dt>{metric.label}</dt>
              <dd>{metric.value}</dd>
              {metric.hint ? <span>{metric.hint}</span> : null}
            </div>
          ))}
        </dl>
      </section>

      {error ? <div className="error-panel">{error}</div> : null}
      {commandError ? <div className="error-panel">{commandError}</div> : null}

      <section className="world-field-layout">
        <div className="world-field-stage">
          <WorldCanvas
            snapshot={observedSnapshot}
            interactive={selectedReplayTick === null}
            toolLabel={toolLabels[tool]}
            onInteract={handleCanvasInteract}
          />

          <section className="world-replay-band replay-band">
            <div className="surface-header">
              <div>
                <p className="panel-label">回放轨道</p>
                <h3>最近快照</h3>
              </div>
              <span className="surface-status">{replaySurfaceLabel}</span>
            </div>
            <div className="replay-strip">
              <button
                className={`replay-chip ${selectedReplayTick === null ? "selected" : ""}`}
                onClick={() => handleSelectReplayTick(null)}
              >
                实时
              </button>
              {replays
                .slice()
                .reverse()
                .map((replay) => (
                  <button
                    key={replay.tick}
                    className={`replay-chip ${selectedReplayTick === replay.tick ? "selected" : ""}`}
                    onClick={() => handleSelectReplayTick(replay.tick)}
                  >
                    T{replay.tick}
                  </button>
                ))}
            </div>
          </section>
        </div>

        <aside className="world-ops-column">
          <section className="world-command-panel">
            <div className="world-panel-head">
              <div className="world-panel-title">
                <p className="panel-label">侧向控制井</p>
                <h3>运行与干预</h3>
              </div>
            </div>
            <div className={`world-write-warning ${selectedReplayTick === null ? "live" : "replay"}`}>
              <strong>{selectedReplayTick === null ? "当前写入实时世界" : "回放仍写入实时世界"}</strong>
              <p>{liveControlNote}</p>
            </div>

            <div className="world-panel-section">
              <div className="world-section-head">
                <div>
                  <h4>运行与倍率</h4>
                </div>
                <span className="inline-chip">{liveSnapshot?.stats.running ? "运行中" : "已暂停"}</span>
              </div>
              <div className="control-row">
                <button
                  className="primary-button"
                  onClick={() => void dispatch({ type: "set-running", running: !(liveSnapshot?.stats.running ?? true) })}
                >
                  {liveSnapshot?.stats.running ? "暂停世界" : "恢复运行"}
                </button>
              </div>
              <div className="segmented-row">
                {speedOptions.map((multiplier) => (
                  <button
                    key={multiplier}
                    className={`segment-button ${liveSnapshot?.stats.speedMultiplier === multiplier ? "selected" : ""}`}
                    onClick={() => void dispatch({ type: "set-speed", multiplier })}
                  >
                    {multiplier}x
                  </button>
                ))}
              </div>
            </div>

            <div className="world-panel-section">
              <div className="world-section-head">
                <div>
                  <h4>投放与扰动</h4>
                </div>
                <span className="inline-chip">{toolLabels[tool]}</span>
              </div>
              <div className="tool-grid">
                {(Object.keys(toolLabels) as EditorTool[]).map((entry) => (
                  <button
                    key={entry}
                    className={`tool-button ${tool === entry ? "selected" : ""}`}
                    onClick={() => setTool(entry)}
                  >
                    {toolLabels[entry]}
                  </button>
                ))}
              </div>
              <label className="slider-group">
                <span>笔刷半径：{brushRadius}</span>
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={brushRadius}
                  onChange={(event) => setBrushRadius(Number(event.target.value))}
                />
              </label>
              <div className="world-tool-divider">系统事件</div>
              <div className="tool-grid">
                {eventButtons.map((eventButton) => (
                  <button
                    key={eventButton.eventType}
                    className="tool-button"
                    onClick={() => void dispatch({ type: "trigger-event", eventType: eventButton.eventType })}
                  >
                    {eventButton.label}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </aside>
      </section>

      <section className="world-structure-layout">
        <section className="world-intel-panel world-structure-panel">
          <div className="world-panel-head">
            <div className="world-panel-title">
              <p className="panel-label">结构情报</p>
              <h3>当前截面</h3>
            </div>
          </div>

          <div className={`world-intel-highlight ${spotlightEvent?.emphasis ?? "info"}`}>
            <p className="panel-label">焦点事件</p>
            <h4>{spotlightEvent?.headline ?? "当前观测帧没有事件记录"}</h4>
            <p>{spotlightEvent?.detail ?? "世界仍在推进，但当前采样点尚未捕捉到新的局部扰动。 "}</p>
          </div>

          <div className="world-panel-section">
            <div className="world-section-head">
              <div>
                <p className="panel-label">种群结构</p>
                <h4>活跃物种</h4>
              </div>
              <span className="inline-chip">
                {dominantPopulationShare === null
                  ? "等待样本"
                  : `主导占比 ${(dominantPopulationShare * 100).toFixed(0)}%`}
              </span>
            </div>
            <div className="species-list">
              {speciesBreakdown.map(({ speciesId, count, descriptor }) => {
                const ratio = `${Math.max(8, (count / peakSpeciesCount) * 100)}%`;

                return (
                  <div className="species-row" key={speciesId}>
                    <div className="species-label">
                      <span className="species-color" style={{ backgroundColor: descriptor?.color ?? "#ffffff" }} />
                      <span>{descriptor?.label ?? speciesId}</span>
                    </div>
                    <div className="species-bar">
                      <span
                        className="species-fill"
                        style={{
                          width: ratio,
                          backgroundColor: descriptor?.color ?? "#ffffff",
                        }}
                      />
                    </div>
                    <strong className="species-count">{formatInteger(count)}</strong>
                  </div>
                );
              })}
              {speciesBreakdown.length === 0 ? <div className="empty-inline">当前观测帧没有活跃物种。</div> : null}
            </div>
          </div>

          <div className="world-panel-section">
            <div className="world-section-head">
              <div>
                <p className="panel-label">近期扰动</p>
                <h4>最新事件</h4>
              </div>
              <span className="inline-chip">{formatInteger(observedSnapshot?.recentEvents.length)} 条</span>
            </div>
            <div className="event-list">
              {(observedSnapshot?.recentEvents ?? []).map((event) => (
                <article className={`event-row ${event.emphasis}`} key={event.id}>
                  <div className="event-row-head">
                    <span className="event-tick">T{event.tick}</span>
                    <h4>{event.headline}</h4>
                  </div>
                  <p>{event.detail}</p>
                </article>
              ))}
              {(observedSnapshot?.recentEvents ?? []).length === 0 ? (
                <div className="empty-inline">当前观测帧没有事件记录。</div>
              ) : null}
            </div>
          </div>
        </section>

        <section className="world-intel-panel world-lineage-panel">
          <div className="world-panel-head">
            <div className="world-panel-title">
              <p className="panel-label">谱系情报</p>
              <h3>物种明细</h3>
            </div>
          </div>

          <div className="species-evolution-detail-list">
            {speciesBreakdown.map(({ speciesId, count, descriptor, evolution }) => {
              const population = evolution?.population ?? count;
              const populationShare = totalObservedPopulation > 0 ? population / totalObservedPopulation : 0;
              const traitRows = buildTraitRows(evolution?.avgGenome);

              return (
                <article className="species-evolution-card" key={speciesId}>
                  <div className="species-evolution-head">
                    <div className="species-label">
                      <span className="species-color" style={{ backgroundColor: descriptor?.color ?? "#ffffff" }} />
                      <span>{descriptor?.label ?? speciesId}</span>
                    </div>
                    <span className="species-evolution-chip">{formatInteger(population)}</span>
                  </div>

                  <dl className="species-evolution-meta">
                    <div>
                      <dt>种群占比</dt>
                      <dd>{formatPercent(populationShare)}</dd>
                    </div>
                    <div>
                      <dt>平均代数</dt>
                      <dd>{formatDecimal(evolution?.avgGeneration, 1)}</dd>
                    </div>
                    <div>
                      <dt>适应分化</dt>
                      <dd>{formatDecimal(evolution?.adaptiveDiversity, 2)}</dd>
                    </div>
                  </dl>

                  <div className="trait-list species-trait-list">
                    {traitRows.map((trait) => (
                      <div className="trait-row" key={trait.key}>
                        <span>{trait.label}</span>
                        <div className="trait-bar">
                          <span style={{ width: `${trait.ratio * 100}%` }} />
                        </div>
                        <strong>{trait.value === null ? "--" : formatDecimal(trait.value, 2)}</strong>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
            {speciesBreakdown.length === 0 ? <div className="empty-inline">当前没有可展示的谱系数据。</div> : null}
          </div>
        </section>
      </section>

      <EvolutionTimeline
        analyses={analysisTimeline}
        latestAnalysis={analysis}
        events={events}
        observedSnapshot={observedSnapshot}
        selectedTick={selectedAnalysisTick}
        onSelectTick={handleSelectTimelineTick}
      />

      <section className="diagnostic-zone world-evidence-layout">
        <section className="diagnostic-panel">
          <div className="surface-header">
            <div>
              <p className="panel-label">日志反馈环</p>
              <h3>持续诊断</h3>
            </div>
            <span className="surface-status">
              {focusedAnalysis
                ? `${focusedWindowLabel} / ${stabilityLabels[focusedAnalysis.stability]} / ${focusedAnalysis.healthScore}`
                : "等待诊断"}
            </span>
          </div>
          <p className="section-copy">这里不再重复顶部摘要，只展开当前窗口的发现、建议和指标变化。</p>

          {focusedAnalysis ? (
            <>
              <p className="diagnostic-brief">
                主导物种 {focusedDominantSpeciesLabel}，当前窗口累计 {formatInteger(focusedAnalysis.findings.length)} 条发现、
                {formatInteger(focusedAnalysis.recommendations.length)} 条建议、
                {formatInteger(focusedAnalysis.recentEventIds.length)} 个证据事件。
              </p>

              <div className="analysis-section">
                <div className="rail-heading">
                  <p className="panel-label">关键发现</p>
                  <h3>问题切片</h3>
                </div>
                <div className="analysis-findings">
                  {focusedAnalysis.findings.map((finding) => (
                    <article className={`analysis-card ${finding.severity}`} key={finding.id}>
                      <div className="analysis-card-top">
                        <span>{finding.kind}</span>
                        <span>{finding.metric}</span>
                      </div>
                      <h4>{finding.title}</h4>
                      <p>{finding.summary}</p>
                    </article>
                  ))}
                  {focusedAnalysis.findings.length === 0 ? <div className="empty-panel">当前窗口没有额外发现。</div> : null}
                </div>
              </div>

              <div className="analysis-section">
                <div className="rail-heading">
                  <p className="panel-label">建议动作</p>
                  <h3>下一轮优化</h3>
                </div>
                <div className="analysis-recommendations">
                  {focusedAnalysis.recommendations.map((recommendation) => (
                    <article className="recommendation-row" key={recommendation.id}>
                      <div className="priority-badge">{priorityLabels[recommendation.priority]}</div>
                      <div>
                        <h4>{recommendation.action}</h4>
                        <p>{recommendation.rationale}</p>
                      </div>
                    </article>
                  ))}
                  {focusedAnalysis.recommendations.length === 0 ? <div className="empty-panel">当前窗口没有新增建议动作。</div> : null}
                </div>
              </div>

              <dl className="delta-grid">
                <div>
                  <dt>生命体变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.livingAgents)}</dd>
                </div>
                <div>
                  <dt>平均能量变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.avgEnergy)}</dd>
                </div>
                <div>
                  <dt>资源变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.totalResources)}</dd>
                </div>
                <div>
                  <dt>出生变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.births)}</dd>
                </div>
                <div>
                  <dt>死亡变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.deaths)}</dd>
                </div>
                <div>
                  <dt>多样性变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.biodiversity)}</dd>
                </div>
                <div>
                  <dt>支配占比变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.dominanceRatio)}</dd>
                </div>
                <div>
                  <dt>适应多样性变化</dt>
                  <dd>{formatSigned(focusedAnalysis.metricDelta.adaptiveDiversity)}</dd>
                </div>
              </dl>
            </>
          ) : (
            <div className="empty-panel">诊断生成中，等待一个完整采样窗口。</div>
          )}
        </section>

        <section className="log-panel">
          <div className="surface-header">
            <div>
              <p className="panel-label">结构化事件</p>
              <h3>观测日志</h3>
            </div>
            <span className="surface-status">{formatInteger(events.length)} 条事件</span>
          </div>
          <p className="section-copy">日志把模拟事件、命令、性能采样和诊断更新统一落为可搜索的时间序列。</p>

          <div className="telemetry-list">
            {events.map((event) => (
              <article className={`telemetry-item ${event.level}`} key={event.id}>
                <div className="telemetry-head">
                  <div className="telemetry-tags">
                    <span className="telemetry-tag">{event.source}</span>
                    <span className="telemetry-tag">{event.category}</span>
                    <span className="telemetry-tag">T{event.tick}</span>
                  </div>
                  <time className="telemetry-time">{formatEventTime(event)}</time>
                </div>
                <h4>{event.message}</h4>
                {event.detail ? <p>{event.detail}</p> : null}
                <div className="telemetry-metrics">
                  {event.metrics?.livingAgents !== undefined ? (
                    <span>生命体 {formatInteger(event.metrics.livingAgents)}</span>
                  ) : null}
                  {event.metrics?.avgEnergy !== undefined ? <span>能量 {formatDecimal(event.metrics.avgEnergy, 1)}</span> : null}
                  {event.metrics?.biodiversity !== undefined ? (
                    <span>多样性 {formatDecimal(event.metrics.biodiversity, 2)}</span>
                  ) : null}
                  {event.metrics?.tickDurationMs !== undefined ? (
                    <span>Tick {formatDecimal(event.metrics.tickDurationMs, 1)}ms</span>
                  ) : null}
                  {event.metrics?.snapshotBytes !== undefined ? (
                    <span>快照 {formatInteger(Math.round(event.metrics.snapshotBytes / 1024))}KB</span>
                  ) : null}
                  {event.refs?.commandType ? <span>命令 {event.refs.commandType}</span> : null}
                </div>
              </article>
            ))}

            {events.length === 0 ? <div className="empty-panel">当前还没有结构化日志。</div> : null}
          </div>
        </section>
      </section>
    </main>
  );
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

function formatPercent(value: number): string {
  return `${(value * 100).toLocaleString("zh-CN", {
    minimumFractionDigits: value > 0 && value < 0.1 ? 1 : 0,
    maximumFractionDigits: 1,
  })}%`;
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

function clampRatio(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function formatEventTime(event: WorldLogEvent): string {
  const date = new Date(event.timestamp);

  return `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}:${date
    .getSeconds()
    .toString()
    .padStart(2, "0")}`;
}
