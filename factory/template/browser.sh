# Installs the browser, and `agent-browser`, which drives it. Runs in the sandbox of the template.
set -eu
. "$HOME/env.sh"
# The sandbox reads its sites over https alone.
sudo sed -i 's#http://#https://#g' $(find /etc/apt -name '*.list' -o -name '*.sources')
sudo -E apt-get update
sudo -E apt-get install -y --no-install-recommends chromium fonts-liberation
sudo apt-get clean
npm install --global agent-browser@0.45.1
cat >> "$HOME/env.sh" <<'EOF'
export AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium AGENT_BROWSER_ARGS=--no-sandbox
EOF
# A template whose browser does not work must not be saved.
. "$HOME/env.sh"
echo '<h1>Ready</h1>' > "$HOME/ready.html"
agent-browser open "file://$HOME/ready.html"
agent-browser screenshot "$HOME/ready.png"
agent-browser close
[ -s "$HOME/ready.png" ]
rm "$HOME/ready.html" "$HOME/ready.png"
