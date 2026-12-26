"use strict";
// Refuses any request to the MCP node that carries an Origin header.
//
// A browser adds Origin to every cross-site POST, so a web page open in any
// browser on the machine could otherwise post to the loopback port and create
// sessions on the service. The MCP clients this service is for are not
// browsers and send no Origin. The pinned package has no option for this, so
// the launchers preload this file into the MCP node (NODE_OPTIONS=--require)
// beside the header guard.
//
// It wraps the one public entry point every Node HTTP server shares, so it
// does not depend on the package's internals and covers every path the server
// answers, present and future.

const http = require("http");

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, response) {
  if (event === "request" && request && request.headers && request.headers.origin !== undefined) {
    response.writeHead(403, { "content-type": "text/plain", connection: "close" });
    response.end("Requests that carry an Origin header are refused.");
    return true;
  }
  return emit.apply(this, arguments);
};
