# Per-person installs for the agent's shell, sourced by bash-env.sh (every
# agent command) and by /etc/bash.bashrc (terminals). The image's global npm
# folder belongs to root, and Standard mode's file sandbox lets a command write
# only in its workspace, a temp area, ~/.local and ~/.cache (profile-setup.sh).
# So installers and caches are pointed there: `npm install -g`, Go, Rust, mise,
# uv and pnpm land in ~/.local, their downloads in ~/.cache, and what they
# install is on PATH. Root (the gate) is left as it is. An environment's own
# variables are read after this file and win.
if [ "$(id -u)" != 0 ] && [ -n "${HOME:-}" ] && [ "$HOME" != / ]; then
  export NPM_CONFIG_PREFIX="${NPM_CONFIG_PREFIX:-$HOME/.local}"
  export NPM_CONFIG_CACHE="${NPM_CONFIG_CACHE:-$HOME/.cache/npm}"
  export GOPATH="${GOPATH:-$HOME/.local/share/go}"
  export GOBIN="${GOBIN:-$HOME/.local/bin}"
  export CARGO_HOME="${CARGO_HOME:-$HOME/.local/share/cargo}"
  export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.local/share/rustup}"
  for _dir in "$CARGO_HOME/bin" "$HOME/.local/bin"; do
    case ":${PATH:-}:" in
      *":$_dir:"*) ;;
      *) PATH="$_dir${PATH:+:$PATH}" ;;
    esac
  done
  unset _dir
  export PATH
fi
# corepack's pnpm and yarn (Dockerfile) download without asking.
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
