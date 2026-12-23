# Read before every command of a stage: puts Java, Maven and Node on the PATH.
export JAVA_HOME="$HOME/tools/java"
export PATH="$JAVA_HOME/bin:$HOME/tools/maven/bin:$HOME/tools/node/bin:$PATH"

# `sbx` reads https requests to apply its rules, so sites answer with its own certificate, which Java does not know.
if [ -n "${PROXY_CA_CERT_B64:-}" ] && [ "$(cat "$HOME/tools/proxy-ca" 2>/dev/null)" != "$PROXY_CA_CERT_B64" ]; then
  keytool -delete -cacerts -storepass changeit -alias sbx >/dev/null 2>&1 || true
  printf '%s' "$PROXY_CA_CERT_B64" | base64 -d \
    | keytool -importcert -noprompt -cacerts -storepass changeit -alias sbx >/dev/null 2>&1 \
    && printf '%s' "$PROXY_CA_CERT_B64" > "$HOME/tools/proxy-ca"
fi
