// Proves the address and origin rules of the shared service: it answers as
// 127.0.0.1 and as localhost, refuses any other Host, and refuses every
// request that carries an Origin header, which is how a web page's request
// is told from an MCP client's.
//
// Part 1 needs nothing installed. Part 2 starts the real launcher on a
// throwaway runtime and port and needs the pinned Playwright MCP CLI
// (PLAYWRIGHT_MCP_SHARED_CLI, else the managed runtime). It makes no tool
// call, so no browser starts.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const isWindows = process.platform === "win32";
const testsDir = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(testsDir, "..");
const guard = path.join(skillDir, "scripts", "playwright-mcp-origin-guard.cjs");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tempRoot = await mkdtemp(path.join(tmpdir(), "playwright-origin-guard-"));
let launcher;

function fail(message) {
  throw new Error(message);
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

// A raw request, so the Host and Origin headers are exactly what the test says.
function post(port, headers) {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "origin-guard-test", version: "1.0.0" } },
  });
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        timeout: 5000,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "content-length": Buffer.byteLength(body),
          ...headers,
        },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      },
    );
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
    request.end(body);
  });
}

// --- Part 1: the guard on a plain Node server. ---
function checkGuardAlone() {
  const script = `
    const http = require("http");
    const server = http.createServer((req, res) => res.end("served"));
    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      const ask = (headers) => new Promise((resolve) =>
        http.get({ host: "127.0.0.1", port, headers }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); }));
      const out = [await ask({}), await ask({ origin: "https://site.example" }), await ask({ origin: "null" })];
      console.log(JSON.stringify(out));
      server.close();
    });
  `;
  const result = spawnSync(process.execPath, ["--require", guard, "-e", script], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) fail(`The guard broke a plain server: ${result.stderr}`);
  if (result.stdout.trim() !== "[200,403,403]") fail(`Unexpected answers from the guarded server: ${result.stdout}`);
}

// --- Part 2: the launched service. ---
async function checkThroughService(mcpCli) {
  const mcpPort = await freePort();
  const runtime = path.join(tempRoot, "runtime");
  launcher = spawn(
    isWindows ? "powershell.exe" : "bash",
    [
      ...(isWindows ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"] : []),
      path.join(skillDir, "scripts", isWindows ? "playwright-mcp-shared.ps1" : "playwright-mcp-shared.sh"),
      "-RuntimeRoot", runtime,
      "-McpCli", mcpCli,
      "-ProfilePath", path.join(runtime, "profile"),
      "-Port", String(mcpPort),
      "-Headless",
      "-MaxRestarts", "0",
      "-DashboardPort", "0",
    ],
    { stdio: ["ignore", "ignore", "ignore"], windowsHide: true },
  );

  let ready = null;
  for (let attempt = 0; attempt < 240 && launcher.exitCode === null; attempt++) {
    ready = await post(mcpPort, { host: `127.0.0.1:${mcpPort}` }).catch(() => null);
    if (ready !== null) break;
    await sleep(250);
  }
  if (ready !== 200) fail(`The service did not answer a client at 127.0.0.1 (got ${ready}).`);

  const cases = [
    ["the localhost name", { host: `localhost:${mcpPort}` }, 200],
    ["a foreign Host", { host: "site.example" }, 403],
    ["the IPv6 loopback name", { host: `[::1]:${mcpPort}` }, 403],
    ["a web page's Origin", { host: `127.0.0.1:${mcpPort}`, origin: "https://site.example" }, 403],
    ["a same-machine page's Origin", { host: `127.0.0.1:${mcpPort}`, origin: `http://127.0.0.1:${mcpPort}` }, 403],
    ["an opaque Origin with the simple-request content type",
      { host: `127.0.0.1:${mcpPort}`, origin: "null", "content-type": "text/plain;application/json" }, 403],
  ];
  for (const [label, headers, expected] of cases) {
    const status = await post(mcpPort, headers);
    if (status !== expected) fail(`A request with ${label} got ${status}, expected ${expected}.`);
  }
}

try {
  checkGuardAlone();
  console.log("PASS: The origin guard refuses requests that carry an Origin header and serves the rest.");

  if (!isWindows && process.platform !== "linux") {
    console.log("SKIP: the service part of the origin guard test requires Windows or Linux.");
  } else {
    const managedRuntime = isWindows
      ? path.join(process.env.LOCALAPPDATA || "", "playwright-mcp-shared")
      : process.env.PLAYWRIGHT_MCP_SHARED_RUNTIME_ROOT ||
        path.join(process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share"), "playwright-mcp-shared");
    const mcpCli =
      process.env.PLAYWRIGHT_MCP_SHARED_CLI ||
      path.join(managedRuntime, "package", "node_modules", "@playwright", "mcp", "cli.js");
    if (!fs.existsSync(mcpCli)) {
      console.log("SKIP: the service part needs the pinned Playwright MCP CLI. Set PLAYWRIGHT_MCP_SHARED_CLI.");
    } else {
      await checkThroughService(mcpCli);
      console.log(
        "PASS: The launched service answers as 127.0.0.1 and localhost, and refuses other Host names and every request with an Origin.",
      );
    }
  }
} finally {
  try {
    const nodePid = Number((await readFile(path.join(tempRoot, "runtime", "state", "shared-node.pid"), "utf8")).trim());
    if (Number.isInteger(nodePid) && nodePid > 0) process.kill(nodePid);
  } catch {}
  if (launcher && launcher.exitCode === null) launcher.kill();
  await sleep(500);
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

process.exit(0);
