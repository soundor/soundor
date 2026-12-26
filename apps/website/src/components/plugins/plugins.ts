/** A plugin made and maintained by the Soundor project. */
export interface OfficialPlugin {
  readonly name: string;
  readonly kind: string;
  readonly description: string;
  /** The plugin formats and runtimes it is built for. */
  readonly formats: readonly string[];
  /** Its preview image, as WebP files in `public/plugins/` (two sizes each). */
  readonly image: {
    readonly src: string;
    readonly srcSet: string;
    readonly width: number;
    readonly height: number;
  };
  /** Its own site. */
  readonly url: string;
  /** The license of its code, and where its text is. */
  readonly license: { readonly name: string; readonly url: string };
}

/** The official plugins, in the order the page lists them. */
export const officialPlugins: readonly OfficialPlugin[] = [
  {
    name: 'Prism',
    kind: 'Dynamic equalizer',
    description:
      'Shape your sound with up to 24 bands, directly on the response graph over a live spectrum. Let bands react to the level of the sound, hear only what the EQ changes with delta listening, and start from 25 factory presets or save your own.',
    formats: ['VST3', 'Web'],
    image: {
      // Larger than shown: the editor's text is small, and turns soft in a
      // capture close to the size the page shows it at.
      src: '/plugins/prism-1280.webp',
      srcSet: '/plugins/prism-1280.webp 1x, /plugins/prism-2400.webp 2x',
      width: 2400,
      height: 1440,
    },
    url: 'https://prism.soundor.dev/',
    license: {
      name: 'GNU AGPL v3',
      url: 'https://github.com/soundor/prism/blob/main/LICENSE',
    },
  },
  {
    name: 'Orbit',
    kind: 'Stereo delay',
    description:
      'Play three echoes on a map: drag each one to set its time and level, in sync with your project or free. Shape the repeats with feedback, tone, motion and stereo spread, and hold them in a loop while you play over it. Audition presets before loading one, or save your own.',
    formats: ['VST3', 'Web'],
    image: {
      src: '/plugins/orbit-1600.webp',
      srcSet: '/plugins/orbit-800.webp 800w, /plugins/orbit-1600.webp 1600w',
      width: 1600,
      height: 1200,
    },
    url: 'https://orbit.soundor.dev/',
    license: {
      name: 'GNU AGPL v3',
      url: 'https://github.com/soundor/orbit/blob/main/LICENSE',
    },
  },
];
