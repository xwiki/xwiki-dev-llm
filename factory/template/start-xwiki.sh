#!/bin/bash
# Starts a plain XWiki in a sandbox, in the version asked for, released or not: Jetty, HSQLDB and the standard pages.
#   start-xwiki.sh <version> [port]   returns once it answers; it runs until the sandbox goes
#   start-xwiki.sh get <version> <folder>   only downloads it
set -eu
# The Java of this XWiki, which the project may not use. An old one can refuse Java 11, as 11.8.1 does: no Java 8 here.
[ "$1" = get ] && asked="$2" || asked="$1"
case "${asked%%.*}" in
  [0-9]|1[0-5]) FACTORY_JAVA=11 ;;
  16|17) FACTORY_JAVA=17 ;;
  *) FACTORY_JAVA=21 ;;
esac
. "$HOME/env.sh"
FLAVOR=xwiki-platform-distribution-flavor-jetty-hsqldb
NEXUS=https://nexus.xwiki.org/nexus/content/groups/public

get() {
  local work
  work="$(mktemp -d "$HOME/xwiki-XXXXXX")"
  case "$1" in
    *-SNAPSHOT)
      (cd "$work" && mvn -B -ntp -q dependency:copy -Dartifact="org.xwiki.platform:$FLAVOR:$1:zip" \
        -DoutputDirectory="$work" -Dmdep.useBaseVersion=true) ;;
    *) curl -sSf -o "$work/$FLAVOR-$1.zip" "$NEXUS/org/xwiki/platform/$FLAVOR/$1/$FLAVOR-$1.zip" ;;
  esac
  (cd "$work" && unzip -q "$FLAVOR-$1.zip")
  mkdir -p "$(dirname "$2")"
  mv "$work/$FLAVOR-$1" "$2"
  rm -r "$work"
}

if [ "$1" = get ]; then get "$2" "$3"; exit; fi

version="$1"
port="${2:-8080}"
site="http://localhost:$port/xwiki"
folder="$HOME/xwikis/$version-$port"
# Jetty listens on the second one for what stops it.
for one in "$port" "$((port + 100))"; do
  if (: < "/dev/tcp/127.0.0.1/$one") 2>/dev/null; then echo "Something runs on port $one already" >&2; exit 1; fi
done
[ -d "$folder" ] || get "$version" "$folder"
rm -f /var/tmp/xwiki-"$port".lck
cd "$folder"
nohup setsid bash start_xwiki.sh -p "$port" -sp "$((port + 100))" > "$folder.log" 2>&1 < /dev/null &
started=$!
for try in $(seq 180); do
  if curl -sf -o /dev/null "$site/rest"; then
    # The first page takes long to come.
    curl -s -o /dev/null --max-time 120 --user Admin:admin "$site/bin/view/Main/" || true
    echo "XWiki $version runs at $site/ (user Admin, password admin). Its log: $folder.log"
    exit
  fi
  kill -0 "$started" 2>/dev/null || break
  sleep 1
done
echo "XWiki did not start. Its log: $folder.log" >&2
exit 1
