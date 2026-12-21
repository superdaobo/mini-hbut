#!/usr/bin/env bash
# OpenHarmony NDK 交叉编译与 ELF 产物验真脚本（#1496）。
#
# 功能：
# 1. 基于 OHOS_NDK_HOME（或 OHOS_SDK_HOME）定位 OpenHarmony Native LLVM Clang 与 sysroot；
# 2. 为 cc-rs（ring / libsqlite3-sys）与 Cargo 链接器自动生成 target/sysroot 包装脚本；
# 3. 校验 aarch64-unknown-linux-ohos 依赖树零 Tauri / 零桌面 Linux 依赖；
# 4. 执行 mini-hbut-core 交叉编译检查与 mini-hbut-ohos Release cdylib 链接；
# 5. 机械验真产物 libmini_hbut_ohos.so 为合法 ELF AArch64、动态导出必需符号且不依赖桌面 Linux 库。
#
# 用法：
#   OHOS_NDK_HOME=/path/to/ohos-sdk/linux/native bash scripts/build_ohos_so.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MANIFEST_PATH="$REPO_ROOT/apps/client/src-tauri/Cargo.toml"
TARGET_TRIPLE="aarch64-unknown-linux-ohos"
BUILD_PROFILE="${OHOS_BUILD_PROFILE:-release}"
CARGO_LOCKED_FLAG="${OHOS_CARGO_LOCKED:---locked}"
INSPECT_OUT="${OHOS_INSPECT_OUT:-}"
REQUIRED_SYMBOLS_RAW="${OHOS_REQUIRED_SYMBOLS:-mini_hbut_ohos_init_core mini_hbut_ohos_invoke_command mini_hbut_ohos_dispatch_scheme_request mini_hbut_ohos_free_string napi_register_module_v1}"

log() {
  echo "[ohos-ndk] $*"
}

fail() {
  echo "[ohos-ndk] ERROR: $*" >&2
  exit 1
}

resolve_native_root() {
  local raw="${OHOS_NDK_HOME:-${OHOS_SDK_HOME:-}}"
  if [ -z "$raw" ]; then
    fail "未设置 OHOS_NDK_HOME 或 OHOS_SDK_HOME（需指向 OpenHarmony SDK 的 native 目录或其上级目录）"
  fi
  if [ -x "$raw/llvm/bin/clang" ] && [ -d "$raw/sysroot" ]; then
    echo "$raw"
    return 0
  fi
  if [ -x "$raw/native/llvm/bin/clang" ] && [ -d "$raw/native/sysroot" ]; then
    echo "$raw/native"
    return 0
  fi
  fail "在 '$raw' 下未找到有效的 llvm/bin/clang 与 sysroot 目录"
}

NATIVE_ROOT="$(resolve_native_root)"
LLVM_BIN="$NATIVE_ROOT/llvm/bin"
SYSROOT="$NATIVE_ROOT/sysroot"

for tool in clang clang++ llvm-ar llvm-ranlib; do
  if [ ! -x "$LLVM_BIN/$tool" ]; then
    fail "缺少 OpenHarmony LLVM 工具: $LLVM_BIN/$tool"
  fi
done

WRAPPER_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$WRAPPER_DIR"
}
trap cleanup EXIT

# 为 Cargo linker 与 cc-rs（ring / libsqlite3-sys）生成固定传递 target 与 sysroot 的包装器
cat > "$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang" <<EOF
#!/usr/bin/env bash
exec "$LLVM_BIN/clang" --target=aarch64-linux-ohos --sysroot="$SYSROOT" "\$@"
EOF

cat > "$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang++" <<EOF
#!/usr/bin/env bash
exec "$LLVM_BIN/clang++" --target=aarch64-linux-ohos --sysroot="$SYSROOT" "\$@"
EOF

cat > "$WRAPPER_DIR/aarch64-unknown-linux-ohos-ar" <<EOF
#!/usr/bin/env bash
exec "$LLVM_BIN/llvm-ar" "\$@"
EOF

cat > "$WRAPPER_DIR/aarch64-unknown-linux-ohos-ranlib" <<EOF
#!/usr/bin/env bash
exec "$LLVM_BIN/llvm-ranlib" "\$@"
EOF

chmod +x \
  "$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang" \
  "$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang++" \
  "$WRAPPER_DIR/aarch64-unknown-linux-ohos-ar" \
  "$WRAPPER_DIR/aarch64-unknown-linux-ohos-ranlib"

export PATH="$LLVM_BIN:$WRAPPER_DIR:$PATH"
export CC_aarch64_unknown_linux_ohos="$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang"
export CXX_aarch64_unknown_linux_ohos="$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang++"
export AR_aarch64_unknown_linux_ohos="$WRAPPER_DIR/aarch64-unknown-linux-ohos-ar"
export RANLIB_aarch64_unknown_linux_ohos="$WRAPPER_DIR/aarch64-unknown-linux-ohos-ranlib"
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER="$WRAPPER_DIR/aarch64-unknown-linux-ohos-clang"
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_AR="$WRAPPER_DIR/aarch64-unknown-linux-ohos-ar"
export CFLAGS_aarch64_unknown_linux_ohos="--target=aarch64-linux-ohos --sysroot=$SYSROOT"
export CXXFLAGS_aarch64_unknown_linux_ohos="--target=aarch64-linux-ohos --sysroot=$SYSROOT"

log "Native root : $NATIVE_ROOT"
log "Clang       : $("$LLVM_BIN/clang" --version | head -n 1)"
log "Rustc       : $(rustc --version)"
log "Target      : $TARGET_TRIPLE (profile=$BUILD_PROFILE)"

# 1. 依赖树纯净化断言：零 Tauri 与零桌面 Linux 专属依赖
# 使用 -f "{p} [{f}]" 输出纯 crate 名称与 features，避免路径中的 src-tauri 目录名误触发匹配
for pkg in mini-hbut-core mini-hbut-ohos; do
  log "Checking OHOS dependency tree for $pkg..."
  TREE_OUTPUT="$(cargo tree $CARGO_LOCKED_FLAG --manifest-path "$MANIFEST_PATH" -p "$pkg" --target "$TARGET_TRIPLE" -e normal --prefix none -f "{p} [{f}]")"
  if echo "$TREE_OUTPUT" | grep -E '(^|[[:space:]])(tauri[^[:space:]]*|xcap|notify-rust|rfd)[[:space:]]|sync-secret-service'; then
    fail "$pkg 的 OHOS 依赖树存在禁止依赖（tauri / 桌面 Linux 专属 crate）"
  fi
done
log "Dependency tree checks passed (zero tauri / desktop-linux crates)."

# 2. 验证 mini-hbut-core（含 ring + libsqlite3-sys）完整交叉编译检查
log "Running cargo check for mini-hbut-core ($TARGET_TRIPLE)..."
cargo check $CARGO_LOCKED_FLAG \
  --manifest-path "$MANIFEST_PATH" \
  -p mini-hbut-core \
  --target "$TARGET_TRIPLE"

# 3. 编译链接 mini-hbut-ohos cdylib 产物
log "Building mini-hbut-ohos ($TARGET_TRIPLE, profile=$BUILD_PROFILE)..."
if [ "$BUILD_PROFILE" = "release" ]; then
  cargo build $CARGO_LOCKED_FLAG --release \
    --manifest-path "$MANIFEST_PATH" \
    -p mini-hbut-ohos \
    --target "$TARGET_TRIPLE"
  SO_PATH="$REPO_ROOT/apps/client/src-tauri/target/$TARGET_TRIPLE/release/libmini_hbut_ohos.so"
else
  cargo build $CARGO_LOCKED_FLAG --profile "$BUILD_PROFILE" \
    --manifest-path "$MANIFEST_PATH" \
    -p mini-hbut-ohos \
    --target "$TARGET_TRIPLE"
  SO_PATH="$REPO_ROOT/apps/client/src-tauri/target/$TARGET_TRIPLE/$BUILD_PROFILE/libmini_hbut_ohos.so"
fi

if [ ! -f "$SO_PATH" ] || [ ! -s "$SO_PATH" ]; then
  fail "未生成有效的共享库产物: $SO_PATH"
fi

# 4. 机械验真 ELF 架构、动态导出符号与 NEEDED 依赖表
READELF_BIN="$LLVM_BIN/llvm-readelf"
if [ ! -x "$READELF_BIN" ]; then
  READELF_BIN="$(command -v readelf || true)"
fi
if [ -z "$READELF_BIN" ]; then
  fail "缺少 llvm-readelf 或 readelf，无法验真 ELF 动态符号表"
fi

FILE_INFO="$(file "$SO_PATH")"
SO_BYTES="$(wc -c < "$SO_PATH" | tr -d ' ')"
SO_SHA256="$(sha256sum "$SO_PATH" | awk '{print $1}')"
DYN_SYMS="$("$READELF_BIN" --dyn-syms --wide "$SO_PATH")"
DYNAMIC_INFO="$("$READELF_BIN" -d "$SO_PATH")"
NEEDED_LIBS="$(echo "$DYNAMIC_INFO" | grep -E '\(NEEDED\)' || true)"

log "Artifact    : $SO_PATH"
log "Size        : $SO_BYTES bytes"
log "SHA256      : $SO_SHA256"
log "file(1)     : $FILE_INFO"

if ! echo "$FILE_INFO" | grep -q "ELF 64-bit LSB shared object"; then
  fail "产物不是 ELF 64-bit LSB shared object: $FILE_INFO"
fi
if ! echo "$FILE_INFO" | grep -q "ARM aarch64"; then
  fail "产物架构不是 ARM aarch64: $FILE_INFO"
fi

for sym in $REQUIRED_SYMBOLS_RAW; do
  if ! echo "$DYN_SYMS" | grep -E "[[:space:]]${sym}([[:space:]]|$)" | grep -qv "UND"; then
    fail "动态导出符号表 (.dynsym) 缺少已定义导出符号: $sym"
  fi
  log "Exported symbol verified: $sym"
done

FORBIDDEN_NEEDED_REGEX='libX11|libxcb|libdbus|libpipewire|libwebkit2gtk|libgtk-3|libgdk-3|libayatana|libsecret'
if echo "$NEEDED_LIBS" | grep -Ei "$FORBIDDEN_NEEDED_REGEX"; then
  fail "产物动态依赖 (NEEDED) 包含禁止的桌面 Linux 共享库"
fi

MATCHED_EXPORT_LINES="$(echo "$DYN_SYMS" | grep -E 'mini_hbut_ohos_|napi_register_module' || true)"

REPORT_CONTENT="$(cat <<EOF
=== Mini-HBUT OHOS Native Artifact Inspection ===
Target      : $TARGET_TRIPLE
Profile     : $BUILD_PROFILE
Artifact    : $SO_PATH
Size (bytes): $SO_BYTES
SHA256      : $SO_SHA256
file(1)     : $FILE_INFO

--- NEEDED Shared Libraries ---
${NEEDED_LIBS:-<none>}

--- Verified Exported Symbols ---
${MATCHED_EXPORT_LINES:-<none>}
EOF
)"

echo "$REPORT_CONTENT"

if [ -n "$INSPECT_OUT" ]; then
  mkdir -p "$(dirname "$INSPECT_OUT")"
  printf '%s\n' "$REPORT_CONTENT" > "$INSPECT_OUT"
  log "Inspection report written to $INSPECT_OUT"
fi

log "ALL OHOS NDK CROSS-COMPILE AND ELF CHECKS PASSED."
