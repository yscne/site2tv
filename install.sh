#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${SITE2TV_REPO:-https://github.com/yscne/site2tv.git}"
SITE2TV_ROOT="${SITE2TV_HOME:-$HOME/.site2tv}"
BIN_DIR="${SITE2TV_BIN_DIR:-$HOME/.local/bin}"

usage() {
  cat <<'EOF'
Usage: install.sh [--no-start]

Installs Site2TV on macOS or Linux, adds the `site2tv` command, checks build
tools, and launches the web UI.

Options:
  --no-start   Install without starting the web UI
  -h, --help   Show this help message

Environment:
  SITE2TV_DIR      Directory to install or update (default: ~/.site2tv/app)
  SITE2TV_BIN_DIR  Where to install the `site2tv` launcher (default: ~/.local/bin)
  SITE2TV_REPO     Git repository URL to clone
EOF
}

node_major() {
  if ! command -v node >/dev/null 2>&1; then
    echo 0
    return
  fi
  node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0
}

lock_hash() {
  cksum "$1" | awk '{print $1 "-" $2}'
}

main() {
  local start=1
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-start) start=0 ;;
      -h|--help) usage; return 0 ;;
      *) echo "Unknown option: $1" >&2; usage >&2; return 1 ;;
    esac
    shift
  done

  local os
  os="$(uname -s)"
  if [[ "$os" != "Darwin" && "$os" != "Linux" ]]; then
    echo "Site2TV's installer supports macOS and Linux." >&2
    return 1
  fi

  if [[ "$os" == "Darwin" ]] && [[ "$(node_major)" -lt 24 ]]; then
    for dir in /opt/homebrew/bin /usr/local/bin; do
      if [[ -d "$dir" && ":$PATH:" != *":$dir:"* ]]; then
        export PATH="$dir:$PATH"
      fi
    done
  fi

  if ! command -v git >/dev/null 2>&1; then
    echo "Git is required to install Site2TV." >&2
    if [[ "$os" == "Darwin" ]]; then
      echo "Install it with: xcode-select --install" >&2
    else
      echo "Install it with your package manager (for example: sudo apt install git)." >&2
    fi
    return 1
  fi

  if [[ "$(node_major)" -lt 24 ]] || ! command -v npm >/dev/null 2>&1; then
    echo "Node.js 24 or newer (with npm) is required." >&2
    if [[ "$os" == "Darwin" ]]; then
      echo "Install it with Homebrew: brew install node" >&2
    else
      echo "Install it with fnm or nvm (for example: nvm install 24), or from https://nodejs.org/" >&2
    fi
    return 1
  fi

  local app_dir=""
  local is_local=0
  if [[ -z "${SITE2TV_DIR:-}" && -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
    local script_dir
    script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    if [[ -f "$script_dir/package.json" && -f "$script_dir/cli/src/studio.ts" ]]; then
      app_dir="$script_dir"
      is_local=1
    fi
  fi

  if [[ "$is_local" -eq 0 ]]; then
    app_dir="${SITE2TV_DIR:-$SITE2TV_ROOT/app}"
    if [[ -d "$app_dir/.git" ]]; then
      if [[ -z "$(git -C "$app_dir" status --porcelain)" ]]; then
        echo "Updating Site2TV in $app_dir..."
        git -C "$app_dir" pull --ff-only --quiet </dev/null \
          || echo "Note: could not update from GitHub; using existing copy." >&2
      else
        echo "Note: $app_dir has local changes; skipping update." >&2
      fi
    elif [[ -e "$app_dir" ]]; then
      echo "$app_dir already exists and is not a Site2TV git checkout." >&2
      return 1
    else
      echo "Downloading Site2TV to $app_dir..."
      mkdir -p "$(dirname "$app_dir")"
      git clone --depth 1 "$REPO_URL" "$app_dir" </dev/null
    fi
  fi

  local lock_file="$app_dir/node_modules/.site2tv-lock"
  local current_hash
  current_hash="$(lock_hash "$app_dir/package-lock.json")"
  if [[ "$is_local" -eq 1 ]]; then
    if [[ ! -d "$app_dir/node_modules" ]]; then
      echo "Installing dependencies..."
      (cd "$app_dir" && npm ci --no-audit --no-fund </dev/null)
    fi
  elif [[ ! -d "$app_dir/node_modules" ]] || [[ "$(cat "$lock_file" 2>/dev/null || true)" != "$current_hash" ]]; then
    echo "Installing dependencies..."
    (cd "$app_dir" && npm ci --omit=dev --no-audit --no-fund </dev/null)
    printf '%s\n' "$current_hash" > "$lock_file"
  fi

  mkdir -p "$BIN_DIR"
  local main_quoted
  main_quoted="$(printf '%q' "$app_dir/cli/src/main.ts")"
  cat > "$BIN_DIR/site2tv" <<EOF
#!/usr/bin/env bash
set -euo pipefail
if ! command -v node >/dev/null 2>&1; then
  export PATH="/opt/homebrew/bin:/usr/local/bin:\$PATH"
fi
exec node $main_quoted "\$@"
EOF
  chmod +x "$BIN_DIR/site2tv"

  echo "Installed command: $BIN_DIR/site2tv"
  if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
    local rc="$HOME/.bashrc"
    if [[ "${SHELL:-}" == */zsh ]]; then
      rc="$HOME/.zshrc"
    fi
    echo "To run 'site2tv' from any terminal, add this to $rc and restart your shell:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
  fi

  echo
  echo "Checking build tools:"
  if ! node "$app_dir/cli/src/main.ts" doctor </dev/null; then
    echo
    echo "You can still open Site2TV and preview sites now."
    echo "Install the missing items above before building an APK."
  fi

  if [[ "$start" -eq 1 ]]; then
    echo
    exec node "$app_dir/cli/src/main.ts"
  fi
  echo
  echo "Run 'site2tv' to open the web UI, or 'site2tv --help' for CLI commands."
}

main "$@"
