export type {
  SoundorErrorCode,
  SoundorErrorInfo,
  SoundorErrorOptions,
  SoundorIssue,
  RuntimeErrorOptions,
} from './errors';
export {
  EXIT_CODES,
  SoundorError,
  RuntimeError,
  UnknownRuntimeError,
  EnvError,
  exitCodeFor,
  isSoundorError,
} from './errors';

export type { Logger } from './logger';
export { createConsoleLogger } from './logger';

export type {
  CommandProbe,
  CommandRunner,
  ProbeResult,
  RunCommandOptions,
} from './command';
export { CommandFailedError, probeCommand, runCommand } from './command';

export type { FileSystemHost } from './filesystem';
export { createNodeFileSystem } from './filesystem';

export type { ProjectPaths, CreateProjectPathsInput } from './paths';
export { createProjectPaths, rootFromConfigPath } from './paths';

export type {
  CodegenFile,
  CodegenSink,
  CollectingCodegenSink,
} from './codegen';
export { createCodegenSink, nullCodegenSink } from './codegen';

export type {
  CoreBaseParameter,
  CoreBooleanParameter,
  CoreChoiceParameter,
  CoreNumericParameter,
  CoreParameterAccess,
  CoreParameter,
  CorePluginIdentity,
  CoreRuntimeDescriptor,
  CoreSoundorConfig,
  GeneratedFileCheckResult,
  GeneratedFileChange,
  GeneratedFileWriteResult,
} from './generate';
export {
  GeneratedFilesOutOfDateError,
  checkGeneratedFiles,
  generateSoundorFiles,
  writeGeneratedFiles,
} from './generate';

export type {
  IntegerTypeName,
  NativeApiDeclaration,
  NativeApiIssue,
  NativeApiModel,
  NativeApiResult,
  NativeResourceDeclaration,
  NativeResourceModel,
  NativeStreamDeclaration,
  NativeStreamModel,
  NativeField,
  NativeEventDeclaration,
  NativeEventModel,
  NativeMethodDeclaration,
  NativeMethodModel,
  NativeType,
  NativeTypeDeclaration,
  NativeTypeModel,
  NativeTypeRef,
  NumericTypeName,
  PrimitiveTypeName,
} from './native-api';
export {
  BUFFER_ARRAY_TYPES,
  FLOAT_TYPES,
  INTEGER_TYPES,
  MAX_STREAM_LENGTH,
  NUMERIC_TYPES,
  PRIMITIVE_TYPES,
  describeNativeApi,
  enumeratorName,
  holdsPreset,
} from './native-api';
export {
  nativeTsStreamType,
  nativeTsEventType,
  nativeTsType,
  renderNativeDts,
} from './native-dts';

export * from './state';
export {
  DESCRIPTOR_TAGS,
  DESCRIPTOR_VERSION,
  byteLiterals,
  describeController,
} from './controller-descriptor';
export {
  environmentIssues,
  resolveEnvironment,
  renderEnvironmentModule,
} from './env';
export type { EnvironmentValues, EnvironmentMode } from './env';

export { resolveSetter, type ValueOrUpdater } from './setter';

export type {
  AddedLicense,
  CrateNoticesOptions,
  JavascriptNoticesOptions,
  LicenseOverride,
  Notice,
  NoticeCollection,
  NoticeFile,
  NoticeManifest,
  NoticeOrigin,
  ResolvedLicenses,
  RunTool,
  RustStdNoticeOptions,
} from './notices';
export {
  LicenseNoticeError,
  NO_LICENSES,
  UI_MODULES_FILE,
  addedNotices,
  crateNotices,
  describeNotice,
  directoryNotices,
  isLicenseFile,
  logNotices,
  javascriptNotices,
  noticeManifest,
  readUiModules,
  renderNoticesText,
  rustStdNotice,
  settleNotices,
  sortNotices,
  summarizeNotices,
  writeNotices,
} from './notices';

export {
  MAX_PRESET_METADATA_BYTES,
  MAX_PRESET_NAME_LENGTH,
  presetFileId,
  PRESET_OPERATIONS,
  Presets,
  presetOperation,
  presetMetadataIssue,
  presetRef,
  samePreset,
} from './presets';
export type {
  Audition,
  AuditionedValues,
  AuditionOptions,
  FactoryPreset,
  PresetAudition,
  Preset,
  PresetDetails,
  PresetExport,
  PresetFiles,
  PresetMetadata,
  PresetsOptions,
  PresetParameter,
  PresetRef,
  PresetSelection,
} from './presets';
