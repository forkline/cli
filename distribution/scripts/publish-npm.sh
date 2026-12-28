#!/usr/bin/env bash
set -euo pipefail

TAG="${1:?Usage: publish-npm.sh <tag> <packages-dir>}"
PACKAGES_DIR="${2:?Usage: publish-npm.sh <tag> <packages-dir>}"

VERSION="${TAG#v}"

if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.]+)?$ ]]; then
  echo "ERROR: invalid version format: $VERSION (from tag $TAG)" >&2
  exit 1
fi

if [[ ! -d "$PACKAGES_DIR" ]]; then
  echo "ERROR: packages directory not found: $PACKAGES_DIR" >&2
  exit 1
fi

if [[ "$VERSION" =~ - ]]; then
  DIST_TAG="next"
else
  DIST_TAG="latest"
fi

DRY_RUN="${PUBLISH_DRY_RUN:-false}"

PLATFORM_PKGS=(
  cli-darwin-arm64
  cli-darwin-x64
  cli-linux-arm64-gnu
  cli-linux-arm64-musl
  cli-linux-x64-gnu
  cli-linux-x64-musl
  cli-win32-arm64
  cli-win32-x64
)

check_pkg_exists() {
  local pkg_name="$1"
  local remote_version
  remote_version="$(npm view "@forkline/${pkg_name}@${VERSION}" version 2>/dev/null || true)"
  if [[ "$remote_version" == "$VERSION" ]]; then
    return 0
  fi
  return 1
}

wait_pkg_exists() {
  local pkg_name="$1"
  local max_attempts="${2:-20}"
  local attempt=1
  while [[ "$attempt" -le "$max_attempts" ]]; do
    if check_pkg_exists "$pkg_name"; then
      return 0
    fi
    echo "  waiting for registry propagation: @forkline/${pkg_name}@${VERSION} (attempt ${attempt}/${max_attempts})"
    sleep 15
    attempt=$((attempt + 1))
  done
  return 1
}

validate_pkg_metadata() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local local_version local_name

  local_version="$(node -p "require(process.argv[1]).version" "$(realpath "$pkg_dir/package.json")")"
  local_name="$(node -p "require(process.argv[1]).name" "$(realpath "$pkg_dir/package.json")")"

  if [[ "$local_version" != "$VERSION" ]]; then
    echo "ERROR: package ${pkg_name} has version ${local_version}, expected ${VERSION}" >&2
    exit 1
  fi
  if [[ "$local_name" != "@forkline/${pkg_name}" ]]; then
    echo "ERROR: package name mismatch — expected @forkline/${pkg_name}, got ${local_name}" >&2
    exit 1
  fi
}

publish_pkg() {
  local pkg_dir="$1"
  local pkg_name="$2"

  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY RUN] packing $pkg_name from $pkg_dir"
    (cd "$pkg_dir" && npm pack)
  else
    echo "PUBLISH: $pkg_name (tag=$DIST_TAG)"
    npm publish "$pkg_dir" --access public --tag "$DIST_TAG"
  fi
}

echo "=== Checking existing packages at version $VERSION ==="
SKIP_PLATFORM=()
PUBLISH_PLATFORM=()

for pkg in "${PLATFORM_PKGS[@]}"; do
  pkg_dir="$PACKAGES_DIR/$pkg"
  if [[ ! -d "$pkg_dir" ]]; then
    echo "ERROR: platform package directory missing: $pkg_dir" >&2
    exit 1
  fi
  validate_pkg_metadata "$pkg_dir" "$pkg"

  if check_pkg_exists "$pkg"; then
    echo "  EXISTS (skip): @forkline/$pkg@$VERSION"
    SKIP_PLATFORM+=("$pkg")
  else
    echo "  missing:       @forkline/$pkg@$VERSION (will publish)"
    PUBLISH_PLATFORM+=("$pkg")
  fi
done

if [[ ! -d "$PACKAGES_DIR/cli" ]]; then
  echo "ERROR: wrapper package directory missing: $PACKAGES_DIR/cli" >&2
  exit 1
fi
validate_pkg_metadata "$PACKAGES_DIR/cli" "cli"

if [[ ! -d "$PACKAGES_DIR/opencode-plugin" ]]; then
  echo "ERROR: OpenCode plugin package directory missing: $PACKAGES_DIR/opencode-plugin" >&2
  exit 1
fi
validate_pkg_metadata "$PACKAGES_DIR/opencode-plugin" "opencode-plugin"

echo ""
echo "Summary: ${#SKIP_PLATFORM[@]} existing, ${#PUBLISH_PLATFORM[@]} to publish"

if [[ "${#PUBLISH_PLATFORM[@]}" -gt 0 ]]; then
  echo ""
  echo "=== Publishing ${#PUBLISH_PLATFORM[@]} platform package(s) (dist-tag: $DIST_TAG) ==="
  for pkg in "${PUBLISH_PLATFORM[@]}"; do
    publish_pkg "$PACKAGES_DIR/$pkg" "@forkline/$pkg"
  done
else
  echo ""
  echo "=== All 8 platform packages already published at $VERSION ==="
fi

echo ""
echo "=== Pre-wrapper check: verifying all 8 platform packages on registry ==="
if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY RUN] Skipping registry verification (would check all 8 platform packages)"
else
  WRAPPER_BLOCKED=false
  for pkg in "${PLATFORM_PKGS[@]}"; do
    if ! wait_pkg_exists "$pkg"; then
      echo "  MISSING: @forkline/$pkg@$VERSION" >&2
      WRAPPER_BLOCKED=true
    fi
  done

  if [[ "$WRAPPER_BLOCKED" == "true" ]]; then
    echo "ERROR: not all 8 platform packages exist at $VERSION — cannot publish wrapper" >&2
    exit 1
  fi
  echo "All 8 platform packages verified on registry"
fi

WRAPPER_SKIPPED=false
if check_pkg_exists "cli"; then
  echo ""
  echo "SKIP: @forkline/cli@$VERSION already published"
  WRAPPER_SKIPPED=true
else
  echo ""
  echo "=== Publishing wrapper package (dist-tag: $DIST_TAG) ==="
  publish_pkg "$PACKAGES_DIR/cli" "@forkline/cli"
fi

echo ""
echo "=== Verifying wrapper on registry ==="
if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY RUN] Skipping wrapper registry verification"
elif [[ "$WRAPPER_SKIPPED" == "true" ]]; then
  echo "Wrapper was already present — skipping verification"
else
  if ! wait_pkg_exists "cli"; then
    echo "ERROR: @forkline/cli@$VERSION not found on registry after publish" >&2
    exit 1
  fi
  echo "Wrapper verified on registry"
fi

# Last: it depends on the wrapper at this version.
#
# The CLI packages are made from the release's own binaries. The plugin is made from sources that the
# mirror keeps in its default branch, which every release writes anew, so a late run for an older
# release must publish nothing: not under an old version, and not moving the dist-tag back.
publish_plugin() {
  local plugin="@forkline/opencode-plugin" published source_version verdict

  if check_pkg_exists "opencode-plugin"; then
    echo "SKIP: ${plugin}@$VERSION already published"
    return 0
  fi

  published="$(npm view "$plugin" versions --json 2>/dev/null || true)"
  source_version="$(node -p "require(process.argv[1]).forklineSourceVersion || ''" \
    "$(realpath "$PACKAGES_DIR/opencode-plugin/package.json")")"
  # "ok", or why not: newer <version> | stale <version> | unknown
  verdict="$(PUBLISHED="$published" SOURCE="$source_version" node -e '
    const version = process.argv[1]
    const parts = (v) => {
      const [core, ...pre] = v.split("-")
      return { core: core.split(".").map(Number), pre: pre.length ? pre.join("-").split(".") : [] }
    }
    const compare = (a, b) => {
      const [x, y] = [parts(a), parts(b)]
      for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i]
      if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length
      return x.pre.join(".").localeCompare(y.pre.join("."), "en", { numeric: true })
    }
    let listed
    try {
      listed = JSON.parse(process.env.PUBLISHED)
    } catch {
      listed = undefined
    }
    if (listed?.error?.code === "E404") listed = []
    if (typeof listed === "string") listed = [listed]
    const source = process.env.SOURCE
    // A release candidate, published or only synced, holds no stable release back.
    const holds = (v) => version.includes("-") || !v.includes("-")
    if (source && holds(source) && compare(source, version) > 0) console.log("newer " + source)
    else if (!Array.isArray(listed)) console.log("unknown")
    else {
      const rivals = listed.filter(holds)
      const newest = rivals.sort(compare).at(-1)
      if (newest && compare(newest, version) > 0) console.log("newer " + newest)
      else console.log(source && source !== version ? "stale " + source : "ok")
    }
  ' "$VERSION")"

  case "$verdict" in
    ok) ;;
    newer\ *)
      echo "SKIP: ${plugin}@$VERSION is not published: ${verdict#newer } is newer"
      return 0
      ;;
    stale\ *)
      echo "ERROR: the plugin sources in this repository are of ${verdict#stale }, not $VERSION. The CLI packages of $VERSION are published." >&2
      echo "Sync the release $TAG again, then run the npm publish workflow again for $TAG." >&2
      return 1
      ;;
    *)
      echo "ERROR: could not read the published versions of ${plugin}. The CLI packages of $VERSION are published." >&2
      echo "Run the npm publish workflow again for $TAG." >&2
      return 1
      ;;
  esac

  echo "=== Publishing the OpenCode plugin (dist-tag: $DIST_TAG) ==="
  if ! publish_pkg "$PACKAGES_DIR/opencode-plugin" "$plugin"; then
    echo "ERROR: could not publish ${plugin}@$VERSION. The CLI packages of $VERSION are published." >&2
    echo "If npm refused the publisher: the package needs a trusted publisher on npmjs.com (repository forkline/cli," >&2
    echo "workflow npm-publish.yml), which can be added once a first version has been published by hand." >&2
    echo "Then run the npm publish workflow again for $TAG." >&2
    return 1
  fi
  if [[ "$DRY_RUN" != "true" ]] && ! wait_pkg_exists "opencode-plugin"; then
    echo "ERROR: ${plugin}@$VERSION not found on registry after publish" >&2
    return 1
  fi
}

echo ""
publish_plugin || exit 1

echo ""
echo "=== Complete: $VERSION (tag: $DIST_TAG) ==="
