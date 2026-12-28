# Read before every command of a stage: puts Java, Maven and Node on the PATH.
# java.sh writes which Java the project needs. Until then, any will do. What needs another one sets FACTORY_JAVA.
export JAVA_HOME="$HOME/tools/java-${FACTORY_JAVA:-$(cat "$HOME/java-version" 2>/dev/null || echo 11)}"
export PATH="$JAVA_HOME/bin:$HOME/tools/maven/bin:$HOME/tools/node/bin:$PATH"

# The tests that fail in a sandbox without any change: they would say nothing of a fix.
if [ -s "$HOME/left-out" ]; then export MAVEN_ARGS="-Dsurefire.excludesFile=$HOME/left-out"; fi

# `sbx` reads https requests to apply its rules, so sites answer with its own certificate, which Java does not know.
if [ -n "${PROXY_CA_CERT_B64:-}" ] && [ "$(cat "$JAVA_HOME/proxy-ca" 2>/dev/null)" != "$PROXY_CA_CERT_B64" ]; then
  keytool -delete -cacerts -storepass changeit -alias sbx >/dev/null 2>&1 || true
  printf '%s' "$PROXY_CA_CERT_B64" | base64 -d \
    | keytool -importcert -noprompt -cacerts -storepass changeit -alias sbx >/dev/null 2>&1 \
    && printf '%s' "$PROXY_CA_CERT_B64" > "$JAVA_HOME/proxy-ca"
fi
