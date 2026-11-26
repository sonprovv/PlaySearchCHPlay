#!/bin/bash
# Google Play Search Tool — macOS launcher (double-click in Finder)
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

fail() { echo; echo "$1"; echo; read -n 1 -s -r -p "Press any key to close..."; exit 1; }

node_ok() {
  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 &&
  node -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<22 || (a===22 && b<12)) process.exit(1)"
}

if ! node_ok; then
  if command -v node >/dev/null 2>&1; then echo "Node.js $(node -v) is too old (need 22.12+)."; else echo "Node.js is not installed."; fi
  if command -v brew >/dev/null 2>&1; then
    echo "Installing/upgrading Node.js with Homebrew..."
    brew install node || brew upgrade node
    hash -r
  fi
fi
if ! node_ok; then
  open "https://nodejs.org/en/download" >/dev/null 2>&1
  fail "Please install Node.js 22.12 or newer (LTS) from the page just opened, then double-click run.command again."
fi

if ! node --input-type=module -e "await Promise.all(['@mradex77/google-play-scraper','exceljs','sharp'].map(x=>import(x)))" >/dev/null 2>&1; then
  echo "Installing dependencies. Internet connection required..."
  npm install --no-audit --no-fund || fail "Dependency installation failed. Check the error above and your Internet connection."
fi

node server.mjs --open || fail "Server stopped with an error."
