import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";

interface RpcResponse {
  jsonrpc: string;
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

class McpClient {
  private proc: ReturnType<typeof spawn>;
  private nextId = 1;
  private buffer = "";
  private pending = new Map<number, { resolve: (r: RpcResponse) => void; reject: (e: Error) => void }>();

  constructor(serverJs: string, svarogRoot: string) {
    this.proc = spawn(process.execPath, [serverJs], {
      env: { ...process.env, SVAROG_ROOT: svarogRoot },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) {
          const msg = JSON.parse(line) as RpcResponse;
          const waiter = this.pending.get(msg.id);
          if (waiter) {
            this.pending.delete(msg.id);
            waiter.resolve(msg);
          }
        }
        idx = this.buffer.indexOf("\n");
      }
    });
    this.proc.on("error", (err: Error) => {
      for (const [, w] of this.pending) w.reject(err);
      this.pending.clear();
    });
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<RpcResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const resp = await this.request("tools/call", { name, arguments: args });
    assert.ok(!resp.error, `MCP tool ${name} failed: ${resp.error?.message}`);
    const res = resp.result as { content?: { type: string; text: string }[]; isError?: boolean };
    assert.ok(!res.isError, `MCP tool ${name} returned error payload: ${res.content?.[0]?.text}`);
    return JSON.parse(res.content?.[0]?.text || "{}") as Record<string, unknown>;
  }

  close(): void {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

test("svarog-mcp stdio server creates, edits, validates, and builds DOE matrix end-to-end", async () => {
  const serverJs = path.resolve(__dirname, "../../mcp-dist/mcp-server/src/server.js");
  assert.ok(fs.existsSync(serverJs), `Missing compiled MCP server at ${serverJs}`);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "svarog-mcp-test-"));
  const client = new McpClient(serverJs, tempRoot);

  try {
    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      clientInfo: { name: "svarog-test", version: "0.2.0" },
    });
    const initRes = init.result as { serverInfo?: { name?: string } };
    assert.equal(initRes?.serverInfo?.name, "svarog-mcp");

    const listed = await client.request("tools/list");
    const tools = (listed.result as { tools?: unknown[] })?.tools || [];
    assert.equal(tools.length, 13);

    const created = await client.callTool("svarog_create_project", {
      projectName: "mcp_e2e_demo",
      template: "demo",
    });
    assert.equal(created.ok, true);

    const upPlat = await client.callTool("svarog_upsert_platform", {
      projectName: "mcp_e2e_demo",
      name: "Blue_F35_Scout",
      side: "blue",
      assetType: "F16C_CAP_TYPE",
      lat: "24.80n",
      lon: "118.40e",
      alt: "10000 m",
      speed: "280 m/s",
    });
    assert.equal(upPlat.ok, true);

    const setRoute = await client.callTool("svarog_set_route", {
      projectName: "mcp_e2e_demo",
      platformName: "Blue_F35_Scout",
      loopRoute: true,
      waypoints: [
        { lat: "24.80n", lon: "118.40e", alt: "10000 m", speed: "280 m/s" },
        { lat: "25.05n", lon: "118.75e", alt: "10000 m", speed: "280 m/s" },
      ],
    });
    assert.equal(setRoute.ok, true);

    const upZone = await client.callTool("svarog_upsert_zone", {
      projectName: "mcp_e2e_demo",
      name: "MCP_CAP_Zone",
      shape: "circular",
      side: "blue",
      centerLat: "24.90n",
      centerLon: "118.55e",
      radiusKm: 35,
    });
    assert.equal(upZone.ok, true);

    const validated = await client.callTool("svarog_validate_project", {
      projectName: "mcp_e2e_demo",
    });
    const valObj = validated.validation as { ok?: boolean; fileCount?: number; errors?: string[] };
    assert.equal(valObj?.ok, true, `Validation errors: ${valObj?.errors?.join("; ")}`);

    const doeRes = await client.callTool("svarog_generate_doe_matrix", {
      projectName: "mcp_e2e_demo",
      experimentName: "mcp_doe_test",
      preset: "bvr_sweep",
    });
    assert.equal(doeRes.ok, true);
    assert.equal(doeRes.totalCases, 18);

    const csvPath = String(doeRes.designMatrixCsv || "");
    const batPath = String(doeRes.batchScript || "");
    assert.ok(fs.existsSync(csvPath), "Expected design_matrix.csv to exist");
    assert.ok(fs.existsSync(batPath), "Expected run_all.bat to exist");
    assert.ok(fs.readFileSync(csvPath, "utf8").includes("case_001"));
    assert.ok(fs.readFileSync(path.join(tempRoot, "projects", "mcp_e2e_demo", "forces", "blue_platforms.txt"), "utf8").includes("Blue_F35_Scout"));
  } finally {
    client.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
