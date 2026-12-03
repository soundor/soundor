import type { EnvironmentValues, ResolvedLicenses } from '@soundor/core';
/**
 * Soundor configuration model.
 *
 * Config is declarative: it describes *what* a project exposes — parameters,
 * runtimes, native methods. A runtime entry additionally carries its live
 * {@link RuntimeDescriptor} implementation (the object returned by a runtime
 * factory), which the CLI dispatches; core itself stays declarative.
 */
import type { StateDeclarations } from '@soundor/core';
import type {
  NativeApiDeclaration,
  NativeTypeDeclaration,
} from '@soundor/core';

import type { AudioConfig } from './audio';
import type { EditorConfig, ResolvedEditorConfig } from './editor';
import type { LicensesConfig } from './licenses';
import type {
  CheckedParameters,
  ParameterDeclarations,
  ResolvedParameter,
} from './parameters';
import type {
  FactoryPresetDeclaration,
  ResolvedFactoryPreset,
} from './presets';
import type { RuntimeDescriptor } from './runtime';

/**
 * The declarative `{ id, options }` view of a runtime target. `options` is an
 * opaque, runtime-owned surface: core never interprets it, it only carries the
 * values through to the runtime identified by `id`.
 *
 * A config's `runtimes[]` holds the richer {@link RuntimeDescriptor}, which
 * extends this with the live {@link Runtime} implementation.
 */
export interface RuntimeConfig {
  /** Identifier of the runtime that owns `options` (e.g. `'vst3'`). */
  id: string;
  /** Runtime-specific options. Core treats this as an opaque bag. */
  options?: object;
}

/**
 * Who the plugin is, independent of any runtime or plugin format.
 *
 * `id` is the stable, globally unique identifier (reverse-DNS, e.g.
 * `com.acme.reverb`). Runtimes derive format identities from it, and Soundor
 * derives the namespace that keeps this plugin's native symbols apart from every
 * other Soundor plugin in the same host process — so never change it after
 * release.
 */
export type PluginKind = 'effect' | 'instrument' | 'midiEffect';
export type PluginCategory =
  | 'eq'
  | 'dynamics'
  | 'delay'
  | 'reverb'
  | 'modulation'
  | 'distortion'
  | 'filter'
  | 'utility'
  | 'analyzer'
  | 'synth'
  | 'sampler'
  | 'generator';

/** Display metadata shared by the runtimes. */
export interface PluginVendor {
  /** Manufacturer display name. */
  name: string;
  /** Public website URL. */
  website?: string;
  /** Public support email address. */
  supportEmail?: string;
}

/** A host-visible group of parameters. */
export interface ParameterGroup {
  /** Display name. The key is the stable group identity. */
  label: string;
}

export interface PluginIdentity {
  /** Host classification; capabilities are declared separately. Default effect. */
  kind?: PluginKind;
  /** Host browser categories; each runtime maps these to its format. */
  categories?: readonly PluginCategory[];
  /** Shared manufacturer metadata. */
  vendor?: PluginVendor;
  /** Copyright notice embedded in native builds. */
  copyright?: string;
  /** Release version, shared by all formats. Defaults to 0.1.0. */
  version?: string;
  id: string;
  /** Display name hosts show. */
  name: string;
}

export type {
  EditorConfig,
  EditorFit,
  EditorResize,
  FixedEditorConfig,
  LayoutEditorConfig,
  ScaleEditorConfig,
  ResolvedEditorConfig,
} from './editor';

export type {
  NativeApiDeclaration,
  NativeResourceDeclaration,
  NativeStreamDeclaration,
  NativeEventDeclaration,
  NativeMethodDeclaration,
  NativeTypeDeclaration,
  NativeTypeRef,
} from '@soundor/core';

/** macOS code signing. */
export interface MacosSigningConfig {
  /**
   * The identity runtimes sign macOS binaries with: the name of a certificate
   * in the keychain (e.g. `Developer ID Application: Acme (ABCDE12345)`) or
   * its SHA-1 hash. Not a secret. `SOUNDOR_MACOS_SIGNING_IDENTITY` overrides
   * it; without either, binaries are signed ad-hoc.
   */
  identity?: string;
}

/**
 * Code signing, shared by every runtime that produces signed binaries.
 * Key material never goes here: `codesign` finds the key in the keychain.
 */
export interface SigningConfig {
  macos?: MacosSigningConfig;
}

/** Host MIDI capabilities; internal MIDI communication is always available. */
export interface MidiConfig {
  /** Accept host MIDI input. Defaults to false. */
  input?: boolean;
  /** Send processor output to the host. Defaults to false. */
  output?: boolean;
}

/**
 * What a saved document depends on: the parameters, the persistent state
 * and the types the state uses, with the version of their shape. Changing
 * anything here is the signal to think about the projects and presets
 * earlier releases saved.
 */
export interface SchemaConfig<
  P extends ParameterDeclarations = ParameterDeclarations,
> {
  /**
   * The schema's version, an integer from 1 (the default). Every saved
   * document carries the version it was written with. Bump it when a change
   * needs the Rust `migrate` function to keep older documents meaning the
   * same.
   */
  version?: number;
  /**
   * The types the state uses, by name: structs and enums, as in
   * `native.types`. One namespace with `native.types`: native methods,
   * events and streams may use these, but the state may not use a type
   * declared in `native.types`.
   */
  types?: Record<string, NativeTypeDeclaration>;
  /** Host-visible parameter groups, referenced by parameter.group. */
  parameterGroups?: Record<string, ParameterGroup>;
  /**
   * The parameters hosts automate and store, by key. A key is the
   * parameter's identity in saved sessions: never rename one after release.
   * Their order is the order hosts list them in.
   */
  parameters?: CheckedParameters<P>;
  /** Application data persisted with the plugin; never host parameters. */
  state?: StateDeclarations;
}

/**
 * A project's configuration, as `soundor.config.ts` declares it.
 *
 * `P` is the parameters' declarations, which {@link defineSoundorConfig}
 * infers so that each is checked against its own type: a choice's default
 * against its options, a parser's result against the parameter's type.
 */
export interface SoundorConfig<
  P extends ParameterDeclarations = ParameterDeclarations,
> {
  plugin: PluginIdentity;
  /** Factory presets, in the order the plugin lists them. */
  presets?: readonly FactoryPresetDeclaration[];
  /** The user's preset files. */
  userPresets?: UserPresetsConfig;
  /** Audio buses, supported combinations and host processing metadata. */
  audio?: AudioConfig;
  /** Independent host MIDI input and output capabilities. */
  midi?: MidiConfig;
  /** Public build-time values for soundor:env. Never include secrets; omitted values are not inherited from process.env. */
  env?: EnvironmentValues;
  /**
   * The plugin editor's size, and whether it can be resized; the same in
   * every runtime. Omitted, the editor is a fixed 800×600 view.
   */
  editor?: EditorConfig;
  runtimes: RuntimeDescriptor[];
  /** What saved documents depend on: parameters, state and their types, versioned. */
  schema?: SchemaConfig<P>;
  /**
   * The plugin's typed native API, exposed to JavaScript as `soundor:native`.
   * Its `types` are those only methods, events and streams use; the types
   * the state uses are `schema.types`.
   */
  native?: NativeApiDeclaration;
  /** Code signing; runtimes read the resolved settings from `ctx.signing`. */
  signing?: SigningConfig;
  /**
   * Third-party notices the build cannot find on its own. Every build ships
   * those of what it contains, in `licenses/`; this adds to them and
   * overrides them.
   */
  licenses?: LicensesConfig;
}

/** The user's preset files, the same in every runtime. */
export interface UserPresetsConfig {
  /**
   * Their file extension: `.preset.json` by default. A plugin's own, such as
   * `.prism`, makes its files recognizable; they are JSON whatever it is.
   */
  extension?: string;
}

/**
 * A validated config, every field decided: what `parseConfig` returns and
 * what runtimes receive. The schema's parameters, groups and state are at
 * the top level, and `native.types` holds every declared type, the
 * schema's included.
 */
export interface ResolvedSoundorConfig {
  /** `schema.version`: 1 unless the config says otherwise. */
  schemaVersion: number;
  plugin: PluginIdentity;
  /** Factory presets, complete over what presets carry, in order. */
  presets?: readonly ResolvedFactoryPreset[];
  /** The user's preset files, when the config declares them; runtimes take `.preset.json` without. */
  userPresets?: { readonly extension: string };
  /** Audio buses, supported combinations and host processing metadata. */
  audio?: AudioConfig;
  /** Independent host MIDI input and output capabilities. */
  midi?: MidiConfig;
  /** Host-visible parameter groups, referenced by parameter.group. */
  parameterGroups?: Record<string, ParameterGroup>;
  /** Public build-time values for soundor:env. Never include secrets; omitted values are not inherited from process.env. */
  env?: EnvironmentValues;
  /**
   * Resolved by validation; runtimes resolve it with `resolveEditor` either
   * way, so a config built by hand may give any editor config.
   */
  editor?: EditorConfig | ResolvedEditorConfig;
  runtimes: RuntimeDescriptor[];
  /** In declaration order, which is the order hosts list them in. */
  parameters: readonly ResolvedParameter[];
  /** The native API, its `types` those of `schema.types` and `native.types` together. */
  native?: NativeApiDeclaration;
  /** Application data persisted with the plugin; never host parameters. */
  state?: StateDeclarations;
  signing?: SigningConfig;
  /** Resolved `licenses`, its files absolute; none by default. */
  licenses?: ResolvedLicenses;
}
