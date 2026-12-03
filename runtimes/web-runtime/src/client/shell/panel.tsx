import { useEffect, useId, useRef, useState } from 'preact/hooks';

import type { AudioSource, WebAudioHost } from '../audio';
import type { HostSnapshot, WebHost } from '../host';
import type { WebMidiHost } from '../midi';
import type { ParameterStore } from '../parameters';
import { report } from '../report';
import { IconButton, Row, Section } from './controls';
import {
  type PresetCatalog,
  type PresetRef,
  useAudioStatus,
  useHostSnapshot,
  usePresetSelection,
} from './hooks';
import { ParameterControl } from './parameter';

const TIME_SIGNATURES = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'];

export interface PanelProps {
  readonly midi?: WebMidiHost;
  readonly id: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly pluginName: string;
  readonly host: WebHost;
  readonly audio: WebAudioHost;
  readonly parameterGroups?: Readonly<
    Record<string, { readonly label: string }>
  >;
  readonly parameters: ParameterStore;
  /**
   * The presets, which the panel selects as a DAW's program
   * selector does; none shown without any.
   */
  readonly presets?: PresetCatalog;
  /** Shows the host state (the `dev` presentation). */
  readonly inspect: boolean;
  /**
   * Where the build's third-party notices are (`licenses/` of a production
   * build), linked at the end of the panel; none in `dev`.
   */
  readonly notices?: string;
}

/**
 * Host settings beside the plugin: the transport, the audio, the
 * presets, the parameters and, in `dev`, the host state. Hidden rather than unmounted
 * when closed, so it keeps what was open in it.
 */
export function Panel(props: PanelProps) {
  const { id, open, onClose, pluginName, host, audio, parameters } = props;
  const snapshot = useHostSnapshot(host);
  return (
    <aside
      id={id}
      class="soundor-panel"
      hidden={!open}
      aria-label="Host settings"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div class="soundor-panel-header">
        <Logo />
        <div class="soundor-heading">
          <span class="soundor-title">{pluginName}</span>
          <span class="soundor-subtitle">Soundor Web host</span>
        </div>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      <div class="soundor-panel-body">
        <Transport host={host} snapshot={snapshot} />
        <Audio audio={audio} snapshot={snapshot} />
        {props.midi && (props.midi.inputEnabled || props.midi.outputEnabled) ? (
          <MidiDevices host={props.midi} />
        ) : null}
        {props.presets && props.presets.list().length > 0 ? (
          <Presets presets={props.presets} />
        ) : null}
        <Section title="Parameters">
          {parameters.list.length === 0 ? (
            <div class="soundor-empty">None declared</div>
          ) : (
            [
              ...new Set(
                parameters.list.map((parameter) => parameter.info.group ?? ''),
              ),
            ].map((group) => (
              <div
                key={group}
                role={group ? 'group' : undefined}
                aria-label={
                  group
                    ? (props.parameterGroups?.[group]?.label ?? group)
                    : undefined
                }
              >
                {group ? (
                  <h3>{props.parameterGroups?.[group]?.label ?? group}</h3>
                ) : null}
                {parameters.list
                  .filter((parameter) => (parameter.info.group ?? '') === group)
                  .map((parameter) => (
                    <ParameterControl
                      key={parameter.id}
                      parameter={parameter}
                    />
                  ))}
              </div>
            ))
          )}
        </Section>
        {props.inspect ? (
          <details class="soundor-section soundor-inspector">
            <summary>Host state</summary>
            <pre>{JSON.stringify(snapshot, round, 2)}</pre>
          </details>
        ) : null}
        {props.notices === undefined ? null : (
          <a
            class="soundor-notices"
            href={props.notices}
            target="_blank"
            rel="noopener"
          >
            Third-party notices
          </a>
        )}
      </div>
    </aside>
  );
}

function Transport({
  host,
  snapshot,
}: {
  readonly host: WebHost;
  readonly snapshot: HostSnapshot;
}) {
  const ids = { bpm: useId(), signature: useId() };
  // What is typed into the tempo field until it is committed: the
  // transport's own tempo does not overwrite it meanwhile.
  const [draft, setDraft] = useState<string | null>(null);
  const transport = snapshot.transport;
  if (transport === null) return null;
  const { numerator, denominator } = transport.timeSignature;
  return (
    <Section title="Transport">
      <Row label="Tempo (BPM)" id={ids.bpm}>
        <input
          id={ids.bpm}
          class="soundor-field"
          type="number"
          min="20"
          max="999"
          step="1"
          value={draft ?? String(Math.round(transport.bpm))}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onChange={(event) => {
            const value = Number(event.currentTarget.value);
            if (Number.isFinite(value) && event.currentTarget.value !== '')
              host.setBpm(value);
            setDraft(null);
          }}
          onBlur={() => setDraft(null)}
        />
      </Row>
      <Row label="Time signature" id={ids.signature}>
        <select
          id={ids.signature}
          class="soundor-field"
          value={`${numerator}/${denominator}`}
          onChange={(event) => {
            const [top, bottom] = event.currentTarget.value
              .split('/')
              .map(Number);
            host.setTimeSignature(top!, bottom!);
          }}
        >
          {TIME_SIGNATURES.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Loop">
        <IconButton
          icon="loop"
          label="Loop"
          pressed={transport.looping}
          onClick={() => host.setLooping(!transport.looping)}
        />
      </Row>
    </Section>
  );
}

function openFilePicker(input: HTMLInputElement | null): void {
  if (input === null) return;
  // Let choosing the same file fire a change event, e.g. after editing it.
  input.value = '';
  input.click();
}

function Audio({
  audio,
  snapshot,
}: {
  readonly audio: WebAudioHost;
  readonly snapshot: HostSnapshot;
}) {
  const status = useAudioStatus(audio);
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const fail = (error: unknown): void =>
    setFailure(error instanceof Error ? error.message : String(error));
  // Rendering again shows the source in use (a file dialog was cancelled).
  const [, setRenders] = useState(0);
  const revert = (): void => setRenders((count) => count + 1);
  const error = status.inputError ?? status.error ?? failure;
  const isFile = status.source === 'file';
  const inputFailed = status.inputState === 'failed';
  const chooseFile = (): void => openFilePicker(file.current);

  return (
    <Section title="Audio">
      <Row label="Input" id={id}>
        <select
          id={id}
          class="soundor-field"
          value={status.source}
          onChange={(event) => {
            const value = event.currentTarget.value as AudioSource;
            setFailure(null);
            void audio.start();
            if (value === 'file') chooseFile();
            else void audio.setSource(value).catch(fail);
          }}
        >
          {audio.inputs.map((input) => (
            <option key={input.id} value={input.id}>
              {input.label}
            </option>
          ))}
        </select>
      </Row>
      <input
        ref={file}
        type="file"
        accept="audio/*"
        hidden
        onCancel={revert}
        onChange={(event) => {
          const chosen = event.currentTarget.files?.[0];
          if (chosen === undefined) {
            revert();
            return;
          }
          setFailure(null);
          void audio
            .start()
            .then(() => audio.setSource('file', chosen))
            .catch(fail);
        }}
      />
      <div class="soundor-status">
        <span>
          {snapshot.sampleRate / 1000} kHz · {snapshot.blockSize} samples
        </span>
        {status.inputState === 'starting' ? (
          <span role="status">
            {status.source === 'microphone'
              ? 'Waiting for microphone…'
              : 'Loading input…'}
          </span>
        ) : null}
        {status.source === 'microphone' && status.inputState === 'running' ? (
          <span role="status">Microphone active</span>
        ) : null}
        {status.source === 'microphone' && status.inputState === 'idle' ? (
          <span>Press Play to use the microphone</span>
        ) : null}
        <span>
          {status.state === 'running'
            ? `Audio on${status.fileName !== null && isFile ? ` · ${status.fileName}` : ''}`
            : status.state === 'starting'
              ? 'Starting audio…'
              : status.state === 'failed'
                ? 'Audio failed'
                : 'Audio off'}
        </span>
        {isFile || inputFailed ? (
          <button
            type="button"
            class="soundor-field"
            onClick={
              isFile
                ? chooseFile
                : () => void audio.setSource(status.source).catch(fail)
            }
          >
            {inputFailed ? 'Retry input' : 'Change file…'}
          </button>
        ) : null}
        {error === null ? null : (
          <span class="soundor-audio-error" role="alert">
            {error}
          </span>
        )}
      </div>
    </Section>
  );
}

/** What the select shows while no preset is, as it was loaded. */
const CHANGED = '';

/** A preset's option value. */
const key = (ref: PresetRef) => `${ref.source}:${ref.id}`;

/**
 * The presets, as a DAW's program selector shows them: the one selected,
 * marked when its values changed since or it is missing, or Custom. Loading
 * one records no History entry, as a host's program change does not;
 * choosing the selected preset again while it is modified loads it again.
 */
function Presets({ presets }: { readonly presets: PresetCatalog }) {
  const id = useId();
  const selection = usePresetSelection(presets);
  const [failure, setFailure] = useState<string | null>(null);
  const list = presets.list();
  const selected =
    selection.selected === null || selection.missing
      ? undefined
      : list.find((preset) => key(preset.ref) === key(selection.selected!));
  const value =
    selected === undefined || selection.modified ? CHANGED : key(selected.ref);
  return (
    <Section title="Presets">
      <Row label="Preset" id={id}>
        <select
          id={id}
          class="soundor-field"
          value={value}
          onChange={(event) => {
            const chosen = event.currentTarget.value;
            // A failed load leaves the selection as it was.
            event.currentTarget.value = value;
            const preset = list.find((p) => key(p.ref) === chosen);
            if (chosen === CHANGED || preset === undefined) return;
            try {
              presets.load(preset.ref);
              setFailure(null);
            } catch (error) {
              setFailure(
                error instanceof Error ? error.message : String(error),
              );
              report(error);
            }
          }}
        >
          {value === CHANGED ? (
            <option value={CHANGED} disabled>
              {selection.missing
                ? `${selection.name} (missing)`
                : selected === undefined
                  ? 'Custom'
                  : `${selected.name} (modified)`}
            </option>
          ) : null}
          {list.map((preset) => (
            <option key={key(preset.ref)} value={key(preset.ref)}>
              {preset.ref.source === 'user'
                ? `${preset.name} (user)`
                : preset.name}
            </option>
          ))}
        </select>
      </Row>
      {failure === null ? null : (
        <div class="soundor-status">
          <span class="soundor-audio-error" role="alert">
            {failure}
          </span>
        </div>
      )}
    </Section>
  );
}

function round(_key: string, value: unknown): unknown {
  return typeof value === 'number' ? Math.round(value * 1000) / 1000 : value;
}

/** The Soundor icon (light tile: the panel is always dark). */
function Logo() {
  return (
    <svg
      class="soundor-logo"
      viewBox="6 6 108 108"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="6" y="6" width="108" height="108" rx="30" fill="#F2F4F7" />
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <polyline
          points="38,42 24,60 38,78"
          stroke="#0E0F12"
          stroke-width="7"
        />
        <polyline
          points="82,42 96,60 82,78"
          stroke="#0E0F12"
          stroke-width="7"
        />
        <g stroke="#FF5A1F" stroke-width="4.5">
          <line x1="48" y1="64" x2="48" y2="56" />
          <line x1="54" y1="69" x2="54" y2="51" />
          <line x1="60" y1="74" x2="60" y2="46" />
          <line x1="66" y1="68" x2="66" y2="52" />
          <line x1="72" y1="63" x2="72" y2="57" />
        </g>
      </g>
    </svg>
  );
}

function MidiDevices({ host }: { readonly host: WebMidiHost }) {
  const [, refresh] = useState(0);
  useEffect(() => host.subscribe(() => refresh((value) => value + 1)), [host]);
  return (
    <Section title="MIDI">
      <button
        type="button"
        onClick={() => {
          void host.requestAccess();
        }}
      >
        Connect MIDI devices
      </button>
      <div role="status">
        {host.permission === 'unsupported'
          ? 'Web MIDI unavailable; virtual input still works.'
          : host.permission === 'denied'
            ? 'MIDI permission denied; virtual input still works.'
            : host.permission}
      </div>
      {host.permission === 'granted' ? (
        <>
          {host.inputEnabled ? (
            <Row label="MIDI input">
              <select
                aria-label="MIDI input"
                value={host.input ?? ''}
                onChange={(event) =>
                  host.selectInput(event.currentTarget.value || null)
                }
              >
                <option value="">None</option>
                {host.inputs.map((port) => (
                  <option
                    key={port.id}
                    value={port.id}
                    disabled={port.state !== 'connected'}
                  >
                    {port.name}
                  </option>
                ))}
              </select>
            </Row>
          ) : null}
          {host.outputEnabled ? (
            <Row label="MIDI output">
              <select
                aria-label="MIDI output"
                value={host.output ?? ''}
                onChange={(event) =>
                  host.selectOutput(event.currentTarget.value || null)
                }
              >
                <option value="">None</option>
                {host.outputs.map((port) => (
                  <option
                    key={port.id}
                    value={port.id}
                    disabled={port.state !== 'connected'}
                  >
                    {port.name}
                  </option>
                ))}
              </select>
            </Row>
          ) : null}
          {host.output !== null ? (
            <div>Output timing: {host.outputTiming}</div>
          ) : null}
        </>
      ) : null}
      {host.error ? <div role="status">{host.error}</div> : null}
    </Section>
  );
}
