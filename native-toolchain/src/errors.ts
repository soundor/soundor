/**
 * What goes wrong finding a toolchain: a missing or broken installation,
 * which the user fixes. Recognized by its name, never by `instanceof`: every
 * package that builds native code inlines its own copy of this module.
 */
export class NativeToolchainError extends Error {
  override readonly name = 'NativeToolchainError';
}

export function isNativeToolchainError(
  error: unknown,
): error is NativeToolchainError {
  return error instanceof Error && error.name === 'NativeToolchainError';
}
