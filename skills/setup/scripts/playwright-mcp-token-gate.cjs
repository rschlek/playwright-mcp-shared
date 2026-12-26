"use strict";
// Requires a bearer token on every request to the MCP node.
//
// The service binds to loopback only, but loopback is shared by every program
// on the machine, including sandboxed ones that cannot read the user's files.
// The launcher keeps a random token in an owner-only file and names it in
// PLAYWRIGHT_MCP_SHARED_TOKEN_FILE; this file, preloaded into the MCP node
// (NODE_OPTIONS=--require), answers 401 to any request that does not carry
// "Authorization: Bearer <token>". A program that can read the file is not
// stopped: the token separates callers by what they can read, nothing more.
//
// The file is read again whenever it changes, so replacing the token needs no
// restart. If it is missing or too short when the node starts, the node exits
// with 78 and the launcher does not retry it. If it becomes unreadable later,
// every request is refused.

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");

const EXIT_CODE = 78;
const MIN_LENGTH = 32;
const tokenFile = process.env.PLAYWRIGHT_MCP_SHARED_TOKEN_FILE || "";

let cachedStamp = "";
let cachedDigest = null;

function digest(text) {
  return crypto.createHash("sha256").update(text).digest();
}

// The digest of the Authorization value a caller must send, or null.
function expectedDigest() {
  let stamp;
  try {
    const stat = fs.statSync(tokenFile);
    stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
  } catch {
    cachedStamp = "";
    cachedDigest = null;
    return null;
  }
  if (stamp !== cachedStamp) {
    cachedStamp = stamp;
    cachedDigest = null;
    try {
      const token = fs.readFileSync(tokenFile, "utf8").trim();
      if (token.length >= MIN_LENGTH) cachedDigest = digest(`Bearer ${token}`);
    } catch {}
  }
  return cachedDigest;
}

if (!tokenFile || !expectedDigest()) {
  process.stderr.write(
    `playwright-mcp-token-gate: the token file (${tokenFile || "PLAYWRIGHT_MCP_SHARED_TOKEN_FILE is not set"}) is missing or holds fewer than ${MIN_LENGTH} characters; refusing to start.\n`,
  );
  process.exit(EXIT_CODE);
}

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, response) {
  if (event !== "request" || !request || !request.headers) return emit.apply(this, arguments);
  const expected = expectedDigest();
  const given = digest(String(request.headers.authorization || ""));
  if (!expected || !crypto.timingSafeEqual(given, expected)) {
    response.writeHead(401, { "content-type": "text/plain", connection: "close" });
    response.end("A bearer token is required.");
    return true;
  }
  return emit.apply(this, arguments);
};
