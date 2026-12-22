#!/bin/sh
# Checks a built image: sh test/smoke-test.sh <image> [<platform>]
set -eu
export MSYS_NO_PATHCONV=1

if [ $# -lt 1 ]; then
  echo "Usage: sh test/smoke-test.sh <image> [<platform>]" >&2
  exit 2
fi

image="$1"
platform="${2:-}"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
node_major="$(tr -d '[:space:]' < "$repo_root/.nvmrc")"

container=""
cleanup() {
  if [ -n "$container" ]; then
    docker rm -f -v "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

fail() {
  echo "FAIL: $1" >&2
  if [ -n "$container" ]; then
    echo "--- last 50 lines of container log ---" >&2
    docker logs --tail 50 "$container" >&2 2>&1 || true
  fi
  exit 1
}

# Empty folders for the state and the configuration, as with bind mounts on a new host, and the
# privileges of compose.example.yaml.
set -- --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --cap-add DAC_OVERRIDE \
  --cap-add SETUID --cap-add SETGID --cap-add KILL --security-opt no-new-privileges:true \
  --mount type=volume,dst=/var/lib/samba,volume-nocopy \
  --mount type=volume,dst=/data/config,volume-nocopy "$image"
[ -z "$platform" ] || set -- --platform "$platform" "$@"
container="$(docker run -d "$@")" || fail "could not start $image"

# 1. smbd is running (long timeout for arm64 under QEMU)
i=0
until docker exec "$container" pgrep -x smbd >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && fail "smbd did not start within 60 seconds"
  sleep 1
done
echo "ok: smbd is running"

# 2. s6-overlay is PID 1
pid1="$(docker exec "$container" cat /proc/1/comm 2>&1)" || fail "could not read /proc/1/comm"
[ "$pid1" = "s6-svscan" ] || fail "PID 1 is '$pid1', expected s6-svscan"
echo "ok: s6-overlay is PID 1"

# 3. testparm accepts the configuration
if ! testparm_out="$(docker exec "$container" testparm -s 2>&1)"; then
  fail "testparm -s failed: $testparm_out"
fi
echo "ok: testparm -s accepts smb.conf"

# 4. OCI labels
source_label="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.source" }}' "$image")"
[ "$source_label" = "https://github.com/hendrikwhansen/sambadrome" ] || fail "image label org.opencontainers.image.source is '$source_label'"
license_label="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.licenses" }}' "$image")"
[ "$license_label" = "MIT" ] || fail "image label org.opencontainers.image.licenses is '$license_label'"
echo "ok: OCI labels for source and license"

# 5. Node major matches .nvmrc
node_version="$(docker exec "$container" node --version 2>&1)" || fail "could not run node: $node_version"
case "$node_version" in
  v"$node_major".*) ;;
  *) fail "image has Node $node_version, but .nvmrc wants major $node_major. Update .nvmrc and engines in package.json together with the base image." ;;
esac
echo "ok: Node $node_version matches .nvmrc ($node_major)"

# 6. no deprecation warnings from s6-overlay
if docker logs "$container" 2>&1 | grep -i deprecated >/dev/null; then
  fail "container log contains a deprecation warning"
fi
echo "ok: no deprecation warnings in the log"

# 7. init-samba created config.json and generated smb.conf from it
docker exec "$container" grep -q '"version": 1' /data/config/config.json 2>/dev/null ||
  fail "/data/config/config.json was not created"
docker logs "$container" 2>&1 | grep 'sambadrome: configuration loaded' >/dev/null ||
  fail "the log does not say that the configuration was loaded"
echo "ok: smb.conf is generated from config.json"

# 8. the web UI answers, with the security headers, and runs without root
ask_webui='fetch("http://127.0.0.1:8080/", { redirect: "manual" }).then(
  (response) => process.exit(response.headers.has("content-security-policy") ? 0 : 1),
  () => process.exit(1),
)'
i=0
until docker exec "$container" node -e "$ask_webui" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && fail "the web UI did not answer within 60 seconds"
  sleep 1
done
webui_user="$(docker exec "$container" sh -c 'stat -c %U /proc/$(pgrep -f "[s]rc/server.ts")' 2>&1)" ||
  fail "could not find the web UI process: $webui_user"
[ "$webui_user" = "webui" ] || fail "the web UI runs as '$webui_user', expected webui"
echo "ok: the web UI answers and runs as webui"

# 9. a new installation is in setup mode, with the token in the log
location="$(docker exec "$container" node -e 'fetch("http://127.0.0.1:8080/", { redirect: "manual" }).then(
  (response) => console.log(response.headers.get("location")),
)' 2>&1)" || fail "could not ask the web UI: $location"
[ "$location" = "/setup" ] || fail "the web UI redirects to '$location', expected /setup"
docker logs "$container" 2>&1 | grep -E '^sambadrome: setup token: [0-9a-f]{32}$' >/dev/null ||
  fail "the setup token is not in the log"
echo "ok: the web UI is in setup mode"

# 10. discovery is off by default, and the daemons are in the image
docker exec "$container" ls /run/service | grep -q wsdd &&
  fail "wsdd runs although DISCOVERY is not set"
docker exec "$container" wsdd --version >/dev/null 2>&1 || fail "wsdd does not start in the image"
docker exec "$container" ls /run/service | grep -q avahi &&
  fail "avahi runs although DISCOVERY is not set"
docker exec "$container" avahi-daemon --version >/dev/null 2>&1 || fail "avahi does not start in the image"
echo "ok: discovery is off by default, and its daemons are in the image"

# 11. no program can give its caller the rights of its owner or group
setuid="$(docker exec "$container" find / -xdev -perm /6000 -type f 2>&1)" || fail "could not search for setuid programs: $setuid"
[ -z "$setuid" ] || fail "setuid or setgid programs in the image: $setuid"
echo "ok: no setuid or setgid programs"

# 12. the health check passes
health="$(docker exec "$container" /usr/local/bin/healthcheck 2>&1)" || fail "the health check fails: $health"
echo "ok: the health check passes"

echo "Smoke test passed: $image"
