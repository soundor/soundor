# The project SoundorHermesBuild.cmake builds Hermes with: Hermes's own
# CMake, configured the way Soundor embeds it, plus a list of the static
# libraries each VM consists of, in link order.
#
#   -DHERMES_SOURCE=<patched Hermes source>
#   -DSOUNDOR_UNICODE_SOURCE=<QuickJS-NG source> (Linux: Unicode tables)
#
# Writes soundor-full.txt and soundor-lean.txt (one library per line, each
# before the ones it needs) and soundor-system.txt (what they need from the
# system) into the build directory.

cmake_minimum_required(VERSION 3.22)
project(SoundorHermes LANGUAGES C CXX)

if(NOT HERMES_SOURCE)
  message(FATAL_ERROR "HERMES_SOURCE is required")
endif()

set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_C_VISIBILITY_PRESET hidden)
set(CMAKE_CXX_VISIBILITY_PRESET hidden)
set(CMAKE_VISIBILITY_INLINES_HIDDEN ON)
# Hermes's API marks itself default-visible (or dllexport) for a shared
# libhermes. Linked statically into a plugin, nothing of it may be exported:
# Soundor's headers see the same empty definitions (SoundorHermes.cmake).
# SHERMES_EXPORT marks the C API that natively compiled units would call.
add_compile_definitions(JSI_EXPORT= HERMES_EXPORT= SHERMES_EXPORT=)
# A section per function and object, so that a plugin's link drops what it
# never calls (the generated setup.cmake links Release plugins with
# --gc-sections / -dead_strip). clang-cl's Release builds do this already (/O2).
if(NOT MSVC)
  add_compile_options(-ffunction-sections -fdata-sections)
else()
  # Hermes adds Clang's GCC-style options for clang-cl too, which warns of each
  # it does not know, in every file (-fvisibility=hidden, -frtti: both what it
  # does anyway).
  add_compile_options(-w)
  # And it takes CMake's /EHsc away for its own -fexceptions, which clang-cl
  # ignores.
  add_compile_options("$<$<COMPILE_LANGUAGE:CXX>:/EHsc>")
endif()

# Only the VM, its JSI API and hermesc: no inspector/debugger, tests or other
# tools.
set(HERMES_ENABLE_DEBUGGER OFF CACHE BOOL "" FORCE)
set(HERMES_MEMORY_INSTRUMENTATION OFF CACHE BOOL "" FORCE)
set(HERMES_ENABLE_TEST_SUITE OFF CACHE BOOL "" FORCE)
set(HERMES_ENABLE_INTL OFF CACHE BOOL "" FORCE)
set(HERMES_BUILD_APPLE_FRAMEWORK OFF CACHE BOOL "" FORCE)
set(HERMES_BUILD_SHARED_JSI OFF CACHE BOOL "" FORCE)
set(HERMES_ENABLE_WERROR OFF CACHE BOOL "" FORCE)
set(HERMES_THREAD_SAFETY_ANALYSIS OFF CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
# Running out of JavaScript heap throws (JSOutOfMemoryError) instead of
# aborting: a plugin must not take its host down. Hermes then compiles the VM
# with exceptions, but not with RTTI: its copies of the standard library's
# typeinfo and vtables would differ from the engine's they are linked with, and
# on macOS, which compares typeinfo by address, catch (const std::exception&)
# would miss.
set(HERMESVM_EXCEPTION_ON_OOM ON CACHE BOOL "" FORCE)
set(HERMES_ENABLE_RTTI ON)
# The interpreter only.
set(HERMESVM_ALLOW_JIT 0 CACHE STRING "" FORCE)
# No host additions to the global object (TextEncoder, TextDecoder): the Web
# layer brings its own.
set(HERMES_ENABLE_CORE_EXTENSIONS OFF CACHE BOOL "" FORCE)
set(HERMES_ENABLE_CONTRIB_EXTENSIONS OFF CACHE BOOL "" FORCE)
# The compiler's deep recursion runs on a thread with a large stack rather
# than on Boost.Context's fibers, whose assembly a plugin would carry.
set(HERMES_ALLOW_BOOST_CONTEXT 0 CACHE STRING "" FORCE)
if(SOUNDOR_UNICODE_SOURCE)
  # Hermes's "lite" Unicode, which SoundorHermesPatch.cmake replaced with
  # Soundor's; ICU is then neither needed nor linked.
  set(HERMES_UNICODE_LITE ON CACHE BOOL "" FORCE)
  set(ICU_FOUND 1)
endif()

add_subdirectory("${HERMES_SOURCE}" hermes)

if(SOUNDOR_UNICODE_SOURCE)
  # QuickJS-NG's Unicode tables, with QuickJS's own flags (it is developed
  # with unsigned chars), in Hermes's Unicode objects, which the VMs and
  # hermesc are all made of.
  set(unicode_sources
    "${HERMES_SOURCE}/lib/Platform/Unicode/SoundorUnicode.c"
    "${SOUNDOR_UNICODE_SOURCE}/libunicode.c")
  target_sources(hermesPlatformUnicode_obj PRIVATE ${unicode_sources})
  set_source_files_properties(${unicode_sources} TARGET_DIRECTORY hermesPlatformUnicode_obj PROPERTIES
    INCLUDE_DIRECTORIES "${SOUNDOR_UNICODE_SOURCE}"
    COMPILE_DEFINITIONS _GNU_SOURCE
    COMPILE_OPTIONS "-funsigned-char;-w")
endif()

# The VMs as static libraries: Hermes's own hermesvm is a shared one made of
# hermesvm_a, which holds the objects of every component.
#
# The static libraries `target` consists of, depth first: each library is
# recorded after everything it needs, so the reversed list links in one pass.
function(soundor_collect target variant)
  get_property(seen GLOBAL PROPERTY soundor_seen_${variant})
  if(target IN_LIST seen)
    return()
  endif()
  set_property(GLOBAL APPEND PROPERTY soundor_seen_${variant} "${target}")
  get_target_property(type ${target} TYPE)
  set(dependencies "")
  foreach(property LINK_LIBRARIES INTERFACE_LINK_LIBRARIES)
    if(NOT type STREQUAL "INTERFACE_LIBRARY" OR property STREQUAL "INTERFACE_LINK_LIBRARIES")
      get_target_property(items ${target} ${property})
      if(items)
        list(APPEND dependencies ${items})
      endif()
    endif()
  endforeach()
  foreach(item IN LISTS dependencies)
    if(item MATCHES "^\\$<LINK_ONLY:(.+)>$")
      set(item "${CMAKE_MATCH_1}")
    endif()
    if(item MATCHES "^\\$<")
      message(FATAL_ERROR "Hermes target ${target} links '${item}', which SoundorHermes cannot follow")
    endif()
    if(TARGET ${item})
      get_target_property(imported ${item} IMPORTED)
      if(imported)
        set_property(GLOBAL APPEND PROPERTY soundor_system "${item}")
      else()
        soundor_collect(${item} ${variant})
      endif()
    elseif(NOT item STREQUAL "")
      set_property(GLOBAL APPEND PROPERTY soundor_system "${item}")
    endif()
  endforeach()
  if(type STREQUAL "STATIC_LIBRARY")
    set_property(GLOBAL APPEND PROPERTY soundor_order_${variant} "${target}")
  endif()
endfunction()

foreach(variant full lean)
  if(variant STREQUAL "full")
    soundor_collect(hermesvm_a ${variant})
  else()
    soundor_collect(hermesvmlean_a ${variant})
  endif()
  get_property(order GLOBAL PROPERTY soundor_order_${variant})
  list(REVERSE order)
  set(content "")
  foreach(library IN LISTS order)
    string(APPEND content "$<TARGET_FILE:${library}>\n")
  endforeach()
  # Release only: SoundorHermesBuild.cmake builds no other configuration,
  # and a multi-config generator (Visual Studio) would write one per
  # configuration, each with its own paths.
  file(GENERATE OUTPUT "${CMAKE_BINARY_DIR}/soundor-${variant}.txt" CONTENT "${content}"
       CONDITION "$<CONFIG:Release>")
endforeach()

get_property(system GLOBAL PROPERTY soundor_system)
# By name: Hermes finds its frameworks as paths inside this machine's SDK, and
# what this lists is linked on other machines, by a prebuilt engine's plugin.
list(TRANSFORM system REPLACE "^.*/([^/]+)\\.framework$" "-framework \\1")
list(REMOVE_DUPLICATES system)
list(JOIN system "\n" system)
file(GENERATE OUTPUT "${CMAKE_BINARY_DIR}/soundor-system.txt" CONTENT "${system}\n")
file(GENERATE OUTPUT "${CMAKE_BINARY_DIR}/soundor-hermesc.txt" CONTENT "$<TARGET_FILE:hermesc>\n"
     CONDITION "$<CONFIG:Release>")
