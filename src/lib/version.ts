declare const __VERSION__: string | undefined;

/**
 * The package version. tsup injects `__VERSION__` at build time; when the source is run
 * directly (`bun run dev`, tests) it is not defined, so fall back to a marker.
 */
export const VERSION: string = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev';
