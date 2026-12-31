# Pinned third-party dependencies of the Soundor native runtime.
#
# Every dependency is fetched by CMake at configure time from an exact upstream
# revision, verified by SHA-256, and built privately. Developers never install
# these by hand, and nothing here floats on a branch.
#
# To build offline, point FetchContent at a local checkout of the same revision:
#   -DFETCHCONTENT_SOURCE_DIR_SOUNDOR_YOGA=/path/to/yoga
#
# | Dependency | Version | License | Used for                    |
# | ---------- | ------- | ------- | --------------------------- |
# | Hermes     | main@602befe | MIT | JavaScript engine (shipped: the interpreter; hermesc is a build tool; built from source, see SoundorHermes.cmake) |
# | QuickJS-NG | v0.17.0 | MIT     | Unicode tables for Hermes on Linux (shipped: libunicode only) |
# | ada        | v3.4.4  | MIT/Apache-2.0 | WHATWG URL parser (shipped) |
# | Yoga       | v3.2.1  | MIT     | flexbox layout (shipped)    |
# | Skia       | m160    | BSD-3-Clause | 2D rendering (shipped; built from source, see SoundorSkia.cmake) |
# | ANGLE      | chromium/8195 (M160) | BSD-3-Clause | OpenGL ES 3 / WebGL 2 over Metal, D3D11, Vulkan (shipped; built from source, see SoundorAngle.cmake) |
# | doctest    | v2.5.3  | MIT     | native unit tests (tests)   |

include_guard(GLOBAL)

include(FetchContent)

# Hermes's main branch (it publishes no tags of the engine alone): the
# revision the JavaScript-engine comparison measured. GitHub's archive of it.
set(SOUNDOR_HERMES_VERSION "main@602befe")
set(SOUNDOR_HERMES_REVISION "602befee340da188ea1560cde7a9cc33e6b180dc")
set(SOUNDOR_HERMES_SHA256 "6c615757374850ccb99991c4536aaf86ac0973661b1ae18aac45d2ca85143153")

# Only its Unicode tables (libunicode.c): Hermes's case mapping and
# normalization on Linux, where Hermes would otherwise need the system's ICU.
set(SOUNDOR_QUICKJS_VERSION "0.17.0")
set(SOUNDOR_QUICKJS_REVISION "6d46d07d04041b40f4f49eaa7fdebe44c314c699")
set(SOUNDOR_QUICKJS_SHA256 "a62cf1ff7d6d2f82b90a2d247a57e9eb56b81c03feb1f372a53923426e358cb0")

# Release asset of tag v3.4.4 (commit 8d50724a7dea209a05234a445e28f97994b0a5f6).
set(SOUNDOR_ADA_VERSION "3.4.4")
set(SOUNDOR_ADA_SHA256 "cb0dc03516129e3bfc2c23b24bff039a01fc7ccec1a7585458c425cb57bf9fcb")

set(SOUNDOR_YOGA_VERSION "3.2.1")
set(SOUNDOR_YOGA_REVISION "042f5013152eb81c1552dec945b88f7b95ca350f")
set(SOUNDOR_YOGA_SHA256 "4742f41722a16f181e3da37abf943390db1e928f00f26402cb154662ae7f110f")

# Skia's chrome/m160 branch; its third-party code at the commits Skia's DEPS pins.
set(SOUNDOR_SKIA_VERSION "m160")
set(SOUNDOR_SKIA_REVISION "6a0ecb79bd4a09d2c4e115e50e3bcd182fd06d0b")
set(SOUNDOR_SKIA_REPOSITORY "https://skia.googlesource.com/skia")
set(SOUNDOR_SKIA_DEPENDENCIES "libjpeg-turbo;libpng;libwebp;zlib;expat")

# ANGLE's chromium/8195 branch (Chrome 160); its third-party code at the
# commits ANGLE's DEPS pins. Only what the static libraries need is fetched;
# `path=dirs` fetches just those directories of a repository.
set(SOUNDOR_ANGLE_VERSION "chromium/8195")
set(SOUNDOR_ANGLE_REVISION "2172a759c1f3d803f85c7cf0c1425a13e14541fa")
set(SOUNDOR_ANGLE_REPOSITORY "https://chromium.googlesource.com/angle/angle")
set(SOUNDOR_ANGLE_DEPENDENCIES
  build
  buildtools
  testing
  third_party/abseil-cpp
  third_party/zlib
  third_party/jsoncpp
  third_party/rapidjson/src
  third_party/astc-encoder/src
  third_party/vulkan-deps
  third_party/vulkan-headers/src
  third_party/vulkan-loader/src
  third_party/vulkan-utility-libraries/src
  third_party/vulkan_memory_allocator
  third_party/spirv-headers/src
  third_party/spirv-tools/src
  "third_party/rust=cxx/chromium_integration")
set(SOUNDOR_ANGLE_LINUX_DEPENDENCIES third_party/libdrm/src)
# gn, as ANGLE's DEPS pins it (CIPD package gn/gn/<platform>).
set(SOUNDOR_ANGLE_GN_VERSION "git_revision:0e41dcd9b564dc1b48a4bc10e4a88eeb8724eea7")
set(SOUNDOR_ANGLE_GN_SHA256_linux_amd64 "2140d39767e8d925f371b0d8005898350cb920b5a259922172a262e573ed0ee3")
set(SOUNDOR_ANGLE_GN_SHA256_linux_arm64 "70d377d9ff67856b5c65c2523f632bd652595779736db1aead1e59efe0859c7f")
set(SOUNDOR_ANGLE_GN_SHA256_mac_amd64 "76134f1410d1cb2121d7299d7e09b0a6200847c34c335b0bc9dfd6a0a833b25d")
set(SOUNDOR_ANGLE_GN_SHA256_mac_arm64 "ef19488b7350a8d0dbe3ac44e70731c1d7dd88f9611f0ded759a64d597bd50cb")
set(SOUNDOR_ANGLE_GN_SHA256_windows_amd64 "4cdd4236a0388c7f259f9966306edcece5bed21b5b33e2e13929a20eeaea978d")

set(SOUNDOR_DOCTEST_VERSION "2.5.3")
set(SOUNDOR_DOCTEST_REVISION "2d0a9359a60c51affe2a9bebb1be1dca47868151")
set(SOUNDOR_DOCTEST_SHA256 "e64542c4ea68e9f381ccf6eae924cfdd652567c87c142d76fe92644fb4608149")

# Where Soundor keeps what it builds or downloads once per machine: the
# SOUNDOR_CACHE environment variable, or the user cache directory
# (~/.cache/soundor, ~/Library/Caches/Soundor, %LOCALAPPDATA%\Soundor\cache).
function(soundor_cache_root out)
  if(DEFINED ENV{SOUNDOR_CACHE} AND NOT "$ENV{SOUNDOR_CACHE}" STREQUAL "")
    set(root "$ENV{SOUNDOR_CACHE}")
  elseif(WIN32)
    set(root "$ENV{LOCALAPPDATA}/Soundor/cache")
  elseif(APPLE)
    set(root "$ENV{HOME}/Library/Caches/Soundor")
  elseif(DEFINED ENV{XDG_CACHE_HOME} AND NOT "$ENV{XDG_CACHE_HOME}" STREQUAL "")
    set(root "$ENV{XDG_CACHE_HOME}/soundor")
  else()
    set(root "$ENV{HOME}/.cache/soundor")
  endif()
  file(TO_CMAKE_PATH "${root}" root)
  set(${out} "${root}" PARENT_SCOPE)
endfunction()

# Before building an install into the cache (skia-<...>, angle-<...>,
# hermes-<...>/<flavor>), the program SOUNDOR_DEPENDENCY_FETCH names, if any,
# may provide it: it is run with the cache root and the install's path in it,
# and either leaves the complete install there or nothing. It failing stops
# the configure; it never makes a build. Soundor's CI fetches what its main
# branch built (.github/scripts/native-deps-release.mjs).
# How each install is built: from its pinned sources alone, never through a
# compiler cache the environment names (CMAKE_<LANG>_COMPILER_LAUNCHER, which
# CMake reads from it). An install is kept and shared: Soundor's CI publishes
# what its main branch built, and its release builds link them.
set(SOUNDOR_DEPENDENCY_BUILD
  "${CMAKE_COMMAND}" -E env --unset=CMAKE_C_COMPILER_LAUNCHER --unset=CMAKE_CXX_COMPILER_LAUNCHER
  --unset=CMAKE_OBJC_COMPILER_LAUNCHER --unset=CMAKE_OBJCXX_COMPILER_LAUNCHER)

function(soundor_fetch_dependency cache_root install)
  if(NOT DEFINED ENV{SOUNDOR_DEPENDENCY_FETCH} OR "$ENV{SOUNDOR_DEPENDENCY_FETCH}" STREQUAL "")
    return()
  endif()
  separate_arguments(command NATIVE_COMMAND "$ENV{SOUNDOR_DEPENDENCY_FETCH}")
  execute_process(COMMAND ${command} "${cache_root}" "${install}" RESULT_VARIABLE status)
  if(NOT status EQUAL 0)
    message(FATAL_ERROR "SOUNDOR_DEPENDENCY_FETCH failed for ${install} (see above)")
  endif()
endfunction()

# Populates a pinned GitHub archive without running its own CMakeLists.txt:
# Soundor defines the targets it needs itself, so upstream build options,
# executables and install rules never leak into the consuming project.
function(soundor_fetch_source name repository revision sha256)
  FetchContent_Declare(
    ${name}
    URL "https://github.com/${repository}/archive/${revision}.tar.gz"
    URL_HASH "SHA256=${sha256}"
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    # A directory without a CMakeLists.txt: populate only, never add_subdirectory().
    SOURCE_SUBDIR "soundor-populate-only")
  FetchContent_MakeAvailable(${name})
  string(TOLOWER "${name}" lower)
  set(${name}_SOURCE_DIR "${${lower}_SOURCE_DIR}" PARENT_SCOPE)
endfunction()
