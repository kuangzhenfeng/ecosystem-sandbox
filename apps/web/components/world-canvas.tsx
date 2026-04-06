"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { WorldSnapshot } from "@sandbox/shared";

interface WorldCanvasProps {
  snapshot: WorldSnapshot | null;
  interactive: boolean;
  toolLabel: string;
  onInteract?: (position: { x: number; y: number }) => void;
}

const terrainPalette: Record<number, [number, number, number]> = {
  0: [26, 30, 34],
  1: [24, 50, 77],
  2: [20, 61, 48],
  3: [78, 83, 90],
  4: [72, 54, 42],
};

function clampColor(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const normalized = value.length === 3 ? value.split("").map((token) => `${token}${token}`).join("") : value;

  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

export function WorldCanvas({ snapshot, interactive, toolLabel, onInteract }: WorldCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(null);

  const speciesPalette = useMemo(
    () =>
      new Map(snapshot?.species.map((species) => [species.id, hexToRgb(species.color)]) ?? []),
    [snapshot?.species],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot) {
      return;
    }

    canvas.width = snapshot.width;
    canvas.height = snapshot.height;
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    const image = context.createImageData(snapshot.width, snapshot.height);
    const data = image.data;
    const grid = snapshot.grid;

    for (let index = 0; index < snapshot.width * snapshot.height; index += 1) {
      const terrain = grid?.terrain[index] ?? 0;
      const base = terrainPalette[terrain] ?? ([26, 30, 34] as const);
      const fertility = (grid?.fertility[index] ?? 0) / 255;
      const resources = (grid?.resources[index] ?? 0) / 255;
      const hazard = (grid?.hazard[index] ?? 0) / 255;
      const offset = index * 4;

      data[offset] = clampColor(base[0] + resources * 40 + fertility * 16 + hazard * 62);
      data[offset + 1] = clampColor(base[1] + resources * 68 + fertility * 22 - hazard * 16);
      data[offset + 2] = clampColor(base[2] + resources * 18 + hazard * 28);
      data[offset + 3] = 255;
    }

    for (const agent of snapshot.agents) {
      const offset = (agent.y * snapshot.width + agent.x) * 4;
      const color = speciesPalette.get(agent.speciesId) ?? [255, 255, 255];
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
      data[offset + 3] = 255;
    }

    context.putImageData(image, 0, 0);

    if (hoverCell && interactive) {
      context.strokeStyle = "rgba(239, 244, 239, 0.92)";
      context.lineWidth = 1;
      context.strokeRect(hoverCell.x + 0.5, hoverCell.y + 0.5, 1, 1);
    }
  }, [hoverCell, interactive, snapshot, speciesPalette]);

  function mapPointer(event: { currentTarget: EventTarget & HTMLCanvasElement; clientX: number; clientY: number }) {
    if (!snapshot) {
      return null;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.floor(((event.clientX - bounds.left) / bounds.width) * snapshot.width);
    const y = Math.floor(((event.clientY - bounds.top) / bounds.height) * snapshot.height);

    return {
      x: Math.max(0, Math.min(snapshot.width - 1, x)),
      y: Math.max(0, Math.min(snapshot.height - 1, y)),
    };
  }

  return (
    <section className="stage-shell">
      <div className="stage-topbar">
        <div className="stage-title">
          <p className="panel-label">主舞台</p>
          <h2>{snapshot?.name ?? "正在连接世界"}</h2>
        </div>
        <div className="stage-badges">
          <span className="stage-badge">{interactive ? `交互 / ${toolLabel}` : "回放浏览"}</span>
          <span className="stage-badge">{snapshot ? `T${snapshot.stats.tick}` : "等待首帧"}</span>
        </div>
      </div>

      <div className="canvas-frame">
        <canvas
          ref={canvasRef}
          className="world-canvas"
          onPointerMove={(event) => {
            const cell = mapPointer(event);
            setHoverCell(cell);
          }}
          onPointerLeave={() => {
            setHoverCell(null);
          }}
          onClick={(event) => {
            const cell = mapPointer(event);
            if (cell && interactive && onInteract) {
              onInteract(cell);
            }
          }}
        />
        <div className="canvas-overlay" aria-hidden="true" />
        <div className="canvas-glow" aria-hidden="true" />
      </div>

      <div className="stage-footer">
        <span>{hoverCell ? `像素 ${hoverCell.x}, ${hoverCell.y}` : "悬停查看坐标"}</span>
        <span>{snapshot ? `${snapshot.width} × ${snapshot.height}` : "等待画布尺寸"}</span>
        <span>{snapshot ? `${snapshot.agents.length} 个活跃像素` : "等待世界接入"}</span>
      </div>
    </section>
  );
}
