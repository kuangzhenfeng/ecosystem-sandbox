"use client";

import { startTransition, useEffect, useState } from "react";
import type { WorldAnalysisReport, WorldCommand, WorldLogEvent, WorldSnapshot, WorldStreamMessage } from "@sandbox/shared";
import { getApiBaseUrl, getWebSocketUrl } from "./api";

const diagnosticsLimit = 48;
const analysisHistoryLimit = 24;

interface StreamState {
  snapshot: WorldSnapshot | null;
  replays: WorldSnapshot[];
  events: WorldLogEvent[];
  analysis: WorldAnalysisReport | null;
  analyses: WorldAnalysisReport[];
  connected: boolean;
  pending: boolean;
  error: string | null;
  sendCommand: (command: WorldCommand) => Promise<void>;
  refreshReplays: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
}

function mergeSnapshot(previous: WorldSnapshot | null, incoming: WorldSnapshot): WorldSnapshot {
  if (!previous || incoming.grid || !previous.grid) {
    return incoming;
  }

  return { ...incoming, grid: previous.grid };
}

function mergeEvent(previous: WorldLogEvent[], incoming: WorldLogEvent): WorldLogEvent[] {
  const next = [incoming, ...previous.filter((event) => event.id !== incoming.id)];
  return next.slice(0, diagnosticsLimit);
}

function mergeAnalysis(previous: WorldAnalysisReport[], incoming: WorldAnalysisReport): WorldAnalysisReport[] {
  const next = [...previous.filter((entry) => entry.windowEndTick !== incoming.windowEndTick), incoming].sort(
    (left, right) => left.windowEndTick - right.windowEndTick,
  );

  return next.slice(-analysisHistoryLimit);
}

export function useWorldStream(worldId: string): StreamState {
  const [snapshot, setSnapshot] = useState<WorldSnapshot | null>(null);
  const [replays, setReplays] = useState<WorldSnapshot[]>([]);
  const [events, setEvents] = useState<WorldLogEvent[]>([]);
  const [analysis, setAnalysis] = useState<WorldAnalysisReport | null>(null);
  const [analyses, setAnalyses] = useState<WorldAnalysisReport[]>([]);
  const [connected, setConnected] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | null = null;
    const onMessage = (event: MessageEvent<string>) => {
      try {
        const data = JSON.parse(event.data) as WorldStreamMessage;
        if (data.type === "snapshot") {
          startTransition(() => {
            setSnapshot((previous) => mergeSnapshot(previous, data.payload));
          });
        }

        if (data.type === "telemetry") {
          setEvents((previous) => mergeEvent(previous, data.payload));
        }

        if (data.type === "analysis") {
          setAnalysis(data.payload);
          setAnalyses((previous) => mergeAnalysis(previous, data.payload));
        }

        setConnected(true);
        setError(null);
      } catch (parseError) {
        setError(parseError instanceof Error ? parseError.message : "WebSocket 消息解析失败。");
      }
    };

    async function bootstrap() {
      setPending(true);
      try {
        const [stateResponse, replayResponse, eventResponse, analysisResponse, analysesResponse] = await Promise.all([
          fetch(`${getApiBaseUrl()}/worlds/${worldId}/state?grid=1`, { cache: "no-store" }),
          fetch(`${getApiBaseUrl()}/worlds/${worldId}/replays`, { cache: "no-store" }),
          fetch(`${getApiBaseUrl()}/worlds/${worldId}/events?limit=${diagnosticsLimit}`, { cache: "no-store" }),
          fetch(`${getApiBaseUrl()}/worlds/${worldId}/analysis`, { cache: "no-store" }),
          fetch(`${getApiBaseUrl()}/worlds/${worldId}/analyses?limit=${analysisHistoryLimit}`, { cache: "no-store" }),
        ]);

        if (!stateResponse.ok) {
          throw new Error(`世界状态请求失败（${stateResponse.status}）`);
        }
        if (!replayResponse.ok) {
          throw new Error(`回放请求失败（${replayResponse.status}）`);
        }
        if (!eventResponse.ok) {
          throw new Error(`日志请求失败（${eventResponse.status}）`);
        }
        if (!analysisResponse.ok) {
          throw new Error(`诊断请求失败（${analysisResponse.status}）`);
        }
        if (!analysesResponse.ok) {
          throw new Error(`诊断时间轴请求失败（${analysesResponse.status}）`);
        }

        const [statePayload, replayPayload, eventPayload, analysisPayload, analysesPayload] = (await Promise.all([
          stateResponse.json(),
          replayResponse.json(),
          eventResponse.json(),
          analysisResponse.json(),
          analysesResponse.json(),
        ])) as [WorldSnapshot, WorldSnapshot[], WorldLogEvent[], WorldAnalysisReport | null, WorldAnalysisReport[]];

        if (cancelled) {
          return;
        }

        setSnapshot(statePayload);
        setReplays(replayPayload);
        setEvents(eventPayload);
        setAnalysis(analysisPayload);
        setAnalyses(analysesPayload);
        setError(null);

        socket = new WebSocket(getWebSocketUrl(`/worlds/${worldId}/stream`));
        socket.addEventListener("message", onMessage);
        socket.addEventListener("open", () => {
          setConnected(true);
        });
        socket.addEventListener("close", () => {
          setConnected(false);
        });
        socket.addEventListener("error", () => {
          setConnected(false);
          setError("实时连接已断开。");
        });
      } catch (requestError) {
        if (!cancelled) {
          setError(requestError instanceof Error ? requestError.message : "世界加载失败。");
          setConnected(false);
        }
      } finally {
        if (!cancelled) {
          setPending(false);
        }
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
      if (socket) {
        socket.removeEventListener("message", onMessage);
        socket.close();
      }
    };
  }, [worldId]);

  async function refreshReplays(): Promise<void> {
    const response = await fetch(`${getApiBaseUrl()}/worlds/${worldId}/replays`, {
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`回放请求失败（${response.status}）`);
    }

    const payload = (await response.json()) as WorldSnapshot[];
    setReplays(payload);
  }

  async function refreshDiagnostics(): Promise<void> {
    const [eventResponse, analysisResponse, analysesResponse] = await Promise.all([
      fetch(`${getApiBaseUrl()}/worlds/${worldId}/events?limit=${diagnosticsLimit}`, {
        cache: "no-store",
      }),
      fetch(`${getApiBaseUrl()}/worlds/${worldId}/analysis`, {
        cache: "no-store",
      }),
      fetch(`${getApiBaseUrl()}/worlds/${worldId}/analyses?limit=${analysisHistoryLimit}`, {
        cache: "no-store",
      }),
    ]);

    if (!eventResponse.ok) {
      throw new Error(`日志请求失败（${eventResponse.status}）`);
    }
    if (!analysisResponse.ok) {
      throw new Error(`诊断请求失败（${analysisResponse.status}）`);
    }
    if (!analysesResponse.ok) {
      throw new Error(`诊断时间轴请求失败（${analysesResponse.status}）`);
    }

    const [eventPayload, analysisPayload, analysesPayload] = (await Promise.all([
      eventResponse.json(),
      analysisResponse.json(),
      analysesResponse.json(),
    ])) as [WorldLogEvent[], WorldAnalysisReport | null, WorldAnalysisReport[]];

    setEvents(eventPayload);
    setAnalysis(analysisPayload);
    setAnalyses(analysesPayload);
  }

  async function sendCommand(command: WorldCommand): Promise<void> {
    const response = await fetch(`${getApiBaseUrl()}/worlds/${worldId}/commands`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
    });

    if (!response.ok) {
      throw new Error(`指令被拒绝（${response.status}）`);
    }

    const payload = (await response.json()) as WorldSnapshot;
    setSnapshot((previous) => mergeSnapshot(previous, payload));
    await refreshDiagnostics();
  }

  return {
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
  };
}
