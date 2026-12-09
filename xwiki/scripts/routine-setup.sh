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
#   curl -fsSL --max-time 60 https://raw.githubusercontent.com/xwiki/xwiki-dev-llm/master/xwiki/scripts/routine-setup.sh -o /tmp/routine-setup.sh && bash /tmp/routine-setup.sh <modules>
#
# Downloaded first, never piped into bash: a failed fetch then fails the setup, where `curl … | bash`
# would give bash an empty script and report success with nothing installed. `--max-time` because the
# fetch runs before this script can limit anything.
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
# | `bot-guard`         | a hook refusing GitHub writes made with the session's own access   |
#
# `--plugin <owner>/<repo>:<plugin>` adds the marketplace https://github.com/<owner>/<repo>, whose
# name must be <repo>, and installs <plugin> from it. It implies `plugins`. A failure to install it
# warns and goes on, since a private repository may not be reachable at setup time: a routine
# relying on such a plugin must say what it does without it.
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
#
# Nothing waits forever: a network that drops the packets of a refused host, instead of refusing
# them, would otherwise hold the setup until the platform gives up, with no line saying where. Each
# download has a time limit, git never asks for a password, and the output, each module's start time
# included, is also written to /tmp/routine-setup.log, where a session can read it: the environment
# caches the setup's result, so a session does not always see the setup run.

set -euo pipefail

LOG="${ROUTINE_SETUP_LOG:-/tmp/routine-setup.log}"
exec > >(tee -a "${LOG}") 2>&1
export GIT_TERMINAL_PROMPT=0
# Seconds a download may take, apt's included; only a test changes it.
NETWORK_TIMEOUT="${ROUTINE_SETUP_TIMEOUT:-600}"

# Runs a command under the time limit, saying so when it is reached. Without `timeout` (stock macOS,
# where only the tests run it), the command runs unlimited.
limited() {
  command -v timeout > /dev/null || { "$@"; return; }
  local status=0
  timeout "${NETWORK_TIMEOUT}" "$@" || status=$?
  [[ ${status} -eq 124 ]] && echo "routine-setup: timed out after ${NETWORK_TIMEOUT}s: $*"
  return ${status}
}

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
    base | docker | plugins | ci-check-automode | bot-guard)
      MODULES+=("$1")
      shift
      ;;
    *)
      echo "SETUP-FAILED: arguments: unknown module '$1' (base, docker, plugins, ci-check-automode, bot-guard, --plugin)"
      exit 2
      ;;
  esac
done
if [[ ${#MODULES[@]} -eq 0 && ${#EXTRA_PLUGINS[@]} -eq 0 ]]; then
  MODULES=(base docker plugins ci-check-automode bot-guard)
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
  # apt's own limits make an unreachable source fail in seconds, rather than at the overall limit.
  local apt_opts=(-o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=1)
  limited ${SUDO} apt-get "${apt_opts[@]}" update -qq \
    || echo "routine-setup: some apt sources could not be updated; installing from the others"
  limited ${SUDO} env DEBIAN_FRONTEND=noninteractive apt-get "${apt_opts[@]}" install -y -qq \
    gh jq openjdk-17-jdk openjdk-21-jdk

  # `xmvn` reads `xwiki.java.version` from the pom being built, exports the matching JAVA_HOME, then
  # delegates to `mvn` — which is what makes one sandbox able to build every maintained branch. It
  # ships with xwiki-dev-tools and finds the JDKs through `update-alternatives --list java`, which
  # the apt packages above register.
  local tools="${HOME}/.xwiki-dev-tools"
  if [[ -d "${tools}/.git" ]]; then
    limited git -C "${tools}" pull --quiet --ff-only
  else
    limited git clone --depth 1 --quiet https://github.com/xwiki/xwiki-dev-tools.git "${tools}"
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
  limited claude plugin marketplace add "https://github.com/${repo}" \
    && limited claude plugin marketplace update "${marketplace}" \
    && limited claude plugin install "${plugin}@${marketplace}" --scope user \
    && limited claude plugin update "${plugin}@${marketplace}" --scope user
}

module_plugins() {
  install_plugin xwiki/xwiki-dev-llm xwiki
  local spec
  for spec in "${EXTRA_PLUGINS[@]+"${EXTRA_PLUGINS[@]}"}"; do
    install_plugin "${spec%%:*}" "${spec#*:}" \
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
# it would let an injected instruction pass a paste off as the intended output, which is why the PR
# review routine, which reads untrusted pull requests, has an environment without it.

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

# --- bot-guard ------------------------------------------------------------------------------------
#
# A routine writes to GitHub as the bot, through scripts/bot-github.mjs: in the sandbox, `gh`, `curl`
# and the GitHub MCP server write under the routine owner's name whatever token they carry, as the
# proxy re-signs api.github.com requests. A prompt's rule can be skimmed, so a PreToolUse hook refuses
# such a write, and says what to use instead. It goes in the user settings of the routine alone: on a
# developer's machine `gh pr create` is the right tool. It sees Bash commands and the calls of any MCP
# server, refusing those of a GitHub one that write. The guard and the modules it imports are fetched
# from master (ROUTINE_SETUP_RAW overrides it, for a test), into a directory of their own.

module_bot_guard() {
  local raw="${ROUTINE_SETUP_RAW:-https://raw.githubusercontent.com/xwiki/xwiki-dev-llm/master}"
  local dir="${ROUTINE_SETUP_LIB_DIR:-/usr/local/lib/xwiki-routine}"
  ${SUDO} mkdir -p "${dir}"
  local file
  for file in bot-guard.mjs shell-commands.mjs invoked-directly.mjs; do
    curl -fsSL --max-time 60 "${raw}/xwiki/scripts/${file}" -o "/tmp/routine-setup-${file}"
    ${SUDO} mv "/tmp/routine-setup-${file}" "${dir}/${file}"
  done

  merge_user_settings "
    const guard = 'node ${dir}/bot-guard.mjs';
    settings.hooks = settings.hooks || {};
    settings.hooks.PreToolUse = (settings.hooks.PreToolUse || [])
      .filter((entry) => !(entry.hooks || []).some((hook) => hook.command === guard))
      .concat([{ matcher: 'Bash', hooks: [{ type: 'command', command: guard }] },
        { matcher: 'mcp__.*', hooks: [{ type: 'command', command: guard }] }]);
  "
}

# --- Run ------------------------------------------------------------------------------------------

for module in base docker plugins ci-check-automode bot-guard; do
  [[ " ${MODULES[*]} " =~ " ${module} " ]] || continue
  echo "routine-setup: ${module} ($(date -u +%H:%M:%S))"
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
