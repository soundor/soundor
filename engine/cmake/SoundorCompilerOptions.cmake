# Compiler policy for Soundor-owned native code. Third-party targets
# (test frameworks, the dependencies) never receive these options.

include_guard(GLOBAL)

# Soundor's native code builds with Clang (Apple Clang on macOS, Emscripten's
# for the web core) or MSVC, as Skia, ANGLE and Hermes do: one compiler for
# all of it, its warnings the ones CI checks.
if(NOT MSVC AND NOT CMAKE_CXX_COMPILER_ID MATCHES "Clang")
  message(FATAL_ERROR "Soundor's native code builds with Clang (MSVC on Windows), not ${CMAKE_CXX_COMPILER_ID}: "
                      "set CC=clang and CXX=clang++, in a new build directory")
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

# Visual Studio builds a project's sources one at a time unless cl.exe is
# given /MP (Ninja and Makefiles run one compiler per source anyway), so every
# target here, the dependencies Soundor compiles included, compiles in
# parallel. It changes nothing in what is compiled.
if(MSVC AND CMAKE_GENERATOR MATCHES "^Visual Studio")
  add_compile_options($<$<COMPILE_LANGUAGE:C,CXX>:/MP>)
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
    target_compile_options(${target} PRIVATE /W4 /permissive- /utf-8)
    if(SOUNDOR_WARNINGS_AS_ERRORS)
      target_compile_options(${target} PRIVATE /WX)
    endif()
  else()
    target_compile_options(${target} PRIVATE
      -Wall
      -Wextra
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
    if(SOUNDOR_WARNINGS_AS_ERRORS)
      target_compile_options(${target} PRIVATE -Werror)
    endif()
  endif()

  if(SOUNDOR_ENABLE_CLANG_TIDY)
    set_target_properties(${target} PROPERTIES CXX_CLANG_TIDY "${SOUNDOR_CLANG_TIDY_COMMAND}")
  endif()
endfunction()
