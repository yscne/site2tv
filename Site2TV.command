#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 24 ? 1 : 0)'; then
  echo "Install Node.js 24 or later, then reopen Site2TV."
  exit 1
fi
if [[ ! -d node_modules ]]; then
  npm ci || exit 1
fi
node cli/src/studio.ts
