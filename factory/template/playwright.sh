# Has the browser tests of the JavaScript packages of the project in the folder $1 use the browser of the sandbox:
# Playwright would download its own, from a site that is closed.
set -eu
. "$HOME/env.sh"
cd "$1"
[ -f pnpm-lock.yaml ] || exit 0
versions="$(sed -n 's/^  playwright-core@\([0-9][0-9.]*\):.*/\1/p' pnpm-lock.yaml | sort -u)"
[ -n "$versions" ] || exit 0
browsers="$HOME/playwright"
for version in $versions; do
  # Each version looks for the browser in a folder named after the revision that it was tested with.
  list="$(curl -sSf "https://registry.npmjs.org/playwright-core/-/playwright-core-$version.tgz" \
    | tar xzO package/browsers.json)"
  revision_of() {
    echo "$list" | node -p 'JSON.parse(require("fs").readFileSync(0)).browsers
      .find(({ name }) => name === process.argv[1]).revision' "$1"
  }
  revision="$(revision_of chromium)"
  # The folders for an ARM processor, then those for an Intel or AMD one.
  for program in "chromium-$revision/chrome-linux/chrome" "chromium-$revision/chrome-linux-arm64/chrome" \
    "chromium_headless_shell-$revision/chrome-linux/headless_shell" \
    "chromium_headless_shell-$revision/chrome-headless-shell-linux-arm64/chrome-headless-shell" \
    "chromium-$revision/chrome-linux64/chrome" \
    "chromium_headless_shell-$revision/chrome-headless-shell-linux64/chrome-headless-shell"; do
    mkdir -p "$browsers/$(dirname "$program")"
    ln -sf /usr/bin/chromium "$browsers/$program"
  done
  # Tests can ask for a video of what they do, which nobody looks at here: this one is empty.
  video="ffmpeg-$(revision_of ffmpeg)"
  mkdir -p "$browsers/$video"
  printf '%s\n' '#!/bin/sh' 'for last; do :; done' 'cat > /dev/null' ': > "$last"' > "$browsers/$video/ffmpeg-linux"
  chmod +x "$browsers/$video/ffmpeg-linux"
  # Without this file, `playwright install` downloads them again.
  for folder in "chromium-$revision" "chromium_headless_shell-$revision" "$video"; do
    touch "$browsers/$folder/INSTALLATION_COMPLETE"
  done
done
grep -q PLAYWRIGHT_BROWSERS_PATH "$HOME/env.sh" || cat >> "$HOME/env.sh" <<'EOF'
export PLAYWRIGHT_BROWSERS_PATH="$HOME/playwright" PLAYWRIGHT_SKIP_BROWSER_GC=1
EOF
