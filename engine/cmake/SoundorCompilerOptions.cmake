# Compiler policy for Soundor-owned native code. Third-party targets
# (test frameworks, the dependencies) never receive these options.

include_guard(GLOBAL)

# Soundor's native code builds with Clang (Apple Clang on macOS, clang-cl on
# Windows, Emscripten's for the web core), as Skia, ANGLE and Hermes do: one
# compiler for all of it, its warnings the ones CI checks. MSVC below is
# clang-cl, which takes its options.
if(NOT CMAKE_CXX_COMPILER_ID MATCHES "Clang")
  if(WIN32)
    set(soundor_clang_hint "run CMake with Ninja through @soundor/native-toolchain, which finds clang-cl")
  else()
    set(soundor_clang_hint "set CC=clang and CXX=clang++")
  endif()
  message(FATAL_ERROR "Soundor's native code builds with Clang, not ${CMAKE_CXX_COMPILER_ID}: "
                      "${soundor_clang_hint}, in a new build directory")
endif()
if(WIN32 AND NOT MSVC)
  message(FATAL_ERROR "On Windows, Soundor's native code builds with clang-cl (MSVC's ABI), not ${CMAKE_CXX_COMPILER}")
endif()

option(SOUNDOR_WARNINGS_AS_ERRORS "Treat warnings in Soundor-owned code as errors" OFF)
option(SOUNDOR_ENABLE_SANITIZERS "Build Soundor native code and tests with ASan + UBSan" OFF)
option(SOUNDOR_ENABLE_CLANG_TIDY "Run clang-tidy while compiling Soundor-owned code" OFF)

if(SOUNDOR_ENABLE_CLANG_TIDY)
  find_program(SOUNDOR_CLANG_TIDY_EXE NAMES clang-tidy-18 clang-tidy)
  if(NOT SOUNDOR_CLANG_TIDY_EXE)
    # CI must lint; a developer machine without clang-tidy (e.g. stock Xcode)
    # still builds, with the gap reported.
    if(DEFINED ENV{CI})
      message(FATAL_ERROR "SOUNDOR_ENABLE_CLANG_TIDY is ON but clang-tidy was not found")
    endif()
    message(WARNING "clang-tidy not found; building without static analysis")
    set(SOUNDOR_ENABLE_CLANG_TIDY OFF)
  endif()
  # A directory to remember clang-tidy's passes in (SoundorClangTidyCache.mjs),
  # so a translation unit that passed is not analyzed again; CI keeps it
  # across runs. Empty: clang-tidy runs on every compiled file.
  set(SOUNDOR_CLANG_TIDY_CACHE "$ENV{SOUNDOR_CLANG_TIDY_CACHE}"
      CACHE PATH "Directory remembering clang-tidy passes (empty: none)")
  set(SOUNDOR_CLANG_TIDY_COMMAND "${SOUNDOR_CLANG_TIDY_EXE}")
  if(SOUNDOR_ENABLE_CLANG_TIDY AND SOUNDOR_CLANG_TIDY_CACHE)
    find_program(SOUNDOR_NODE_EXE NAMES node REQUIRED)
    set(SOUNDOR_CLANG_TIDY_COMMAND "${SOUNDOR_NODE_EXE}" "${CMAKE_CURRENT_LIST_DIR}/SoundorClangTidyCache.mjs"
                                   "${SOUNDOR_CLANG_TIDY_CACHE}" "${SOUNDOR_CLANG_TIDY_EXE}")
  endif()
endif()

# Sanitizers instrument every object this build compiles, the dependencies it
# compiles itself included, so they are applied directory-wide rather than per
# target. Skia has a matching ASan cache variant (its headers change layout);
# Hermes and ANGLE come prebuilt from the cache, uninstrumented.
if(SOUNDOR_ENABLE_SANITIZERS)
  if(MSVC)
    add_compile_options(/fsanitize=address)
  else()
    add_compile_options(-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer)
    add_link_options(-fsanitize=address,undefined -fno-sanitize-recover=all)
  endif()
endif()

# Applies the warning set, hidden visibility and optional clang-tidy to a target
# whose sources Soundor owns.
function(soundor_configure_target target)
  set_target_properties(${target} PROPERTIES
    CXX_EXTENSIONS OFF
    CXX_VISIBILITY_PRESET hidden
    VISIBILITY_INLINES_HIDDEN ON
    POSITION_INDEPENDENT_CODE ON)

  if(MSVC)
    # clang-cl: /W4 is -Wall -Wextra (its -Wall is every warning there is).
    target_compile_options(${target} PRIVATE /W4 /permissive- /utf-8)
  else()
    target_compile_options(${target} PRIVATE -Wall -Wextra)
  endif()
  target_compile_options(${target} PRIVATE
    -Wpedantic
    -Wshadow
    -Wconversion
    -Wsign-conversion
    -Wnon-virtual-dtor
    -Wold-style-cast
    -Woverloaded-virtual
    -Wnull-dereference
    -Wimplicit-fallthrough
    # Options structs are filled with designated initializers that rely on
    # default member initializers; Clang < 19 flags every omitted field.
    -Wno-missing-field-initializers)
  if(MSVC)
    # COM's __uuidof, which -Wpedantic reports as an extension.
    target_compile_options(${target} PRIVATE -Wno-language-extension-token)
    # getenv and the like are standard C; Microsoft marks them deprecated.
    target_compile_definitions(${target} PRIVATE _CRT_SECURE_NO_WARNINGS)
  endif()
  if(SOUNDOR_WARNINGS_AS_ERRORS)
    target_compile_options(${target} PRIVATE -Werror)
  endif()

  if(SOUNDOR_ENABLE_CLANG_TIDY)
    set_target_properties(${target} PROPERTIES CXX_CLANG_TIDY "${SOUNDOR_CLANG_TIDY_COMMAND}")
  endif()
endfunction()
