"use strict";
// Keeps HTTP header values out of Playwright's request call log.
//
// When an APIRequestContext call fails (a timeout, a reset connection),
// Playwright appends a "Call log" to the error message, and that log lists
// every request and response header with its value: session cookies,
// Authorization, API keys. Through the shared MCP service the error text is
// returned to whichever agent made the call. No Playwright or Playwright MCP
// option turns this off, so the launchers preload this file into the MCP node
// process (NODE_OPTIONS=--require) and it rewrites the two logging statements
// as the Playwright bundle loads. Header names stay in the log; a value stays
// only for the headers named in SAFE_HEADERS.
//
// It fails closed. When the bundle loads without exactly the expected
// statements, or the MCP server starts without loading the bundle at all, the
// process exits with EXIT_CODE instead of serving with the leak back in place.

const Module = require("module");
const path = require("path");

const EXIT_CODE = 78;
const BUNDLE_SUFFIX = path.join("playwright-core", "lib", "coreBundle.js");
const MCP_CLI_SUFFIX = path.join("@playwright", "mcp", "cli.js");
const STATEMENT = "fetchLog(`  ${name}: ${value2}`);";
const EXPECTED_STATEMENTS = 2;
const SAFE_HEADERS = [
  "accept",
  "accept-encoding",
  "accept-language",
  "cache-control",
  "connection",
  "content-encoding",
  "content-length",
  "content-type",
  "date",
  "host",
  "server",
  "transfer-encoding",
  "user-agent",
  "vary",
];
const REPLACEMENT =
  "fetchLog(`  ${name}: ${" +
  JSON.stringify(SAFE_HEADERS) +
  '.includes(String(name).toLowerCase()) ? value2 : "<redacted>"}`);';

function refuse(reason) {
  process.stderr.write(`playwright-mcp-redact-headers: ${reason}; refusing to start.\n`);
  process.exit(EXIT_CODE);
}

let applied = false;
const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
  if (typeof filename === "string" && filename.endsWith(BUNDLE_SUFFIX)) {
    const parts = String(content).split(STATEMENT);
    const found = parts.length - 1;
    if (found !== EXPECTED_STATEMENTS) {
      refuse(
        `expected ${EXPECTED_STATEMENTS} header logging statements in ${filename}, found ${found}`,
      );
    }
    content = parts.join(REPLACEMENT);
    applied = true;
  }
  return compile.call(this, content, filename);
};

// The MCP command line loads the bundle while its main module runs, so by the
// first turn of the event loop the rewrite has either happened or never will.
// Other node processes that inherit NODE_OPTIONS are left alone.
const mainScript = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (mainScript.endsWith(MCP_CLI_SUFFIX)) {
  setImmediate(() => {
    if (!applied) {
      refuse(`the Playwright bundle (${BUNDLE_SUFFIX}) was not loaded through this guard`);
    }
  });
}
