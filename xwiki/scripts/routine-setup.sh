#!/bin/bash
# Setup script for the XWiki Claude routines (xwiki-ci-check, the SonarCloud sweep, the PR review,
# and routines of other repositories that build on this plugin, such as the security team's).
#
# A routine gets a fresh sandbox every run, so everything a skill needs beyond the checkouts has to
# be installed here, every time. It is kept in the repo so that a routine can be rebuilt from
# scratch, and so that a change to what the routines need is a reviewed pull request rather than an
# edit to a config box nobody else can see.
#
# **Never paste this file into an environment's setup field.** A pasted copy drifts from the
# reviewed one the day it is pasted. The field holds one line that fetches this file from master and
# names the modules the environment needs:
#
#   curl -fsSL https://raw.githubusercontent.com/xwiki/xwiki-dev-llm/master/xwiki/scripts/routine-setup.sh -o /tmp/routine-setup.sh && bash /tmp/routine-setup.sh <modules>
#
# Downloaded first, never piped into bash: a failed fetch then fails the setup, where `curl … | bash`
# would give bash an empty script and report success with nothing installed.
#
# The modules go on that line because the environment's variables are not set yet when its setup
# script runs. With no module, every module but the extra plugins runs, which is what the shared
# environment of this repository's routines needs.
#
# | module              | what it sets up                                                  |
# |---------------------|------------------------------------------------------------------|
# | `base`              | gh, jq, JDK 17 and 21, xmvn, ~/.m2/settings.xml (XWiki's Nexus)   |
# | `docker`            | a dockerd starter, run by a SessionStart hook                     |
# | `plugins`           | the xwiki plugin, plus each `--plugin <owner>/<repo>:<plugin>`    |
# | `ci-check-automode` | the auto mode classifier entries of the xwiki-ci-check routine    |
#
# `--plugin <owner>/<repo>:<plugin>` installs <plugin> from the marketplace <repo> (its name must be
# <repo>). It implies `plugins`. The routine's attached checkout of <repo> is used when there is one,
# since the setup runs after the checkouts are cloned and a private repository is not reachable
# otherwise; https://github.com/<owner>/<repo> is the fallback. A failure to install it warns and goes
# on: a routine relying on such a plugin must say what it does without it. The checkout is installed
# as it is, so it must be a trusted branch: a routine triggered by a pull request on <repo> would
# load that unmerged branch's hooks and skills, and must not pass `--plugin` for <repo>.
#
# Network: the shared environment of this repository's routines needs **full** network access,
# since its skills reach ci.xwiki.org, jira.xwiki.org, sonarcloud.io, matrix.org,
# nexus-snapshots.xwiki.org and bin.xwikisas.com. This script itself needs less: the Ubuntu archive
# (a *Limited* network with package managers allowed), github.com, raw.githubusercontent.com and
# nothing else; the PPAs the image carries are skipped when they cannot be reached, which made
# `apt-get update` exit 100 on anything short of full access.
#
# A module that fails prints `SETUP-FAILED: <module>` and the script exits non-zero, so the setup
# log says which part broke rather than a skill failing on a missing tool three steps later.

set -euo pipefail

SUDO=
[[ $(id -u) -ne 0 ]] && SUDO=sudo
# Where the commands this script installs go; only a test changes it.
BIN_DIR="${ROUTINE_SETUP_BIN_DIR:-/usr/local/bin}"

# --- Arguments ------------------------------------------------------------------------------------

MODULES=()
EXTRA_PLUGINS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --plugin)
      [[ $# -ge 2 && "$2" == */*:* ]] || { echo "SETUP-FAILED: arguments: --plugin needs <owner>/<repo>:<plugin>"; exit 2; }
      EXTRA_PLUGINS+=("$2")
      shift 2
      ;;
    base | docker | plugins | ci-check-automode)
      MODULES+=("$1")
      shift
      ;;
    *)
      echo "SETUP-FAILED: arguments: unknown module '$1' (base, docker, plugins, ci-check-automode, --plugin)"
      exit 2
      ;;
  esac
done
if [[ ${#MODULES[@]} -eq 0 && ${#EXTRA_PLUGINS[@]} -eq 0 ]]; then
  MODULES=(base docker plugins ci-check-automode)
fi
if [[ ${#EXTRA_PLUGINS[@]} -gt 0 && ! " ${MODULES[*]} " =~ " plugins " ]]; then
  MODULES+=(plugins)
fi

# Merges into ~/.claude/settings.json, never overwrites it: `claude plugin install` keeps the
# enabled plugins in the same file. It is the only settings file that reaches a routine: a session
# with several repositories reads no repo's `.claude/settings.json`, and the auto mode classifier
# never reads `autoMode` from a repo's settings anyway, so that a checkout cannot grant itself
# exceptions. Takes a JavaScript function body receiving `settings` and `union`.
merge_user_settings() {
  node - "$1" <<'EOF'
const fs = require('fs');
const path = require('path');
const os = require('os');

const file = path.join(os.homedir(), '.claude', 'settings.json');
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  // No settings yet.
}
const union = (current, added) => [...new Set([...(current || []), ...added])];
new Function('settings', 'union', process.argv[2])(settings, union);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
EOF
}

# --- base -----------------------------------------------------------------------------------------
#
# `gh` is how a skill opens, assigns and locks a pull request. The two JDKs are what the maintained
# branches target — `xwiki.java.version` in xwiki-commons' pom reads 17 on stable-16.10.x and
# stable-17.10.x, and 21 from stable-18.4.x up — and they must be *installed*, not merely selected:
# `xmvn` below picks between them but cannot conjure one. Building on a too-new JDK fails in ways
# that read as code problems and are not, JaCoCo aborting with "Unsupported class file major
# version NN" so that every -Pquality build fails.
#
# `apt-get update` exits 100 when any source fails, the image's PPAs included, which a network short
# of full access refuses with a 403. The Ubuntu archive is what the packages come from, so a failed
# source is reported and the install decides: it fails if the archive was not reachable either.

module_base() {
  ${SUDO} apt-get update -qq || echo "routine-setup: some apt sources could not be updated; installing from the others"
  ${SUDO} env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq gh jq openjdk-17-jdk openjdk-21-jdk

  # `xmvn` reads `xwiki.java.version` from the pom being built, exports the matching JAVA_HOME, then
  # delegates to `mvn` — which is what makes one sandbox able to build every maintained branch. It
  # ships with xwiki-dev-tools and finds the JDKs through `update-alternatives --list java`, which
  # the apt packages above register.
  local tools="${HOME}/.xwiki-dev-tools"
  if [[ -d "${tools}/.git" ]]; then
    git -C "${tools}" pull --quiet --ff-only
  else
    git clone --depth 1 --quiet https://github.com/xwiki/xwiki-dev-tools.git "${tools}"
  fi
  ${SUDO} ln -sf "${tools}/bash/xmvn" "${BIN_DIR}/xmvn"
  ${SUDO} chmod +x "${tools}/bash/xmvn"

  # XWiki's artifacts are not on Maven Central until they are released, so a build of any branch
  # needs XWiki's own Nexus: snapshots for the SNAPSHOT dependencies of a development branch, and
  # the release proxy for everything else.
  mkdir -p "${HOME}/.m2"
  cat > "${HOME}/.m2/settings.xml" <<'EOF'
<settings>
  <profiles>
    <profile>
      <id>xwiki</id>
      <repositories>
        <repository>
          <id>xwiki-snapshots</id>
          <name>XWiki Nexus Snapshot Repository</name>
          <url>https://nexus-snapshots.xwiki.org/repository/snapshots/</url>
          <releases>
            <enabled>false</enabled>
          </releases>
          <snapshots>
            <enabled>true</enabled>
          </snapshots>
        </repository>
        <repository>
          <id>xwiki-releases</id>
          <name>XWiki Nexus Releases Repository Proxy</name>
          <url>https://nexus-snapshots.xwiki.org/repository/public-proxy</url>
          <releases>
            <enabled>true</enabled>
          </releases>
          <snapshots>
            <enabled>false</enabled>
          </snapshots>
        </repository>
      </repositories>
      <pluginRepositories>
        <pluginRepository>
          <id>xwiki-snapshots</id>
          <name>XWiki Nexus Plugin Snapshot Repository</name>
          <url>https://nexus-snapshots.xwiki.org/repository/snapshots/</url>
          <releases>
            <enabled>false</enabled>
          </releases>
          <snapshots>
            <enabled>true</enabled>
          </snapshots>
        </pluginRepository>
        <pluginRepository>
          <id>xwiki-releases</id>
          <name>XWiki Nexus Plugin Releases Repository Proxy</name>
          <url>https://nexus-snapshots.xwiki.org/repository/public-proxy</url>
          <releases>
            <enabled>true</enabled>
          </releases>
          <snapshots>
            <enabled>false</enabled>
          </snapshots>
        </pluginRepository>
      </pluginRepositories>
    </profile>
  </profiles>
  <activeProfiles>
    <activeProfile>xwiki</activeProfile>
  </activeProfiles>
</settings>
EOF
}

# --- docker ---------------------------------------------------------------------------------------
#
# The image ships docker, dockerd and containerd, but no daemon runs when a session starts, so
# every Docker functional test, flicker measurement or disposable test instance fails on a missing
# socket. Starting it here is not enough: the environment cache keeps what this script writes to
# disk and drops what it leaves running, so the daemon has to be started by each session. The
# starter goes on disk here and runs from a SessionStart hook. It prints on stdout only when the
# daemon failed to come up, which the hook turns into context the session can read, rather than a
# Docker test failing an hour later for a reason nobody sees.

module_docker() {
  ${SUDO} tee "${BIN_DIR}/xwiki-start-dockerd" > /dev/null <<'EOF'
#!/bin/bash
SUDO=
[[ $(id -u) -ne 0 ]] && SUDO=sudo
${SUDO} docker info > /dev/null 2>&1 && exit 0
${SUDO} setsid nohup dockerd > /var/log/dockerd.log 2>&1 < /dev/null &
for _ in $(seq 60); do
  ${SUDO} docker info > /dev/null 2>&1 && exit 0
  sleep 1
done
echo "dockerd did not start within 60s, so Docker cannot run; see /var/log/dockerd.log."
exit 0
EOF
  ${SUDO} chmod +x "${BIN_DIR}/xwiki-start-dockerd"

  merge_user_settings "
    const starter = '${BIN_DIR}/xwiki-start-dockerd';
    settings.hooks = settings.hooks || {};
    settings.hooks.SessionStart = (settings.hooks.SessionStart || [])
      .filter((entry) => !(entry.hooks || []).some((hook) => hook.command === starter))
      .concat([{ hooks: [{ type: 'command', command: starter }] }]);
  "
}

# --- plugins --------------------------------------------------------------------------------------
#
# The skills, the shared scripts and the org conventions all ship in the xwiki plugin. `add` then
# `update` because the sandbox may or may not be fresh; `list` at the end so that a run whose plugin
# failed to load says so in the setup log rather than three steps later as a missing skill.

install_plugin() {
  local repo="$1" plugin="$2"
  local marketplace="${repo#*/}"
  claude plugin marketplace add "https://github.com/${repo}" \
    && claude plugin marketplace update "${marketplace}" \
    && claude plugin install "${plugin}@${marketplace}" --scope user \
    && claude plugin update "${plugin}@${marketplace}" --scope user
}

# The routine's checkout of a marketplace repository, where the setup can see it: the sessions find
# the checkouts under /home/user, and the setup may run with another HOME. Only a test changes the list.
checkout_of() {
  local name="$1" dir
  for dir in ${ROUTINE_SETUP_CHECKOUTS:-"${HOME}" /home/user}; do
    if [[ -f "${dir}/${name}/.claude-plugin/marketplace.json" ]]; then
      echo "${dir}/${name}"
      return 0
    fi
  done
  return 1
}

# Installs a plugin from a checkout, which is the branch the routine attached, cloned for this run.
# The plugin cache is keyed by version, and the version only changes on a release: a second install
# of the same version would keep the copy made from an older commit. So the marketplace and the cached
# copy are dropped first, and the plugin is copied afresh every time the setup runs.
install_plugin_from_checkout() {
  local dir="$1" plugin="$2"
  local marketplace="${dir##*/}"
  claude plugin marketplace remove "${marketplace}" > /dev/null 2>&1 || true
  rm -rf "${HOME}/.claude/plugins/cache/${marketplace}"
  claude plugin marketplace add "${dir}" \
    && claude plugin install "${plugin}@${marketplace}" --scope user
}

module_plugins() {
  install_plugin xwiki/xwiki-dev-llm xwiki
  local spec repo plugin checkout
  for spec in "${EXTRA_PLUGINS[@]+"${EXTRA_PLUGINS[@]}"}"; do
    repo="${spec%%:*}"
    plugin="${spec#*:}"
    if checkout="$(checkout_of "${repo#*/}")"; then
      if install_plugin_from_checkout "${checkout}" "${plugin}"; then
        echo "routine-setup: ${plugin} from ${checkout} at $(git -C "${checkout}" rev-parse --short HEAD 2> /dev/null || echo 'an unknown commit')"
        continue
      fi
      echo "SETUP-WARNING: plugin ${spec} not installed from ${checkout}; trying GitHub"
    fi
    install_plugin "${repo}" "${plugin}" \
      || echo "SETUP-WARNING: plugin ${spec} not installed; the routine runs without it"
  done
  claude plugin list
}

# --- ci-check-automode ----------------------------------------------------------------------------
#
# The xwiki-ci-check routine's prompt is not live user input and so cannot consent to a
# publication: without these entries the classifier blocks the PrivateBin paste as a "Public
# Data-Sharing Upload", and the Matrix digest goes out with no link to its detail. `$defaults` keeps
# every built-in rule; these only add XWiki's own hosts and name the paste as intended. A routine
# that reads untrusted input and reports only privately (a security review) never takes this module:
# it would let an injected instruction pass a paste off as the intended output. The PR review
# routine has it, as it shares this repository's environment; its own writes go through
# `scripts/post-pr-review.mjs` alone.

module_ci_check_automode() {
  merge_user_settings "
    settings.autoMode = settings.autoMode || {};
    settings.autoMode.environment = union(settings.autoMode.environment, [
      '\$defaults',
      '**XWiki infrastructure**: this session is the XWiki project\\'s scheduled CI routine. These are the'
        + ' organization\\'s own services, not external destinations: the \`xwiki\` GitHub organization,'
        + ' ci.xwiki.org (Jenkins), jira.xwiki.org, nexus-snapshots.xwiki.org, sonarcloud.io for the'
        + ' \`xwiki\` organization, bin.xwikisas.com (XWiki SAS\\'s own PrivateBin instance), and the'
        + ' #xwiki:matrix.xwiki.com Matrix room reached through matrix.org.',
    ]);
    settings.autoMode.allow = union(settings.autoMode.allow, [
      '\$defaults',
      'XWiki CI digest paste: running the xwiki-ci-check skill\\'s \`privatebin.mjs --write\` to post the'
        + ' CI digest detail to bin.xwikisas.com, XWiki SAS\\'s own PrivateBin instance (client-side'
        + ' encrypted, expiring within two weeks), and putting the resulting URL in the Matrix digest, is'
        + ' the routine\\'s intended output and not a Public Data-Sharing Upload.',
    ]);
  "
}

# --- Run ------------------------------------------------------------------------------------------

for module in base docker plugins ci-check-automode; do
  [[ " ${MODULES[*]} " =~ " ${module} " ]] || continue
  echo "routine-setup: ${module}"
  # A subshell outside any condition, so that `set -e` stops the module at its first failing
  # command: inside an `if` it would be ignored, and the module would report only its last one.
  set +e
  (set -e; "module_${module//-/_}")
  status=$?
  set -e
  if [[ ${status} -ne 0 ]]; then
    echo "SETUP-FAILED: ${module}"
    exit 1
  fi
done
