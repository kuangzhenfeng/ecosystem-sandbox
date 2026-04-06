import {
  clamp,
  createId,
  type WorldAnalysisFinding,
  type WorldAnalysisRecommendation,
  type WorldAnalysisReport,
  type WorldLogEvent,
  type WorldSnapshot,
  type WorldStats,
} from "@sandbox/shared";

interface AnalyzeWorldInput {
  snapshot: WorldSnapshot;
  events: WorldLogEvent[];
  runId: string;
  windowSize?: number;
}

interface MetricFrame {
  tick: number;
  livingAgents: number;
  avgEnergy: number;
  totalResources: number;
  births: number;
  deaths: number;
  biodiversity: number;
  dominanceRatio: number;
  dominantSpeciesId: string | null;
  avgResourcesPerCell: number;
  adaptiveDiversity: number;
  avgGeneration: number;
}

export function analyzeWorldTelemetry({
  snapshot,
  events,
  runId,
  windowSize = 240,
}: AnalyzeWorldInput): WorldAnalysisReport {
  const windowStartTick = Math.max(0, snapshot.tick - windowSize);
  const windowEvents = events.filter((event) => event.tick >= windowStartTick && event.tick <= snapshot.tick);
  const metricFrames = windowEvents
    .filter((event) => event.type === "world.metrics")
    .map((event) => metricFrameFromEvent(event))
    .filter((frame): frame is MetricFrame => frame !== null);
  const currentFrame = metricFrameFromStats(snapshot.stats, snapshot.width, snapshot.height);
  const firstFrame = metricFrames[0] ?? currentFrame;
  const lastFrame = metricFrames[metricFrames.length - 1] ?? currentFrame;
  const eventIds = windowEvents.slice(-8).map((event) => event.id).reverse();
  const speciesLabels = new Map(snapshot.species.map((species) => [species.id, species.label]));
  const activeSpecies = Object.values(snapshot.stats.speciesCounts).filter((count) => count > 0).length;
  const disturbanceEvents = windowEvents.filter((event) => event.type === "sim.drought" || event.type === "sim.wildfire");
  const collapseEvents = windowEvents.filter(
    (event) => event.type === "sim.collapse" || event.type === "sim.extinction",
  );
  const performanceWarnings = windowEvents.filter(
    (event) => event.type === "performance.snapshot" && event.level === "warning",
  );
  const metricDelta = {
    livingAgents: roundMetric(lastFrame.livingAgents - firstFrame.livingAgents),
    avgEnergy: roundMetric(lastFrame.avgEnergy - firstFrame.avgEnergy),
    totalResources: roundMetric(lastFrame.totalResources - firstFrame.totalResources),
    births: roundMetric(lastFrame.births - firstFrame.births),
    deaths: roundMetric(lastFrame.deaths - firstFrame.deaths),
    biodiversity: roundMetric(lastFrame.biodiversity - firstFrame.biodiversity),
    dominanceRatio: roundMetric(lastFrame.dominanceRatio - firstFrame.dominanceRatio),
    adaptiveDiversity: roundMetric(lastFrame.adaptiveDiversity - firstFrame.adaptiveDiversity),
  };
  const findings: WorldAnalysisFinding[] = [];
  const recommendations: WorldAnalysisRecommendation[] = [];

  if (activeSpecies <= 1) {
    findings.push({
      id: createId("finding-collapse", snapshot.tick),
      title: "营养级断裂",
      kind: "risk",
      severity: "critical",
      summary: "当前窗口内只剩单一活跃物种，生态已经退化为低弹性结构。",
      metric: "active_species",
      evidenceEventIds: collapseEvents.slice(-3).map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-reseed", snapshot.tick),
      priority: "now",
      action: "暂停世界并补充缺失营养级，再观察 120 Tick 的恢复曲线。",
      rationale: "单一物种垄断会持续压低多样性，使后续任何灾害都更容易触发二次崩塌。",
    });
  }

  if (lastFrame.dominanceRatio >= 0.85) {
    findings.push({
      id: createId("finding-dominance", snapshot.tick + 1),
      title: "单物种主导",
      kind: "pattern",
      severity: lastFrame.dominanceRatio >= 0.95 ? "critical" : "warning",
      summary: `${speciesLabels.get(lastFrame.dominantSpeciesId ?? "") ?? "当前优势种"} 占据过高份额，系统正在失去种群制衡。`,
      metric: "dominance_ratio",
      evidenceEventIds: windowEvents.slice(-3).map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-balance", snapshot.tick + 1),
      priority: "next",
      action: "减少优势种补投，或为被压制物种制造更有利的资源与地形窗口。",
      rationale: "先压低支配占比，再评估多样性是否能在自然演化中恢复。",
    });
  }

  if (lastFrame.biodiversity <= 0.28) {
    findings.push({
      id: createId("finding-biodiversity", snapshot.tick + 2),
      title: "多样性塌缩",
      kind: "risk",
      severity: lastFrame.biodiversity <= 0.2 ? "critical" : "warning",
      summary: "活跃物种虽然可能尚未全部归零，但生态冗余已经明显不足，恢复能力持续走弱。",
      metric: "biodiversity",
      evidenceEventIds: collapseEvents.slice(-3).map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-diversity", snapshot.tick + 2),
      priority: lastFrame.biodiversity <= 0.2 ? "now" : "next",
      action: "冻结当前窗口作为失衡样本，优先压低优势种扩张速度，再恢复被压制营养级。",
      rationale: "多样性一旦跌破低阈值，世界会更依赖单一规则维持表面稳定，后续会更难恢复。",
    });
  }

  if (lastFrame.avgResourcesPerCell < 3.2 || metricDelta.totalResources < -4000) {
    findings.push({
      id: createId("finding-resource", snapshot.tick + 3),
      title: "资源面承压",
      kind: "risk",
      severity: lastFrame.avgResourcesPerCell < 2.4 ? "critical" : "warning",
      summary: "单位网格可用资源偏低，后续繁殖与迁徙会更容易转化为死亡浪涌。",
      metric: "avg_resources_per_cell",
      evidenceEventIds: disturbanceEvents.slice(-3).map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-resource", snapshot.tick + 3),
      priority: "now",
      action: "降低灾害干预频率，优先在低资源区补植资源，再观察资源回升斜率。",
      rationale: "资源曲线如果不能先止跌，任何扩种都会转化成更高的死亡成本。",
    });
  }

  const energyStress = lastFrame.avgEnergy < 42 || (lastFrame.avgEnergy < 55 && metricDelta.avgEnergy < -6);
  const mortalityStress = metricDelta.deaths > Math.max(metricDelta.births * 1.2, 36);

  if (energyStress || mortalityStress) {
    findings.push({
      id: createId("finding-mortality", snapshot.tick + 4),
      title: "存活压力抬升",
      kind: "risk",
      severity: metricDelta.deaths > metricDelta.births * 1.5 ? "critical" : "warning",
      summary: "平均能量下滑且死亡增速偏快，说明系统正在用死亡换平衡。",
      metric: "mortality_ratio",
      evidenceEventIds: windowEvents
        .filter((event) => event.type === "world.metrics" || event.type === "sim.birth")
        .slice(-4)
        .map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-stability", snapshot.tick + 4),
      priority: "next",
      action: "将世界倍率降到 0.5x 或 1x，固定参数对比 2 个窗口，再决定是否调整物种阈值。",
      rationale: "先确认问题是结构性失衡还是短时扰动，再进入参数改写。",
    });
  }

  if (performanceWarnings.length >= 2) {
    findings.push({
      id: createId("finding-performance", snapshot.tick + 5),
      title: "性能采样持续告警",
      kind: "risk",
      severity: performanceWarnings.length >= 4 ? "critical" : "warning",
      summary: "快照与 Tick 采样已经连续进入告警区间，说明种群规模和观测成本正在共同抬升。",
      metric: "tick_duration_ms",
      evidenceEventIds: performanceWarnings.slice(-4).map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-performance", snapshot.tick + 5),
      priority: "next",
      action: "先压低峰值种群和快照体积，再继续做生态调参，避免性能噪声掩盖规则问题。",
      rationale: "如果性能和生态失衡同时放大，日志会变得更难归因。",
    });
  }

  if (disturbanceEvents.length > 0) {
    findings.push({
      id: createId("finding-disturbance", snapshot.tick + 6),
      title: "外部扰动仍在影响窗口",
      kind: "pattern",
      severity: disturbanceEvents.length >= 2 ? "warning" : "info",
      summary: "近期存在干旱或野火事件，当前状态不能直接视为稳定平衡。",
      metric: "disturbance_count",
      evidenceEventIds: disturbanceEvents.slice(-4).map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-replay", snapshot.tick + 6),
      priority: "watch",
      action: "回看最近灾害窗口，并比较灾前与灾后 120 Tick 的物种与资源差分。",
      rationale: "要判断问题来自规则本身还是灾害触发链，就需要保留同窗口的前后截面。",
    });
  }

  if (lastFrame.avgGeneration >= 3 && lastFrame.adaptiveDiversity <= 0.05) {
    findings.push({
      id: createId("finding-adaptation", snapshot.tick + 7),
      title: "谱系适应收缩",
      kind: "risk",
      severity: lastFrame.adaptiveDiversity <= 0.03 && lastFrame.dominanceRatio >= 0.9 ? "critical" : "warning",
      summary: "平均代数已经抬升，但适应多样性偏低，说明繁衍正在向单一路线收敛，后续更容易被优势种锁死。",
      metric: "adaptive_diversity",
      evidenceEventIds: windowEvents
        .filter((event) => event.type === "sim.adaptation" || event.type === "world.metrics")
        .slice(-4)
        .map((event) => event.id),
    });
    recommendations.push({
      id: createId("recommend-adaptation", snapshot.tick + 7),
      priority: lastFrame.adaptiveDiversity <= 0.03 ? "now" : "next",
      action: "保留当前谱系样本，并为受压制物种提供新的资源斑块，观察适应多样性能否回升。",
      rationale: "如果代数增加但适应方向越来越单一，系统会更依赖少数成功谱系维持表面平衡。",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: createId("finding-stable", snapshot.tick + 5),
      title: "系统暂时稳定",
      kind: "opportunity",
      severity: "info",
      summary: "没有检测到显著失衡信号，可以把当前参数视为基线组继续实验。",
      metric: "health_score",
      evidenceEventIds: eventIds,
    });
    recommendations.push({
      id: createId("recommend-baseline", snapshot.tick + 5),
      priority: "watch",
      action: "冻结当前参数作为对照组，再在分支世界做单变量实验。",
      rationale: "先保留一条稳定时间线，后续任何优化才有清晰比较对象。",
    });
  }

  const biodiversityPenalty = (1 - lastFrame.biodiversity) * 28;
  const dominancePenalty = lastFrame.dominanceRatio * 24;
  const resourcePenalty = Math.max(0, 4.2 - lastFrame.avgResourcesPerCell) * 6;
  const energyPenalty = Math.max(0, 48 - lastFrame.avgEnergy) * 0.55;
  const mortalityPenalty = Math.max(0, metricDelta.deaths - metricDelta.births) * 0.03;
  const adaptationPenalty = Math.max(0, 0.08 - lastFrame.adaptiveDiversity) * 140;
  const disturbancePenalty = disturbanceEvents.length * 4 + collapseEvents.length * 8 + performanceWarnings.length * 3;
  const structuralPressureFloor =
    activeSpecies <= 1
      ? 58
      : lastFrame.dominanceRatio >= 0.95 || lastFrame.biodiversity <= 0.2
        ? 52
        : (lastFrame.dominanceRatio >= 0.9 && lastFrame.adaptiveDiversity <= 0.05) ||
            lastFrame.biodiversity <= 0.28 ||
            performanceWarnings.length >= 2
          ? 34
          : 0;
  let pressureIndex = clamp(
    Number(
      (
        biodiversityPenalty * 0.24 +
        dominancePenalty * 0.26 +
        resourcePenalty * 0.2 +
        energyPenalty * 0.18 +
        mortalityPenalty * 0.12 +
        disturbancePenalty * 0.1 +
        adaptationPenalty * 0.14
      ).toFixed(2),
    ),
    0,
    100,
  );
  pressureIndex = Math.max(pressureIndex, structuralPressureFloor);
  const healthScore = clamp(Math.round(100 - pressureIndex), 0, 100);
  const stability = resolveStability({
    activeSpecies,
    biodiversity: lastFrame.biodiversity,
    dominanceRatio: lastFrame.dominanceRatio,
    healthScore,
    collapseEventCount: collapseEvents.length,
    performanceWarningCount: performanceWarnings.length,
    adaptiveDiversity: lastFrame.adaptiveDiversity,
    avgGeneration: lastFrame.avgGeneration,
  });
  const dominantLabel = speciesLabels.get(lastFrame.dominantSpeciesId ?? "") ?? "暂无";
  const summary = buildSummary({
    healthScore,
    stability,
    dominantLabel,
    dominanceRatio: lastFrame.dominanceRatio,
    activeSpecies,
    biodiversity: lastFrame.biodiversity,
    performanceWarningCount: performanceWarnings.length,
    adaptiveDiversity: lastFrame.adaptiveDiversity,
  });
  const aiBrief = [
    `诊断窗口 T${windowStartTick}-T${snapshot.tick}，健康评分 ${healthScore}。`,
    `当前主导物种为 ${dominantLabel}，支配占比 ${Math.round(lastFrame.dominanceRatio * 100)}%，多样性 ${lastFrame.biodiversity.toFixed(2)}。`,
    `平均代数 ${lastFrame.avgGeneration.toFixed(1)}，适应多样性 ${lastFrame.adaptiveDiversity.toFixed(2)}。`,
    `主要结论：${findings
      .slice(0, 3)
      .map((finding) => finding.title)
      .join("、")}。`,
    `建议优先执行：${recommendations[0]?.action ?? "继续观察并保留对照日志。"}。`,
  ].join("");

  return {
    worldId: snapshot.worldId,
    runId,
    generatedAt: new Date().toISOString(),
    windowStartTick,
    windowEndTick: snapshot.tick,
    healthScore,
    stability,
    summary,
    aiBrief,
    dominantSpeciesId: lastFrame.dominantSpeciesId,
    biodiversity: lastFrame.biodiversity,
    adaptiveDiversity: lastFrame.adaptiveDiversity,
    avgGeneration: lastFrame.avgGeneration,
    pressureIndex,
    recentEventIds: eventIds,
    findings,
    recommendations,
    metricDelta,
  };
}

function buildSummary(input: {
  healthScore: number;
  stability: WorldAnalysisReport["stability"];
  dominantLabel: string;
  dominanceRatio: number;
  activeSpecies: number;
  biodiversity: number;
  performanceWarningCount: number;
  adaptiveDiversity: number;
}): string {
  if (input.activeSpecies <= 1) {
    return `${input.dominantLabel} 已形成单物种垄断，关键营养级已经断裂，系统处于结构性崩塌窗口。`;
  }

  if (input.stability === "critical") {
    return `${input.dominantLabel} 正在以 ${Math.round(input.dominanceRatio * 100)}% 的占比压制世界，多样性仅剩 ${input.biodiversity.toFixed(2)}，系统已进入高风险窗口。`;
  }

  if (input.stability === "watch") {
    return `当前仍有 ${input.activeSpecies} 个活跃物种，但支配占比、多样性或适应多样性已经逼近失衡阈值，需要持续观察并限制优势种扩张。`;
  }

  if (input.performanceWarningCount > 0) {
    return `当前世界尚未进入结构性失衡，但已经出现性能噪声，需要结合后续窗口继续确认生态趋势。`;
  }

  if (input.adaptiveDiversity < 0.06) {
    return `当前物种仍保留结构弹性，但谱系分化偏弱，后续需要观察繁衍是否继续收敛到少数成功路线。`;
  }

  return `当前世界仍保留多物种弹性，可作为后续单变量实验的对照窗口。`;
}

function resolveStability(input: {
  activeSpecies: number;
  biodiversity: number;
  dominanceRatio: number;
  healthScore: number;
  collapseEventCount: number;
  performanceWarningCount: number;
  adaptiveDiversity: number;
  avgGeneration: number;
}): WorldAnalysisReport["stability"] {
  if (
    input.activeSpecies <= 1 ||
    input.collapseEventCount > 0 ||
    input.dominanceRatio >= 0.95 ||
    input.biodiversity <= 0.2 ||
    (input.avgGeneration >= 4 && input.adaptiveDiversity <= 0.03 && input.dominanceRatio >= 0.9)
  ) {
    return "critical";
  }

  if (
    input.healthScore < 75 ||
    input.dominanceRatio >= 0.9 ||
    input.biodiversity <= 0.28 ||
    input.performanceWarningCount >= 2 ||
    (input.avgGeneration >= 3 && input.adaptiveDiversity <= 0.05)
  ) {
    return "watch";
  }

  return "stable";
}

function metricFrameFromEvent(event: WorldLogEvent): MetricFrame | null {
  const metrics = event.metrics;
  if (!metrics) {
    return null;
  }

  return {
    tick: event.tick,
    livingAgents: Number(metrics.livingAgents ?? 0),
    avgEnergy: Number(metrics.avgEnergy ?? 0),
    totalResources: Number(metrics.totalResources ?? 0),
    births: Number(metrics.births ?? 0),
    deaths: Number(metrics.deaths ?? 0),
    biodiversity: Number(metrics.biodiversity ?? 0),
    dominanceRatio: Number(metrics.dominanceRatio ?? 0),
    dominantSpeciesId: typeof metrics.dominantSpeciesId === "string" ? metrics.dominantSpeciesId : null,
    avgResourcesPerCell: Number(metrics.avgResourcesPerCell ?? 0),
    adaptiveDiversity: Number(metrics.adaptiveDiversity ?? 0),
    avgGeneration: Number(metrics.avgGeneration ?? 0),
  };
}

function metricFrameFromStats(stats: WorldStats, width: number, height: number): MetricFrame {
  const total = Object.values(stats.speciesCounts).reduce((sum, count) => sum + count, 0);
  const dominantCount = Math.max(...Object.values(stats.speciesCounts), 0);
  const activeSpecies = Object.values(stats.speciesCounts).filter((count) => count > 0);
  let entropy = 0;

  for (const count of activeSpecies) {
    const ratio = count / Math.max(1, total);
    entropy -= ratio * Math.log(ratio);
  }

  return {
    tick: stats.tick,
    livingAgents: stats.livingAgents,
    avgEnergy: stats.avgEnergy,
    totalResources: stats.totalResources,
    births: stats.births,
    deaths: stats.deaths,
    biodiversity:
      total === 0 || activeSpecies.length <= 1 ? (total === 0 ? 0 : 0.12) : Number((entropy / Math.log(activeSpecies.length)).toFixed(2)),
    dominanceRatio: total === 0 ? 0 : Number((dominantCount / total).toFixed(2)),
    dominantSpeciesId:
      Object.entries(stats.speciesCounts).find(([, count]) => count === dominantCount)?.[0] ?? null,
    avgResourcesPerCell: Number((stats.totalResources / (width * height)).toFixed(2)),
    adaptiveDiversity: stats.evolution.adaptiveDiversity,
    avgGeneration: stats.evolution.avgGeneration,
  };
}

function roundMetric(value: number): number {
  return Number(value.toFixed(2));
}
