#!/usr/bin/env bash
# One-command local setup for the AI Knowledge & Decision Assistant.
#   ./setup.sh                 interactive (asks for your Groq API key if not set)
#   GROQ_API_KEY=gsk_... ./setup.sh   non-interactive
set -euo pipefail

cd "$(dirname "$0")"

bold() { printf '\033[1m%s\033[0m\n' "$1"; }
ok()   { printf '  \033[32m✔\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✘\033[0m %s\n' "$1"; exit 1; }

bold "1/5  Checking prerequisites"
command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install Node.js 22.13+ from https://nodejs.org"
NODE_VERSION=$(node -p 'process.versions.node')
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' \
  || fail "Node.js $NODE_VERSION found; version 22.13 or newer is required (for the built-in node:sqlite)."
ok "Node.js $NODE_VERSION"
command -v npm >/dev/null 2>&1 || fail "npm is not installed."
ok "npm $(npm -v)"

bold "2/5  Installing dependencies"
npm install --no-fund --no-audit
ok "Dependencies installed"

bold "3/5  Configuring environment (.env)"
if [ ! -f .env ]; then
  cp .env.example .env
  ok "Created .env from .env.example"
else
  ok ".env already exists (kept as is)"
fi

current_key=$(grep -E '^GROQ_API_KEY=' .env | cut -d= -f2- || true)
if [ -z "$current_key" ] || [ "$current_key" = "your_groq_api_key_here" ]; then
  key="${GROQ_API_KEY:-}"
  if [ -z "$key" ] && [ -t 0 ]; then
    printf '  Enter your Groq API key (from https://console.groq.com/keys), or press Enter to skip: '
    read -r -s key
    echo
  fi
  if [ -n "$key" ]; then
    # Replace the line without echoing the key to the terminal or shell history.
    KEY="$key" node -e '
      const fs = require("fs");
      const env = fs.readFileSync(".env", "utf8").replace(/^GROQ_API_KEY=.*$/m, "GROQ_API_KEY=" + process.env.KEY);
      fs.writeFileSync(".env", env);'
    ok "Groq API key saved to .env (git-ignored)"
  else
    warn "No Groq API key set. The app will start, but questions cannot be answered until you add GROQ_API_KEY to .env"
  fi
else
  ok "Groq API key already configured"
fi

bold "4/5  Preparing sample data"
npm run --silent sample:pdfs >/dev/null
ok "Sample PDFs generated in sample-data/pdfs"
npm run --silent seed
ok "Demo organizations created"

bold "5/5  Running the offline test suite"
if npm test --silent >/tmp/kda-setup-tests.log 2>&1; then
  ok "All tests passed"
else
  warn "Some tests failed. See /tmp/kda-setup-tests.log"
fi

echo
bold "Setup complete."
cat <<'EOF'
  Start the app:            npm start          → http://localhost:3000
  External demo website:    npm run demo:site  → http://localhost:5500 (open it from the dashboard link)
  Evaluate test questions:  npm run eval:questions   (with the app running)

  Demo logins:
    Northbridge University   admin@northbridge.example / northbridge123
    Acme Logistics           hr@acme.example / acmelogistics123
EOF
