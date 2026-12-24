import type {
  StateDeclarations,
  NativeApiDeclaration,
  CheckedState,
  StateValue,
} from '@soundor/core';

import type { ParameterDeclarations } from './parameters';
import type { FactoryPresetDeclaration } from './presets';
import type { SchemaConfig, SoundorConfig } from './types';

/**
 * Identity helper for authoring `soundor.config.ts`.
 *
 * Provides editor autocomplete and compile-time validation of the config
 * shape. The state's defaults and the factory presets' values are checked
 * against `schema.types`, never `native.types`. Each parameter is checked
 * against its own declaration: a choice's
 * `default` must be one of its options' values, and a `format` or `parse`
 * expression is typed by the parameter's `type`, without annotations or
 * `as const`. Returns it as a {@link SoundorConfig}, so the type of a
 * project's config names only `@soundor/config`, never the packages of its
 * runtimes (which a project with declarations, such as a `composite` one,
 * could not name). Parameter types for the UI are generated (`soundor gen`).
 *
 * Performs no runtime work beyond returning the object it is given.
 */
export function defineSoundorConfig<
  const P extends ParameterDeclarations = Record<never, never>,
  const S extends StateDeclarations = Record<never, never>,
  const T extends SchemaTypes = Record<never, never>,
  const N extends NativeApiDeclaration = NativeApiDeclaration,
>(
  config: Omit<SoundorConfig<P>, 'schema' | 'native' | 'presets'> & {
    schema?: Omit<SchemaConfig<P>, 'types' | 'state'> & {
      types?: T;
      // The state resolves through the schema's types only.
      state?: S & CheckedState<S, { types: T }>;
    };
    native?: N;
    presets?: readonly (Omit<
      FactoryPresetDeclaration,
      'parameters' | 'state'
    > & {
      parameters?: {
        readonly [K in keyof NoInfer<P>]?: NoInfer<P>[K] extends
          | { access: 'readOnly' }
          | { role: 'bypass' }
          | { preset: false | 'reset' }
          ? never
          : NoInfer<P>[K] extends { type: 'boolean' }
            ? boolean
            : NoInfer<P>[K] extends {
                  type: 'choice';
                  options: readonly { value: infer V }[];
                }
              ? V
              : number;
      };
      state?: {
        readonly [K in keyof NoInfer<S>]?: NoInfer<S>[K] extends {
          preset: true;
        }
          ? StateValue<NoInfer<S>[K]['type'], NoInfer<T>>
          : never;
      };
    })[];
  },
): SoundorConfig {
  return config as unknown as SoundorConfig;
}

type SchemaTypes = NonNullable<NativeApiDeclaration['types']>;
