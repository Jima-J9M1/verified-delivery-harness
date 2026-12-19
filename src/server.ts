/**
 * The HTTP layer in front of the MCP server: captures the raw request body, verifies the
 * Standard Webhooks signature against it (src/auth.ts), and only then hands a parsed body to
 * the MCP transport. Design: solution/architecture.md section 1.
 *
 * Stateless per call — a fresh McpServer + transport per request — because Sim Hours's Factory
 * contract calls are independent RPCs, not a standing MCP session.
 */

import express, { type Request, type Response, type NextFunction } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type AuthConfig, verifyRequest } from "./auth.js";
import { buildFrontDoorServer, type FrontDoorConfig, type PipelineConfig } from "./frontDoor.js";
import { IdempotencyStore } from "./idempotency.js";
import { OrderStore } from "./orders.js";

declare module "express-serve-static-core" {
  interface Request {
    rawBody?: Buffer;
  }
}

function methodNotAllowed(_req: Request, res: Response): void {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed." },
    id: null,
  });
}

export function createApp(opts: {
  auth: AuthConfig;
  frontDoor: FrontDoorConfig;
  idempotency: IdempotencyStore;
  orders: OrderStore;
  pipeline: PipelineConfig;
}): express.Express {
  const app = express();
  app.disable("x-powered-by");

  // Capture the exact raw bytes regardless of Content-Type (or its absence) — the signature is
  // computed over those bytes, and a GET/DELETE call legitimately has none.
  app.use(express.raw({ type: () => true, limit: "4mb" }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    req.rawBody = rawBody;

    const authResult = verifyRequest(
      {
        "webhook-id": req.header("webhook-id") ?? undefined,
        "webhook-timestamp": req.header("webhook-timestamp") ?? undefined,
        "webhook-signature": req.header("webhook-signature") ?? undefined,
      },
      rawBody,
      opts.auth,
    );

    if (!authResult.ok) {
      // Rejected before the body is parsed or treated as trusted input at all.
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: `Unauthorized: ${authResult.reason}` },
        id: null,
      });
      return;
    }

    if (rawBody.length === 0) {
      req.body = undefined;
      next();
      return;
    }

    try {
      req.body = JSON.parse(rawBody.toString("utf8"));
    } catch {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32700, message: "Parse error" },
        id: null,
      });
      return;
    }
    next();
  });

  app.post("/mcp", async (req, res) => {
    if (process.env.HARNESS_DEBUG_LOG_REQUESTS === "1") {
      console.log(
        "[debug] incoming /mcp",
        JSON.stringify({
          headers: {
            accept: req.header("accept"),
            "content-type": req.header("content-type"),
            "mcp-session-id": req.header("mcp-session-id"),
            "mcp-protocol-version": req.header("mcp-protocol-version"),
            "user-agent": req.header("user-agent"),
          },
          body: req.body,
        }),
      );
    }
    try {
      const server = buildFrontDoorServer(opts.frontDoor, opts.idempotency, opts.orders, opts.pipeline);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await server.connect(transport);
      res.on("close", () => {
        transport.close();
        void server.close();
      });
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("Error handling MCP request:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  return app;
}
