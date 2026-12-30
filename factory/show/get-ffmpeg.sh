# Installs what `agent-browser record` needs to make a video. Few fixes need one, so no template has it.
set -eu
case "$(uname -m)" in
  aarch64) arch=arm64 sum=6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce ;;
  x86_64) arch=x64 sum=e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99 ;;
esac
mkdir -p "$HOME/.local/bin"
curl -fsSL --retry 3 -o "$HOME/ffmpeg.new" \
  "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-$arch"
echo "$sum  $HOME/ffmpeg.new" | sha256sum --check --quiet
chmod +x "$HOME/ffmpeg.new"
mv "$HOME/ffmpeg.new" "$HOME/.local/bin/ffmpeg"
