import * as readline from "node:readline";
import { listNamedProjects, loadAfsimProjectFromDir, resolveSvarogRoot } from "./projectStore";
import { handleToolCall, MCP_TOOLS } from "./tools";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const svarogRoot = resolveSvarogRoot();

function sendMessage(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id: string | number | null | undefined, result: unknown): void {
  if (id === undefined) return;
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(
  id: string | number | null | undefined,
  code: number,
  message: string
): void {
  if (id === undefined) return;
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

function handleRequest(req: JsonRpcRequest): void {
  const { id, method, params } = req;

  if (method === "initialize") {
    sendResult(id, {
      protocolVersion: "2024-11-05",
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: {
        name: "svarog-mcp",
        version: "0.2.0",
      },
    });
    return;
  }

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "ping") {
    sendResult(id, {});
    return;
  }

  if (method === "tools/list") {
    sendResult(id, { tools: MCP_TOOLS });
    return;
  }

  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const args =
      params?.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      const payload = handleToolCall(name, args, svarogRoot);
      sendResult(id, {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendResult(id, {
        content: [{ type: "text", text: `Error: ${msg}` }],
        isError: true,
      });
    }
    return;
  }

  if (method === "resources/list") {
    const resources = listNamedProjects(svarogRoot).map((name) => ({
      uri: `svarog://project/${name}`,
      name: `AFSIM Project: ${name}`,
      mimeType: "application/json",
      description: `Modular AFSIM 2.9 project '${name}' in Svarog/projects/`,
    }));
    sendResult(id, { resources });
    return;
  }

  if (method === "resources/read") {
    const uri = typeof params?.uri === "string" ? params.uri : "";
    const prefix = "svarog://project/";
    if (!uri.startsWith(prefix)) {
      sendError(id, -32602, `Unsupported resource URI: ${uri}`);
      return;
    }
    try {
      const pName = uri.slice(prefix.length);
      const { projDir, project, files } = loadAfsimProjectFromDir(svarogRoot, pName);
      sendResult(id, {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              { projectDir: projDir, files: Object.keys(files).sort(), project },
              null,
              2
            ),
          },
        ],
      });
    } catch (err) {
      sendError(id, -32000, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

process.stderr.write(`[svarog-mcp] started (root=${svarogRoot})\n`);

const rl = readline.createInterface({ input: process.stdin, crlfDelay: 10000 });
rl.on("line", (rawLine) => {
  const line = rawLine.trim();
  if (!line) return;
  try {
    const req = JSON.parse(line) as JsonRpcRequest;
    handleRequest(req);
  } catch (err) {
    process.stderr.write(`[svarog-mcp] invalid JSON: ${String(err)}\n`);
  }
});
