/** A plugin made and maintained by the Soundor project. */
export interface OfficialPlugin {
  readonly name: string;
  readonly kind: string;
  readonly description: string;
  /** The plugin formats and runtimes it is built for. */
  readonly formats: readonly string[];
  /** Its preview image, as WebP files in `public/plugins/` (captures at 1× and 2×). */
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
    kind: 'Parametric equalizer',
    description:
      'Shape your sound with up to 24 bands across stereo, left, right, mid or side channels. Edit bands directly on the response graph, compare two settings, and inspect the signal with a spectrum analyzer, spectrogram or phase view.',
    formats: ['VST3', 'Web'],
    image: {
      src: '/plugins/prism-1600.webp',
      srcSet: '/plugins/prism-800.webp 800w, /plugins/prism-1600.webp 1600w',
      width: 1600,
      height: 960,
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
      'A three-voice stereo delay with a WebGL echo map. Drag each echo to set its timing and level, shape feedback, tone, motion and stereo spread, and hold the echoes as repeating loops.',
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
