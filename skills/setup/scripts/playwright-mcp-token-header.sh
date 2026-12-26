#!/bin/sh
# Prints the header an MCP client must send to the shared service, as JSON.
# Clients run this as their headers helper, so the token never sits in a
# client's configuration. Installed in the runtime's bin directory; the token
# is in the state directory beside it.
set -eu
TOKEN_FILE="${PLAYWRIGHT_MCP_SHARED_TOKEN_FILE:-$(cd -- "$(dirname -- "$0")" && pwd)/../state/mcp-token}"
TOKEN="$(cat -- "$TOKEN_FILE")"
case "$TOKEN" in
    *[!0-9a-f]*|"") echo "The token file '$TOKEN_FILE' does not hold a token." >&2; exit 1 ;;
esac
printf '{"Authorization":"Bearer %s"}\n' "$TOKEN"
