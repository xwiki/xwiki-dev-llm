# Chooses the Java that the project in the folder $1 is built with, as `xmvn` of xwiki-dev-tools does. The next commands
# of the sandbox find it in env.sh.
set -eu
. "$HOME/env.sh"
cd "$1"
[ -f pom.xml ] || exit 0
ask() { mvn -B -ntp -q -N -DforceStdout help:evaluate -Dexpression="$1" </dev/null | tail -n 1; }

java="$(ask xwiki.java.version)"
case "$java" in
  [0-9]*) ;;
  *)
    # The parent pom files of XWiki say it since 16.0 only.
    xwiki="$(ask commons.version)"
    case "$xwiki" in
      14.*|15.*) java=11 ;;
      *) echo "Which Java builds this project, for XWiki $xwiki, is not known" >&2; exit 1 ;;
    esac
    ;;
esac
[ -d "$HOME/tools/java-$java" ] || { echo "The sandbox has no Java $java, which builds this project" >&2; exit 1; }
echo "$java" > "$HOME/java-version"
