// Third-party notices of a package's own bundle: a published package whose
// dist inlines npm packages (the engine's lowering, with Babel; the DevTools
// dashboard, with React) ships their license texts beside it, in the layout
// plugin builds use (@soundor/core's notices.ts):
//
//   <directory>/THIRD-PARTY-NOTICES.txt     every package, then its texts
//   <directory>/licenses.json               the same, for tools
//   <directory>/javascript/<name>@<ver>/    its license files, as they are
//
// A rolldown plugin, for tsdown and Vite alike. Only what tree shaking kept
// counts, and only packages in node_modules: this repository's own packages
// are under its license, which every published package carries. A bundled
// package without a license file fails the build, unless `licenses` names one.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

interface RenderedChunk {
  readonly type: 'chunk';
  readonly modules: Readonly<
    Record<string, { readonly renderedLength: number }>
  >;
}

interface EmitContext {
  emitFile(file: {
    type: 'asset';
    fileName: string;
    source: string | Uint8Array;
  }): unknown;
  error(message: string): never;
}

/** The plugin {@link thirdPartyNotices} makes (tsdown's and Vite's shape). */
export interface NoticesPlugin {
  readonly name: string;
  generateBundle(
    this: EmitContext,
    options: unknown,
    bundle: Readonly<
      Record<string, RenderedChunk | { readonly type: 'asset' }>
    >,
  ): void;
}

// The names @soundor/core's isLicenseFile() takes.
const LICENSE_FILE =
  /^(?:(?:mit|apache|bsd|un)[-_]?licen[cs]e|licen[cs]es?|copying|copyright(?:[-_ ]?notices?)?|notices?|ofl|third[-_ ]?party[-_ ]?(?:notices?(?:text)?|licen[cs]es?))(?:$|[-_.])/i;
const SOURCE_FILE =
  /\.(?:[cm]?[jt]sx?|json|map|rs|go|py|[ch](?:pp|xx|c|h)?|m|mm|swift|java|sh|cs|rb|php|wasm)$/i;

/** Whether a file name is a license or notice file's. */
export function isLicenseFile(name: string): boolean {
  return LICENSE_FILE.test(name) && !SOURCE_FILE.test(name);
}

interface Bundled {
  readonly name: string;
  readonly version: string;
  readonly license?: string;
  readonly root: string;
  /** Its license files: the name each ships under, and where it is. */
  readonly files: Readonly<Record<string, string>>;
}

/** The package a module in node_modules belongs to: the folder below the last node_modules. */
function packageRoot(id: string): string | undefined {
  const parts = id.split('?')[0]!.split(/[\\/]/);
  const last = parts.lastIndexOf('node_modules');
  if (last === -1 || last + 1 >= parts.length) return undefined;
  return parts
    .slice(0, last + (parts[last + 1]!.startsWith('@') ? 3 : 2))
    .join(sep);
}

function readPackage(
  root: string,
  licenses: Readonly<Record<string, string>>,
): Bundled | undefined {
  let manifest: { name?: unknown; version?: unknown; license?: unknown };
  try {
    manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof manifest.name !== 'string') return undefined;
  const names = readdirSync(root)
    .filter(isLicenseFile)
    .filter((name) => {
      const file = statSync(join(root, name));
      return file.isFile() && file.size > 0;
    })
    .sort();
  const files = Object.fromEntries(
    names.map((name) => [name, join(root, name)]),
  );
  const elsewhere = licenses[manifest.name];
  if (names.length === 0 && elsewhere !== undefined)
    files[basename(elsewhere)] = elsewhere;
  return {
    name: manifest.name,
    version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
    ...(typeof manifest.license === 'string'
      ? { license: manifest.license }
      : {}),
    root,
    files,
  };
}

/**
 * Emits the notices of the npm packages a bundle inlines into `directory`
 * of its output (default `licenses`), named in `title`'s heading. `licenses`
 * has the license file of each package that ships none, by package name;
 * `packages` the folders of packages the output has parts of that are not
 * modules of it (a stylesheet's).
 */
export function thirdPartyNotices(options: {
  readonly directory?: string;
  readonly licenses?: Readonly<Record<string, string>>;
  readonly packages?: readonly string[];
  /** Extra attribution shipped alongside a package's own license files. */
  readonly attributions?: Readonly<Record<string, string>>;
  readonly title: string;
}): NoticesPlugin {
  const directory = options.directory ?? 'licenses';
  return {
    name: 'soundor:third-party-notices',
    generateBundle(_options, bundle) {
      const packages = new Map<string, Bundled>();
      const add = (root: string) => {
        const found = readPackage(root, options.licenses ?? {});
        if (found === undefined) return;
        const extra = options.attributions?.[found.name];
        // An attribution must never stand in for the actual license.
        if (extra && Object.keys(found.files).length > 0) {
          const files = { ...found.files, [basename(extra)]: extra };
          packages.set(`${found.name}@${found.version}`, { ...found, files });
        } else packages.set(`${found.name}@${found.version}`, found);
      };
      for (const root of options.packages ?? []) add(root);
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const [id, module] of Object.entries(output.modules)) {
          if (module.renderedLength === 0 || id.startsWith('\0')) continue;
          const root = packageRoot(id);
          if (root !== undefined) add(root);
        }
      }
      const sorted = [...packages.values()].sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
      );
      const missing = sorted.filter(
        (entry) => Object.keys(entry.files).length === 0,
      );
      if (missing.length > 0)
        this.error(
          `Bundled packages without a license file to ship: ${missing
            .map(
              (entry) =>
                `${entry.name} ${entry.version} (${entry.license ?? 'no license declared'})`,
            )
            .join(', ')}`,
        );

      const folder = (entry: Bundled) =>
        `javascript/${entry.name}@${entry.version}`;
      const describe = (entry: Bundled) =>
        `${entry.name} ${entry.version}${entry.license === undefined ? '' : ` (${entry.license})`}`;
      const lines = [
        `Third-party notices: ${options.title}`,
        '',
        sorted.length === 0
          ? 'It bundles no third-party packages.'
          : 'It bundles the packages listed below. The license texts of each one follow,\nand are also in the folder of licenses/ named after it.',
        '',
        ...sorted.map((entry) => `  ${folder(entry)}  ${describe(entry)}`),
        '',
      ];
      for (const entry of sorted) {
        lines.push(
          '='.repeat(78),
          `${describe(entry)}  [${folder(entry)}]`,
          '='.repeat(78),
          '',
        );
        for (const [file, path] of Object.entries(entry.files)) {
          const text = readFileSync(path, 'utf8');
          this.emitFile({
            type: 'asset',
            fileName: `${directory}/${folder(entry)}/${file}`,
            source: text,
          });
          if (Object.keys(entry.files).length > 1)
            lines.push(`--- ${folder(entry)}/${file}`, '');
          lines.push(text.trimEnd(), '');
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: `${directory}/THIRD-PARTY-NOTICES.txt`,
        source: `${lines.join('\n').trimEnd()}\n`,
      });
      this.emitFile({
        type: 'asset',
        fileName: `${directory}/licenses.json`,
        source: `${JSON.stringify(
          {
            format: 1,
            components: sorted.map((entry) => ({
              section: 'javascript',
              name: entry.name,
              version: entry.version,
              ...(entry.license === undefined
                ? {}
                : { license: entry.license }),
              origin: 'found',
              directory: folder(entry),
              files: Object.keys(entry.files).map(
                (file) => `${folder(entry)}/${file}`,
              ),
            })),
          },
          null,
          2,
        )}\n`,
      });
    },
  };
}
