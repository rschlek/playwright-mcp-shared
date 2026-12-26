// Proves the header guard: a request that fails through the shared MCP service
// returns an error whose call log names the headers but carries none of their
// values, and the guard refuses to start a server it cannot protect.
//
// Part 1 needs nothing installed. Part 2 starts the real launcher on a
// throwaway runtime, port and headless profile, and needs the pinned
// Playwright MCP CLI (PLAYWRIGHT_MCP_SHARED_CLI, else the managed runtime).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The launcher under test keeps its token in this file; clients here send it.
import { readFileSync as readTokenFile } from "node:fs";
function tokenHeader() {
  try {
    const token = readTokenFile(process.env.PLAYWRIGHT_MCP_SHARED_TOKEN_FILE, "utf8").trim();
    return token ? { authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

const isWindows = process.platform === "win32";
const testsDir = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(testsDir, "..");
const guard = path.join(skillDir, "scripts", "playwright-mcp-redact-headers.cjs");
const guardOption = `--require "${guard.replaceAll("\\", "/")}"`;
const REFUSED = 78;
const SECRETS = {
  cookie: "canary-cookie-3f9a1c",
  authorization: "canary-bearer-7d20be",
  custom: "canary-apikey-55e1d4",
  setCookie: "canary-setcookie-a81f06",
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tempRoot = await mkdtemp(path.join(tmpdir(), "playwright-redact-headers-"));
process.env.PLAYWRIGHT_MCP_SHARED_TOKEN_FILE = path.join(tempRoot, "mcp-token");
let launcher;
let appServer;

function fail(message) {
  throw new Error(message);
}

function runNode(args, options = {}) {
  return spawnSync(process.execPath, args, {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, NODE_OPTIONS: guardOption },
    ...options,
  });
}

function writeFixture(relative, content) {
  const target = path.join(tempRoot, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
  return target;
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

// --- Part 1: the guard rewrites what it recognises and refuses the rest. ---
function checkGuardAlone() {
  const logging = "fetchLog(`  ${name}: ${value2}`);";
  const bundle = (statements) => `
    const lines = [];
    const fetchLog = (line) => lines.push(line);
    for (const [name, value2] of [["Cookie", "${SECRETS.cookie}"], ["User-Agent", "kept-value"]]) {
      ${statements}
    }
    module.exports = lines;
  `;
  const good = writeFixture("good/playwright-core/lib/coreBundle.js", bundle(`${logging}\n${logging}`));
  const rewritten = runNode(["-e", `console.log(JSON.stringify(require(${JSON.stringify(good)})))`]);
  if (rewritten.status !== 0) fail(`Guard rejected a bundle it should rewrite: ${rewritten.stderr}`);
  if (rewritten.stdout.includes(SECRETS.cookie)) fail("Guard left a cookie value in the log.");
  if (!rewritten.stdout.includes("Cookie: <redacted>")) fail("Guard dropped the header name.");
  if (!rewritten.stdout.includes("User-Agent: kept-value")) fail("Guard redacted a safe header.");

  const moved = writeFixture("moved/playwright-core/lib/coreBundle.js", bundle(logging));
  const refused = runNode(["-e", `require(${JSON.stringify(moved)})`]);
  if (refused.status !== REFUSED) fail(`Guard loaded a bundle with moved logging (exit ${refused.status}).`);

  const cli = writeFixture("bare/node_modules/@playwright/mcp/cli.js", "setTimeout(() => {}, 2000);\n");
  const unloaded = runNode([cli]);
  if (unloaded.status !== REFUSED) fail(`Guard let the MCP CLI run without the bundle (exit ${unloaded.status}).`);

  const other = writeFixture("other/script.js", "process.exit(0);\n");
  if (runNode([other]).status !== 0) fail("Guard stopped an unrelated node process.");
}

// --- Part 2: a failing request through the launched service leaks nothing. ---
class McpClient {
  constructor(endpoint) {
    this.endpoint = endpoint;
    this.sessionId = null;
    this.nextId = 1;
  }
  async post(message) {
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-03-26",
          ...tokenHeader(),
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    const response = await fetch(this.endpoint, { method: "POST", headers, body: JSON.stringify(message) });
    this.sessionId = response.headers.get("mcp-session-id") || this.sessionId;
    if (!response.ok) fail(`MCP HTTP ${response.status}`);
    if (response.status === 202) return null;
    const body = await response.text();
    const payload = (response.headers.get("content-type") || "").includes("text/event-stream")
      ? JSON.parse(
          body
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join(""),
        )
      : JSON.parse(body);
    if (payload.error) fail(`MCP error: ${JSON.stringify(payload.error)}`);
    return payload.result;
  }
  async initialize() {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.post({
          jsonrpc: "2.0",
          id: this.nextId++,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "redact-headers-test", version: "1.0.0" },
          },
        });
        break;
      } catch (error) {
        if (attempt >= 240 || (launcher && launcher.exitCode !== null)) throw error;
        await sleep(250);
      }
    }
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  }
  // The whole result as text, error or not: the leak travels in either.
  async toolText(name, args) {
    const result = await this.post({
      jsonrpc: "2.0",
      id: this.nextId++,
      method: "tools/call",
      params: { name, arguments: args },
    });
    return JSON.stringify(result);
  }
}

async function checkThroughService(mcpCli) {
  // One endpoint drops the connection after reading the request; the other
  // answers 500 with a Set-Cookie, so response headers reach the log too.
  appServer = http.createServer((request, response) => {
    if (request.url === "/reset") {
      request.socket.destroy();
      return;
    }
    response.writeHead(500, { "set-cookie": `session=${SECRETS.setCookie}; Path=/`, "content-type": "text/plain" });
    response.end("no");
  });
  await new Promise((resolve) => appServer.listen(0, "127.0.0.1", resolve));
  const appPort = appServer.address().port;
  const mcpPort = await freePort();
  const serverScript = path.join(
    skillDir,
    "scripts",
    isWindows ? "playwright-mcp-shared.ps1" : "playwright-mcp-shared.sh",
  );
  const runtime = path.join(tempRoot, "runtime");
  launcher = spawn(
    isWindows ? "powershell.exe" : "bash",
    [
      ...(isWindows ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"] : []),
      serverScript,
      "-RuntimeRoot",
      runtime,
      "-McpCli",
      mcpCli,
      "-ProfilePath",
      path.join(runtime, "profile"),
      "-Port",
      String(mcpPort),
      "-Headless",
      "-MaxRestarts",
      "0",
      "-DashboardPort",
      "0",
    ],
    { stdio: ["ignore", "ignore", "ignore"], windowsHide: true },
  );

  const client = new McpClient(`http://127.0.0.1:${mcpPort}/mcp`);
  await client.initialize();
  const tools = (await client.post({ jsonrpc: "2.0", id: client.nextId++, method: "tools/list", params: {} })).tools;
  const runCode = tools.map((tool) => tool.name).find((name) => name.startsWith("browser_run_code"));
  if (!runCode) fail("The service offers no run-code tool to make the failing request with.");

  const request = (route) => `async (page) => {
    await page.context().request.get("http://127.0.0.1:${appPort}/${route}", {
      headers: {
        Cookie: "session=${SECRETS.cookie}",
        Authorization: "Bearer ${SECRETS.authorization}",
        "X-Api-Key": "${SECRETS.custom}",
      },
      timeout: 10000,
      failOnStatusCode: true,
    });
  }`;
  for (const route of ["reset", "status"]) {
    const text = await client.toolText(runCode, { code: request(route) });
    if (!text.includes("Call log")) fail(`The ${route} request did not fail with a call log: ${text.slice(0, 300)}`);
    for (const [name, value] of Object.entries(SECRETS)) {
      if (text.includes(value)) fail(`The ${route} request's error exposed the ${name} value.`);
    }
    if (!/Cookie: <redacted>/.test(text)) fail(`The ${route} request's call log lost the Cookie header name.`);
    if (route === "status" && !/set-cookie: <redacted>/i.test(text))
      fail("The response's Set-Cookie header was not redacted by name.");
  }
}

try {
  checkGuardAlone();
  console.log("PASS: The header guard rewrites the logging it recognises and refuses to start without it.");

  if (!isWindows && process.platform !== "linux") {
    console.log("SKIP: the service part of the header guard test requires Windows or Linux.");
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
        "PASS: Failing requests through the launched service returned call logs with no cookie, authorization, API key or Set-Cookie value.",
      );
    }
  }
} finally {
  try {
    const nodePid = Number(
      (await readFile(path.join(tempRoot, "runtime", "state", "shared-node.pid"), "utf8")).trim(),
    );
    if (Number.isInteger(nodePid) && nodePid > 0) process.kill(nodePid);
  } catch {}
  if (launcher && launcher.exitCode === null) launcher.kill();
  if (appServer) {
    appServer.close();
    appServer.closeAllConnections();
    appServer.unref();
  }
  await sleep(500);
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

process.exit(0);
