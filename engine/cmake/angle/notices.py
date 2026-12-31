"""Collects the license notices of what an ANGLE build compiles.

  notices.py <source root> <out> <targets.cmake> <dependency>...

ANGLE's own license, and one directory for each piece of third-party code: the
dependencies fetched beside ANGLE (deps.py) and those in its tree. The build
fails when a compiled source belongs to third-party code without a notice, so
an ANGLE update cannot drop one, or bring in code whose license nobody saw.
"""

import glob
import os
import re
import shutil
import sys
from pathlib import Path

# In ANGLE's tree: compiled, or (the shaders) compiled into the SPIR-V that
# the Vulkan backend embeds, which no source list shows.
VENDORED = ['src/common/third_party/xxhash']
VOLK = 'src/third_party/volk'
VENDORED_VULKAN = [
    'src/libANGLE/renderer/vulkan/shaders/src/third_party/etc_decoder',
    'src/libANGLE/renderer/vulkan/shaders/src/third_party/ffx_spd',
]
# Ships no license file: its notices are the comments heading its sources.
LIBDRM = 'third_party/libdrm/src'
LIBDRM_HEADERS = ['*.h', 'include/drm/drm.h', 'include/drm/drm_mode.h', 'include/drm/drm_fourcc.h']

# Other people's work outside those folders, which only its file says: a
# component, the compiled source that brings it in (None: always, a public
# header), and the file with its license, or whose heading is its notice.
EMBEDDED = [
    ('khronos-headers', None, 'include/KHR/khrplatform.h'),
    ('xxhash-header', None, 'src/common/third_party/xxhash/src/xxhash.h'),
    ('vulkan-loader_cjson', 'third_party/vulkan-loader/src/loader/cJSON.c', 'third_party/vulkan-loader/src/loader/cJSON.c'),
]
# Someone else's, but empty in this build: Perfetto's tracing is off.
EMPTY = ['src/common/base/anglebase/trace_event/trace_categories.cc']
# Whose copyright ANGLE's own sources have: its authors, Chromium's (whose
# license is ANGLE's), and Bison's skeleton (free in a parser it generates).
OWN = re.compile('ANGLE Project|Chromium Authors|Free Software Foundation')


def license_files(directory):
    found = []
    for pattern in ('LICENSE*', 'COPYING*', 'NOTICE*', 'src/LICENSE*', 'src/NOTICE*'):
        found += sorted(glob.glob(os.path.join(directory, pattern)))
    return found


def heading_notices(files):
    notices = []
    for file in files:
        text = Path(file).read_text(encoding='utf-8')
        # A file may name the MIT license, whose text the others have, by its SPDX tag.
        tagged = text.startswith('/* SPDX-License-Identifier: MIT */')
        for comment in re.findall(r'/\*.*?\*/', text, re.S):
            if re.search('copyright', comment, re.I) and (tagged or re.search('permission|redistribution and use', comment, re.I)):
                if comment not in notices:
                    notices.append(comment)
                break
        else:
            sys.exit(f'notices.py: {file} has no license notice in its heading')
    return '\n\n'.join(notices) + '\n'


def header_credits(directory, output):
    # The license text may be shared, but individual headers add copyright
    # holders and years that the directory license doesn't mention.
    credits = set()
    for header in sorted(directory.rglob('*.h')):
        text = header.read_text(encoding='utf-8')[:4096]
        for line in text.splitlines():
            if re.search(r'(?:Copyright(?:Text)?[: ]).*\d{4}', line, re.I) and not OWN.search(line):
                credits.add(line.strip(' /*'))
    if not credits:
        sys.exit(f'notices.py: no header credits found in {directory}')
    output.write_text('\n'.join(sorted(credits)) + '\n', encoding='utf-8')


def shader_notices(directory):
    # FFX's directory LICENSE credits AMD alone. Its individual headers
    # contain complete MIT notices in line comments, including other authors.
    notices = []
    for header in sorted(directory.glob('*.h')):
        text = header.read_text(encoding='utf-8')
        match = re.search(r'^// Copyright .*?^//[^\n]*DEALINGS IN THE SOFTWARE\.', text, re.M | re.S)
        if not match or 'Permission is hereby granted' not in match[0]:
            sys.exit(f'notices.py: check the license heading of {header}')
        notices.append(header.name + '\n' + match[0])
    if not notices:
        sys.exit(f'notices.py: no shader headers in {directory}')
    return '\n\n'.join(notices) + '\n'


def main():
    root, out, targets = (a.replace('\\', '/').rstrip('/') for a in sys.argv[1:4])
    dependencies = [d.split('=')[0] for d in sys.argv[4:]]
    listed = re.findall(r'"([^"]+\.(?:c|cc|cpp|cxx|m|mm))"', Path(targets).read_text(encoding='utf-8'))
    compiled = sorted({s[len(root) + 1:] for s in listed if s.startswith(root + '/')})
    if not compiled:
        sys.exit(f'notices.py: no sources of {root} in {targets}')

    vendored = list(VENDORED)
    # Windows builds Volk for GPU detection even with only the D3D11 renderer.
    if any(s.startswith(VOLK + '/') for s in compiled):
        vendored.append(VOLK)
    vulkan = any(s.startswith('src/libANGLE/renderer/vulkan/') for s in compiled)
    if vulkan:
        vendored += VENDORED_VULKAN
    components = {path: 'angle_' + os.path.basename(path) for path in vendored}
    components.update({path: path.replace('/', '_') for path in dependencies})

    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(os.path.join(out, 'angle'))
    shutil.copy(os.path.join(root, 'LICENSE'), os.path.join(out, 'angle'))
    noticed = []
    for path, name in components.items():
        files = license_files(os.path.join(root, path))
        directory = os.path.join(out, name)
        if files:
            os.makedirs(directory)
            for file in files:
                copy = shutil.copytree if os.path.isdir(file) else shutil.copy
                copy(file, os.path.join(directory, os.path.basename(file)))
        elif path == LIBDRM:
            sources = [os.path.join(root, s) for s in compiled if s.startswith(path + '/')]
            for pattern in LIBDRM_HEADERS:
                sources += sorted(glob.glob(os.path.join(root, path, pattern)))
            os.makedirs(directory)
            with open(os.path.join(directory, 'NOTICE'), 'w', encoding='utf-8') as file:
                file.write(heading_notices(sources))
        elif path in vendored:
            sys.exit(f'notices.py: {path} has no license file')
        else:
            continue
        noticed.append(path + '/')

    for name, source, notice in EMBEDDED:
        if source is not None and source not in compiled:
            continue
        directory = os.path.join(out, name)
        os.makedirs(directory)
        if os.path.basename(notice).startswith('LICENSE'):
            shutil.copy(os.path.join(root, notice), directory)
        else:
            with open(os.path.join(directory, 'NOTICE'), 'w', encoding='utf-8') as file:
                file.write(heading_notices([os.path.join(root, notice)]))
    header_credits(Path(root, 'include'), Path(out, 'khronos-headers', 'COPYRIGHT'))
    spirv = 'third_party/spirv-headers/src'
    if spirv in components:
        header_credits(Path(root, spirv, 'include/spirv/unified1'), Path(out, components[spirv], 'COPYRIGHT'))
    if VOLK in vendored:
        volk = Path(root, VOLK, 'src/volk.h')
        Path(out, 'angle_volk', 'NOTICE').write_text(heading_notices([volk]), encoding='utf-8')
    if vulkan:
        shaders = Path(root, 'src/libANGLE/renderer/vulkan/shaders/src/third_party')
        Path(out, 'angle_ffx_spd', 'NOTICE').write_text(shader_notices(shaders / 'ffx_spd/src'), encoding='utf-8')
        # Newer years than its LICENSE.
        Path(out, 'angle_etc_decoder', 'NOTICE').write_text(heading_notices([shaders / 'etc_decoder/src/etc_decoder.h']), encoding='utf-8')

    known = {source for _, source, _ in EMBEDDED} | set(EMPTY)
    foreign = []
    for source in compiled:
        if 'third_party/' in source or source in known or not os.path.isfile(os.path.join(root, source)):
            continue
        text = open(os.path.join(root, source), encoding='utf-8', errors='replace').read(4000)
        if any(not OWN.search(line) for line in re.findall(r'(?i)^.*copyright (?:\(c\) |©)?\d{4}.*$', text, re.M)):
            foreign.append(source)
    if foreign:
        sys.exit("notices.py: compiled sources with someone else's copyright (EMBEDDED):\n  " + '\n  '.join(foreign))

    missing = [s for s in compiled if 'third_party/' in s and not s.startswith(tuple(noticed))]
    if missing:
        sys.exit('notices.py: compiled third-party code without a license notice:\n  ' + '\n  '.join(missing))


if __name__ == '__main__':
    main()
