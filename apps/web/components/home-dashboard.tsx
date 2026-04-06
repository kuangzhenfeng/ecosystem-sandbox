"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { WorldSummary } from "@sandbox/shared";
import { getApiBaseUrl } from "./api";

const integerFormatter = new Intl.NumberFormat("zh-CN");

export function HomeDashboard() {
  const [worlds, setWorlds] = useState<WorldSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  const featuredWorld = worlds.find((world) => world.running) ?? worlds[0] ?? null;
  const runningWorlds = worlds.filter((world) => world.running).length;
  const pausedWorlds = Math.max(0, worlds.length - runningWorlds);
  const totalAgents = worlds.reduce((sum, world) => sum + world.livingAgents, 0);
  const latestTick = worlds.reduce((max, world) => Math.max(max, world.tick), 0);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const response = await fetch(`${getApiBaseUrl()}/worlds`, { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`世界列表加载失败（${response.status}）`);
        }

        const payload = (await response.json()) as WorldSummary[];
        if (!cancelled) {
          setWorlds(payload);
          setError(null);
        }
      } catch (requestError) {
        if (!cancelled) {
          setError(requestError instanceof Error ? requestError.message : "世界列表加载失败。");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function createWorld() {
    setCreating(true);
    try {
      const response = await fetch(`${getApiBaseUrl()}/worlds`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          seed: Math.floor(Date.now() % 10_000),
          name: "分支世界",
          description: "基于公共生态模板派生出的可编辑沙盘分支。",
        }),
      });

      if (!response.ok) {
        throw new Error(`世界创建失败（${response.status}）`);
      }

      const payload = (await response.json()) as WorldSummary;
      await fetch(`${getApiBaseUrl()}/worlds/${payload.id}/publish`, {
        method: "POST",
      });
      router.push(`/world/${payload.id}`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "世界创建失败。");
    } finally {
      setCreating(false);
    }
  }

  return (
    <main className="overview-shell">
      <section className="overview-hero">
        <div className="overview-copy">
          <p className="eyebrow">生态沙盘 / 观测总台</p>
          <h1>生态沙盘</h1>
          <p className="overview-kicker">持续运行的二维像素生态实验台</p>
          <p className="overview-description">
            世界目录、实验入口、实时状态和诊断线索在同一张总台上对齐，进入任意世界后即可直接观测、投放与回放。
          </p>
          <div className="hero-actions">
            <button className="primary-button" onClick={createWorld} disabled={creating}>
              {creating ? "正在生成分支..." : "创建分支世界"}
            </button>
            <Link
              className="secondary-button"
              href={featuredWorld ? `/world/${featuredWorld.id}` : "/"}
              aria-disabled={!featuredWorld}
              onClick={(event) => {
                if (!featuredWorld) {
                  event.preventDefault();
                }
              }}
            >
              进入当前焦点世界
            </Link>
          </div>
        </div>

        <div className="overview-visual" aria-hidden="true">
          <div className="overview-hero-noise">
            <div className="overview-grid-field" />
            <div className="overview-orbit overview-orbit-a" />
            <div className="overview-orbit overview-orbit-b" />
            <div className="overview-pulse" />
          </div>
        </div>
      </section>

      {error ? <div className="error-panel">{error}</div> : null}

      <section className="focus-surface overview-focus-band">
        <div className="focus-surface-head">
          <div>
            <p className="panel-label">当前焦点</p>
            <h2>{featuredWorld?.name ?? "等待世界接入"}</h2>
          </div>
          <span className={`status-chip ${featuredWorld?.running ? "live" : "idle"}`}>
            {featuredWorld ? (featuredWorld.running ? "运行中" : "已暂停") : "等待数据"}
          </span>
        </div>
        <p className="focus-description">
          {featuredWorld?.description ?? "总台正在等待第一个世界完成加载，创建分支后会自动进入工作台。"}
        </p>
        <dl className="focus-signal-grid">
          <div>
            <dt>在线世界</dt>
            <dd>{formatInteger(runningWorlds)}</dd>
            <span>{loading ? "同步中" : `共 ${formatInteger(worlds.length)} 个登记世界`}</span>
          </div>
          <div>
            <dt>活跃像素</dt>
            <dd>{formatInteger(totalAgents)}</dd>
            <span>所有世界当前生命体总量</span>
          </div>
          <div>
            <dt>最新 Tick</dt>
            <dd>{formatInteger(latestTick)}</dd>
            <span>当前目录中的最高演化进度</span>
          </div>
          <div>
            <dt>暂停世界</dt>
            <dd>{formatInteger(pausedWorlds)}</dd>
            <span>可作为回放或参数比对样本</span>
          </div>
        </dl>
      </section>

      <section className="overview-body">
        <section className="directory-surface">
          <div className="surface-header">
            <div>
              <p className="eyebrow">世界目录</p>
              <h2>运行中的世界</h2>
            </div>
            <span className="surface-status">{loading ? "同步中..." : `${formatInteger(worlds.length)} 个世界`}</span>
          </div>

          {worlds.length === 0 && !loading ? (
            <div className="empty-panel">当前没有可展示的世界，请先创建一个分支世界。</div>
          ) : (
            <div className="directory-list">
              {worlds.map((world) => (
                <Link key={world.id} className="directory-row" href={`/world/${world.id}`}>
                  <div className="directory-row-main">
                    <div className="directory-row-top">
                      <span className="status-dot" data-running={world.running} />
                      <span>{world.running ? "运行中" : "已暂停"}</span>
                      {world.id === featuredWorld?.id ? <span className="inline-chip">当前焦点</span> : null}
                    </div>
                    <h3>{world.name}</h3>
                    <p>{world.description}</p>
                  </div>

                  <dl className="directory-stats">
                    <div>
                      <dt>画布</dt>
                      <dd>
                        {world.width} × {world.height}
                      </dd>
                    </div>
                    <div>
                      <dt>生命体</dt>
                      <dd>{formatInteger(world.livingAgents)}</dd>
                    </div>
                    <div>
                      <dt>Tick</dt>
                      <dd>{formatInteger(world.tick)}</dd>
                    </div>
                  </dl>

                  <span className="directory-link">进入工作台</span>
                </Link>
              ))}
            </div>
          )}
        </section>

        <aside className="overview-rail">
          <section className="rail-section">
            <div className="rail-heading">
              <p className="panel-label">实验流程</p>
              <h3>推荐操作顺序</h3>
            </div>
            <div className="step-list">
              <article className="step-item">
                <span className="step-index">01</span>
                <div>
                  <h4>创建分支世界</h4>
                  <p>不要在公共世界上做高频试验，先拉起一个分支世界作为独立样本。</p>
                </div>
              </article>
              <article className="step-item">
                <span className="step-index">02</span>
                <div>
                  <h4>先看 2 到 4 个窗口</h4>
                  <p>让系统先跑出基线，再根据诊断窗口决定是生态失衡还是性能噪声。</p>
                </div>
              </article>
              <article className="step-item">
                <span className="step-index">03</span>
                <div>
                  <h4>只改一个变量</h4>
                  <p>只调整倍率、资源、单一物种或灾害中的一个维度，便于日志回溯归因。</p>
                </div>
              </article>
              <article className="step-item">
                <span className="step-index">04</span>
                <div>
                  <h4>回到诊断带复核</h4>
                  <p>优先核对分析窗口、最近事件和结构化指标，而不是只看画布表象。</p>
                </div>
              </article>
            </div>
          </section>

          <section className="rail-section">
            <div className="rail-heading">
              <p className="panel-label">界面分层</p>
              <h3>总台如何分工</h3>
            </div>
            <div className="info-list">
              <article className="info-item">
                <h4>世界大厅</h4>
                <p>用来对齐目录、运行状态和实验入口，先决定要看哪个世界。</p>
              </article>
              <article className="info-item">
                <h4>世界工作台</h4>
                <p>主舞台显示像素生态，右侧情报栏负责种群、回放与近期扰动。</p>
              </article>
              <article className="info-item">
                <h4>诊断底带</h4>
                <p>把 `analysis + events` 压缩成可验证结论，方便复盘或继续接模型分析。</p>
              </article>
            </div>
          </section>

          <section className="rail-section">
            <div className="rail-heading">
              <p className="panel-label">运行边界</p>
              <h3>当前系统事实</h3>
            </div>
            <div className="info-list">
              <article className="info-item">
                <h4>服务端权威仿真</h4>
                <p>前端只负责观察与命令，世界推进、回放和日志全部由服务端维护。</p>
              </article>
              <article className="info-item">
                <h4>结构化日志诊断</h4>
                <p>结论来自确定性指标和事件窗口，不是伪造的大模型式摘要。</p>
              </article>
              <article className="info-item">
                <h4>全链路中文界面</h4>
                <p>从世界入口到调试和诊断都使用中文，减少实验过程中的上下文切换。</p>
              </article>
            </div>
          </section>
        </aside>
      </section>
    </main>
  );
}

function formatInteger(value: number): string {
  return integerFormatter.format(value);
}
