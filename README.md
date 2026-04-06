# 生态沙盘

可视化生态沙盘原型。系统以二维像素世界承载生态演化，由服务端确定性仿真驱动，前端负责观测、控制与诊断展示。

## 项目概览

- 中文界面，面向生态实验、运行观测和问题排查
- 核心链路覆盖世界大厅、世界详情、实时画布、结构化日志和诊断输出
- 诊断采用“结构化日志 + 确定性规则分析”，不依赖伪自然语言总结

## 界面展示

世界大厅负责对齐目录、入口和运行态；世界工作台把实时画布、干预面板和诊断证据放在同一张工作界面里。

![生态沙盘世界大厅](docs/images/readme-home.png)

| 世界工作台 | 诊断视角 |
| --- | --- |
| ![世界工作台总览](docs/images/readme-world-overview.png) | ![世界诊断面板](docs/images/readme-world-diagnostics.png) |

## 仓库结构

- `apps/web`：Next.js 前端，负责大厅、世界详情、实时画布和诊断台
- `services/api`：Fastify API 与 WebSocket 推流服务，负责世界注册、命令入口、日志落盘和诊断分发
- `services/sim`：确定性二维生态仿真引擎，负责 tick 推进、物种行为、世界快照和遥测事件
- `packages/shared`：前后端共享类型、默认配置、协议和工具函数

## 快速启动

1. 安装依赖：`npm install`
2. 启动前端和 API：`npm run dev`
3. 打开前端：`http://localhost:3000`

默认 API 地址为 `http://localhost:4001`，可通过 `NEXT_PUBLIC_API_BASE_URL` 覆盖。

## 常用命令

- 本地联调：`npm run dev`
- 单独启动前端：`npm run dev --workspace @sandbox/web`
- 单独启动 API：`npm run dev --workspace @sandbox/api`
- 全量构建：`npm run build`
- 仿真测试：`npm test`
- 生产启动 API：`npm run start --workspace @sandbox/api`
- 生产启动前端：`npm run start --workspace @sandbox/web`

## 文档入口

- [日志与诊断系统](docs/telemetry-and-analysis.md)
- [新世界排障手册](docs/world-debugging.md)
