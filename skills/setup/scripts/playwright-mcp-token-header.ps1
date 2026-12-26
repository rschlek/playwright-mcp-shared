# Prints the header an MCP client must send to the shared service, as JSON.
# Clients run this as their headers helper, so the token never sits in a
# client's configuration. Installed in the runtime's bin directory; the token
# is in the state directory beside it.
$ErrorActionPreference = "Stop"
$TokenFile = $env:PLAYWRIGHT_MCP_SHARED_TOKEN_FILE
if (-not $TokenFile) {
    $TokenFile = Join-Path (Split-Path -Parent $PSScriptRoot) "state\mcp-token"
}
$Token = (Get-Content -LiteralPath $TokenFile -Raw).Trim()
if ($Token -notmatch '^[0-9a-f]+$') {
    throw "The token file '$TokenFile' does not hold a token."
}
'{{"Authorization":"Bearer {0}"}}' -f $Token
