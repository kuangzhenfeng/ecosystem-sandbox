import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { ZodError } from "zod";
import { WorldRegistry } from "./world-registry.js";

const app = Fastify({
  logger: true,
});

const registry = new WorldRegistry();

await app.register(cors, {
  origin: true,
});

await app.register(websocket);

app.get("/health", async () => ({
  status: "ok",
  worlds: registry.listWorlds().length,
}));

app.get("/worlds", async () => registry.listWorlds());

app.post("/worlds", async (request, reply) => {
  try {
    const body = (request.body as Record<string, unknown> | null) ?? {};
    const world = registry.createWorld({
      ...(typeof body.id === "string" ? { id: body.id } : {}),
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.description === "string" ? { description: body.description } : {}),
      ...(typeof body.seed === "number" ? { seed: body.seed } : {}),
    });
    return reply.code(201).send(world);
  } catch (error) {
    return handleError(error, reply);
  }
});

app.post("/worlds/:id/publish", async (request, reply) => {
  try {
    const world = registry.publishWorld((request.params as { id: string }).id);
    return reply.send(world);
  } catch (error) {
    return handleError(error, reply);
  }
});

app.get("/worlds/:id/state", async (request, reply) => {
  try {
    const params = request.params as { id: string };
    const query = request.query as { grid?: string };
    return reply.send(registry.getState(params.id, query.grid === "1"));
  } catch (error) {
    return handleError(error, reply);
  }
});

app.get("/worlds/:id/replays", async (request, reply) => {
  try {
    const params = request.params as { id: string };
    return reply.send(registry.getReplays(params.id));
  } catch (error) {
    return handleError(error, reply);
  }
});

app.get("/worlds/:id/events", async (request, reply) => {
  try {
    const params = request.params as { id: string };
    const query = request.query as { limit?: string };
    const limit = Number(query.limit ?? 80);
    return reply.send(registry.getEvents(params.id, Number.isFinite(limit) ? limit : 80));
  } catch (error) {
    return handleError(error, reply);
  }
});

app.get("/worlds/:id/analysis", async (request, reply) => {
  try {
    const params = request.params as { id: string };
    return reply.send(registry.getLatestAnalysis(params.id));
  } catch (error) {
    return handleError(error, reply);
  }
});

app.get("/worlds/:id/analyses", async (request, reply) => {
  try {
    const params = request.params as { id: string };
    const query = request.query as { limit?: string };
    const limit = Number(query.limit ?? 24);
    return reply.send(registry.getAnalyses(params.id, Number.isFinite(limit) ? limit : 24));
  } catch (error) {
    return handleError(error, reply);
  }
});

app.post("/worlds/:id/commands", async (request, reply) => {
  try {
    const params = request.params as { id: string };
    return reply.send(registry.applyCommand(params.id, request.body));
  } catch (error) {
    return handleError(error, reply);
  }
});

app.get(
  "/worlds/:id/stream",
  { websocket: true },
  (socket, request) => {
    const params = request.params as { id: string };
    registry.attachSocket(params.id, socket);
  },
);

function handleError(error: unknown, reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }) {
  if (error instanceof ZodError) {
    return reply.code(400).send({
      error: "validation_error",
      issues: error.issues,
    });
  }

  if (error instanceof Error) {
    return reply.code(404).send({
      error: "not_found",
      message: error.message,
    });
  }

  return reply.code(500).send({
    error: "unknown_error",
  });
}

const host = process.env.HOST ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 4001);

app.listen({ host, port }).catch((error) => {
  app.log.error(error);
  registry.shutdown();
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    registry.shutdown();
    await app.close();
    process.exit(0);
  });
}
