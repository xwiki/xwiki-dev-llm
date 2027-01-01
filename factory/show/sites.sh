# Two XWikis in a sandbox: `before` has the extension as it is without the fix, and `after` with it.
# Runs in the sandbox, one step at a time: `bash -s <step> <args>`.
set -eu
. "$HOME/env.sh"
REPOSITORY="$HOME/.m2/repository"

case "$1" in
  version)
    cd "$2"
    # Commons, Rendering and Platform are a part of XWiki, with its version.
    if git remote get-url origin | grep -q '/xwiki/xwiki-'; then of=project.version; else of=platform.version; fi
    ask() { mvn -B -ntp -q -N -DforceStdout help:evaluate -Dexpression="$1"; }
    version="$(ask "$of")"
    # An extension of Rendering alone only has the version of Commons, which is the same.
    case "$version" in [0-9]*) ;; *) version="$(ask commons.version)" ;; esac
    echo "$version"
    ;;

  xwiki)
    mkdir -p "$HOME/show" "$HOME/shots"
    cd "$HOME/show"
    bash "$HOME/start-xwiki.sh" get "$2" before
    cp -a before after
    for state in before after; do
      # Only what was built or downloaded here: a site could have another snapshot of the same version.
      printf '\nextension.repositories=%s:maven:file://%s\nextension.repositories=local:maven:file://%s\n' \
        "$state" "$HOME/built/$state" "$REPOSITORY" >> "$state/webapps/xwiki/WEB-INF/xwiki.properties"
    done
    ;;

  build)
    cd "$2"
    # The JavaScript packages that these modules are built from.
    [ -z "${5:-}" ] || mvn clean package -B -ntp -Plegacy -DskipTests -Dxwiki.enforcer.skip=true -pl "$5"
    # Only to look at XWiki: Verify makes the checks of the code, and knows which are red without the fix too.
    mvn clean install -B -ntp -Plegacy -DskipTests -Dxwiki.checkstyle.skip=true -Dxwiki.revapi.skip=true \
      -Dxwiki.enforcer.skip=true -Dxwiki.spoon.skip=true ${4:+-pl "$4"}
    mkdir -p "$HOME/built/$3"
    cd "$REPOSITORY"
    # Maven keeps this file beside what it installed itself. Moved away, so that no state gets the build of the other.
    find . -path '*-SNAPSHOT/maven-metadata-local.xml' | while read -r file; do
      folder="$(dirname "$file")"
      mkdir -p "$HOME/built/$3/$(dirname "$folder")"
      mv "$folder" "$HOME/built/$3/$folder"
      # A snapshot that was downloaded before is not what was built.
      rm -f "$HOME/built/$3/$folder"/*-20[0-9][0-9][0-9][0-9][0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9]-*
    done
    ;;

  take)
    tar xf "$2" -C "$HOME"
    rm "$2"
    ;;

  replace)
    # What is a part of XWiki takes the place of what came with it. Prints how many files did.
    count=0
    web="$HOME/show/$2/webapps/xwiki"
    cd "$HOME/built/$2"
    for file in $(find . -path '*-SNAPSHOT/*.jar' ! -name '*-sources.jar' ! -name '*-javadoc.jar' ! -name '*-tests.jar')
    do
      artifact="$(basename "$(dirname "$(dirname "$file")")")"
      # Those of the user interface are extensions, whose names are encoded.
      installed="$HOME/show/$2/data/extension/repository"
      placed=0
      for old in "$web/WEB-INF/lib/$artifact"-[0-9]*.jar "$installed/"*"%3A$artifact"/*/*; do
        # The descriptor of the extension is beside its file, which ends with its type: a webjar is a `.webjar`.
        case "$old" in *.xed) continue ;; esac
        [ -f "$old" ] || continue
        cp "$file" "$old"
        placed=$((placed + 1))
      done
      if [ "$placed" = 0 ] && [ -n "$(find "$installed" -maxdepth 1 -name "*%3A$artifact" 2>/dev/null)" ]; then
        echo "XWiki has $artifact, whose file was not found" >&2
        exit 1
      fi
      count=$((count + placed))
      # The templates and the skin were unpacked.
      case "$artifact" in
        xwiki-platform-web-templates) unzip -qo "$file" 'templates/*' -d "$web" ;;
        xwiki-platform-flamingo-skin-resources) unzip -qo "$file" -x 'META-INF/*' -d "$web/skins" ;;
        *) continue ;;
      esac
      count=$((count + 1))
    done
    for file in $(find . -path '*-SNAPSHOT/*.war'); do
      unzip -qo "$file" -x 'META-INF/*' 'WEB-INF/*' -d "$web"
      count=$((count + 1))
    done
    # The pages are in the database, or not there at all: `install` imports them, or installs them.
    count=$((count + $(find . -path '*-SNAPSHOT/*.xar' | wc -l)))
    echo "$count"
    ;;

  serve)
    # Stays until the sandbox goes: an idle one is stopped, with what runs in it.
    rm -f /var/tmp/xwiki-*.lck
    cd "$HOME/show/before" && bash start_xwiki.sh -p "$2" -sp 8180 > "$HOME/show/before.log" 2>&1 &
    if [ -n "${3:-}" ]; then
      cd "$HOME/show/after" && bash start_xwiki.sh -p "$3" -sp 8181 > "$HOME/show/after.log" 2>&1 &
    fi
    wait
    ;;

  install)
    state="$2"
    site="http://localhost:$3/xwiki"
    for try in $(seq 120); do
      if curl -sf -o /dev/null "$site/rest"; then break; fi
      if [ "$try" = 120 ]; then echo "XWiki did not start" >&2; exit 1; fi
      sleep 1
    done
    # The first page takes long to come.
    warm() { curl -s -o /dev/null --max-time 120 --user Admin:admin "$site/bin/view/Main/" || true; }
    cd "$HOME/built/$state"
    if [ -n "${4:-}" ]; then
      files=
      for file in $(find . -path '*-SNAPSHOT/*.xar'); do
        artifact="$(basename "$(dirname "$(dirname "$file")")")"
        if [ -z "$(find "$HOME/show/$state/data/extension/repository" -maxdepth 1 -name "*%3A$artifact")" ]; then
          # Not every extension of Platform comes with XWiki. The jars that this one needs come with it.
          files="$files $file"
          continue
        fi
        curl -sSf --max-time 600 --user Admin:admin -X POST -H 'Content-Type: application/octet-stream' -o /dev/null \
          --data-binary "@$file" "$site/rest/wikis/xwiki?backup=true&history=RESET"
      done
      if [ -z "$files" ]; then warm; exit 0; fi
    else
      files="$(find . -path '*-SNAPSHOT/*' \( -name '*.xar' -o -name '*.jar' \) \
        ! -name '*-sources.jar' ! -name '*-javadoc.jar' ! -name '*-tests.jar' ! -path '*-test*/*' | sort)"
    fi
    if [ -z "$files" ]; then echo "The build made no extension" >&2; exit 1; fi
    ids="$(for file in $files; do
      version="$(dirname "$file")"
      artifact="$(dirname "$version")"
      group="$(dirname "$artifact" | sed 's#^\./##; s#/#.#g')"
      printf '%s %s\n' "$group:$(basename "$artifact")" "$(basename "$version")"
    done | sort -u)"
    {
      echo '<jobRequest xmlns="http://www.xwiki.org"><id><element>factory</element></id>'
      echo '<interactive>false</interactive><remote>false</remote><verbose>false</verbose>'
      echo '<property><key>extensions</key><value><list xmlns="">'
      echo "$ids" | while read -r id version; do
        type=org.xwiki.extension.version.internal.DefaultVersion
        printf '<org.xwiki.extension.ExtensionId><id>%s</id><version class="%s" serialization="custom">' "$id" "$type"
        printf '<%s><string>%s</string></%s></version></org.xwiki.extension.ExtensionId>\n' "$type" "$version" "$type"
      done
      echo '</list></value></property><property><key>interactive</key><value><boolean xmlns="">false</boolean></value>'
      echo '</property><property><key>namespaces</key><value><list xmlns=""><string>wiki:xwiki</string></list></value>'
      echo '</property></jobRequest>'
    } > "$HOME/show/$state.xml"
    curl -sS --fail-with-body --max-time 600 --user Admin:admin -X PUT -H 'Content-Type: text/xml' \
      --upload-file "$HOME/show/$state.xml" "$site/rest/jobs?jobType=install&async=false" \
      > "$HOME/show/$state.status" || { sed 's/<[^>]*>/ /g' "$HOME/show/$state.status" | head -c 1000 >&2; exit 1; }
    # What the job says is not enough: each file must be the one that was built for this state.
    installed="$(find "$HOME/show/$state/data/extension/repository" -type f -exec sha256sum {} + | cut -d' ' -f1)"
    for file in $files; do
      case "$installed" in
        *"$(sha256sum "$file" | cut -d' ' -f1)"*) ;;
        *) echo "$(basename "$file") could not be installed" >&2
          grep -o '<errorMessage>[^<]*' "$HOME/show/$state.status" | head -3 >&2 || true
          exit 1 ;;
      esac
    done
    warm
    ;;
esac
