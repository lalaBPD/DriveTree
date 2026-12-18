export type ThemeMode = 'dark' | 'light';

export interface GDriveDefaultPreset {
  remoteName: string;
  folderInput: string;
  useAutoSubfolder: boolean;
  authMode: 'default_oauth' | 'custom_oauth' | 'service_account';
  clientId?: string;
  clientSecret?: string;
  serviceAccountPath?: string;
}

export interface AppConfig {
  openRepos: string[];
  activeRepo: string | null;
  theme: ThemeMode;
  largeFileThresholdMB: number;
  customDvcPath?: string;
  gdriveDefault?: GDriveDefaultPreset;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface TaskProgressEvent {
  taskId: string;
  label: string;
  stage: 'start' | 'progress' | 'done' | 'error';
  percent?: number;
  message?: string;
}

export interface WorkingFileItem {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  statusLabel: 'A' | 'M' | 'D' | 'R' | 'U' | 'C';
  sizeBytes: number;
  sizeFormatted: string;
  isLarge: boolean;
  isDvcPointer: boolean;
}

export interface GitStatusResult {
  staged: WorkingFileItem[];
  unstaged: WorkingFileItem[];
}

export interface CommitFileItem {
  path: string;
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
  isDvcPointer: boolean;
}

export interface CommitRecord {
  sha: string;
  shortSha: string;
  parents: string[];
  author: string;
  relativeTime: string;
  message: string;
  refs: string[];
  hasDvc: boolean;
  dvcFiles: string[];
  files: CommitFileItem[];
  gitSyncState: 'pushed' | 'unpushed' | 'localOnly';
  syncTarget?: 'gdrive' | 'git' | 'both';
}

export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
}

export interface RemoteInfo {
  name: string;
  url: string;
  kind: 'git' | 'dvc';
}

export interface RepoSummary {
  path: string;
  name: string;
  isGitRepo: boolean;
  currentBranch: string;
  branches: BranchInfo[];
  tags: string[];
  remotes: RemoteInfo[];
}

export interface DvcFileMeta {
  outPath: string;
  md5: string;
  sizeBytes: number;
  sizeFormatted: string;
  nfiles?: number;
  hashType: string;
  rawYaml: string;
}

export interface DvcAssetItem {
  dvcFilePath: string;
  assetPath: string;
  md5: string;
  sizeBytes: number;
  sizeFormatted: string;
  nfiles?: number;
  inWorkingTree: boolean;
  inLocalCache: boolean;
  cloudStatus: 'synced' | 'pendingPush' | 'cloudOnly' | 'unknown';
}

export interface DvcRemoteConfigInfo {
  name: string;
  url: string;
  isDefault: boolean;
  isGDrive: boolean;
  folderId?: string;
  subpath?: string;
  authMode: 'default_oauth' | 'custom_oauth' | 'service_account' | 'other';
  hasClientId: boolean;
  hasClientSecret: boolean;
  clientIdPreview?: string;
  serviceAccountPath?: string;
  acknowledgeAbuse: boolean;
}

export interface DvcInfo {
  dvcVersion: string | null;
  gitVersion: string | null;
  isDvcInitialized: boolean;
  hooksInstalled: boolean;
  defaultRemoteName: string | null;
  remotes: DvcRemoteConfigInfo[];
}

export interface GDriveRemoteConfig {
  remoteName: string;
  folderInput: string;
  subpath?: string;
  authMode: 'default_oauth' | 'custom_oauth' | 'service_account';
  clientId?: string;
  clientSecret?: string;
  serviceAccountPath?: string;
}

export interface GDriveCloneAuthOptions {
  folderInput: string;
  subpath?: string;
  authMode: 'custom_oauth' | 'default_oauth' | 'service_account';
  clientId?: string;
  clientSecret?: string;
  serviceAccountPath?: string;
  reuseFromRepoPath?: string;
}

export interface GDriveCloneOptions extends GDriveCloneAuthOptions {
  targetDir: string;
  pullDvc: boolean;
}

export interface GDriveRemoteRepoEntry {
  name: string;
  subpath: string;
  folderId: string;
  bundleFileId: string;
  bundleSizeBytes: number;
  bundleSizeFormatted: string;
  modifiedTime?: string;
}

export interface PushFileDetail {
  dvcFilePath: string;
  assetPath: string;
  sizeBytes: number;
  sizeFormatted: string;
  md5: string;
  status: 'queued' | 'uploading' | 'pushed' | 'skipped' | 'failed';
  elapsedMs?: number;
  error?: string;
}

export interface PushGitBundleDetail {
  sizeBytes: number;
  sizeFormatted: string;
  status: 'queued' | 'uploading' | 'pushed' | 'failed';
  elapsedMs?: number;
  remotePath?: string;
  error?: string;
}

export interface PushSessionDetail {
  id: string;
  startedAt: string;
  finishedAt?: string;
  mode: 'git_and_dvc' | 'dvc_only' | 'git_only' | 'pure_gdrive';
  status: 'running' | 'success' | 'error';
  remoteUrl?: string;
  gitRemoteUrl?: string;
  gitBundle?: PushGitBundleDetail;
  gitCommits: Array<{ shortSha: string; message: string; status: 'pending' | 'pushed' | 'skipped' | 'failed' }>;
  dvcFiles: PushFileDetail[];
  totalBytes: number;
  uploadedBytes: number;
  summaryMessage?: string;
}

export interface RepoTabData {
  summary: RepoSummary;
  dvcInfo: DvcInfo;
  commits: CommitRecord[];
  status: GitStatusResult;
  assets: DvcAssetItem[];
}

export interface AppUpdateCommit {
  shortSha: string;
  subject: string;
  relativeTime: string;
}

export interface AppUpdateCheckResult {
  ok: boolean;
  isGitRepo: boolean;
  appRoot: string;
  branch: string;
  currentSha: string;
  currentSubject: string;
  currentDate: string;
  remoteUrl: string;
  behindCount: number;
  aheadCount: number;
  hasLocalChanges: boolean;
  incomingCommits: AppUpdateCommit[];
  error?: string;
}

export interface AppUpdatePerformResult {
  ok: boolean;
  updated: boolean;
  oldSha: string;
  newSha: string;
  installedDeps: boolean;
  needsRestart: boolean;
  message: string;
  error?: string;
}

export interface DriveTreeApi {
  windowControls: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean>;
    close: () => Promise<void>;
  };
  dialogs: {
    selectDirectory: (title?: string) => Promise<string | null>;
    selectJsonFile: (title?: string) => Promise<string | null>;
    openInExplorer: (targetPath: string) => Promise<void>;
  };
  config: {
    get: () => Promise<AppConfig>;
    update: (partial: Partial<AppConfig>) => Promise<AppConfig>;
  };
  repo: {
    loadAll: (cwd: string, checkCloudStatus?: boolean) => Promise<RepoTabData>;
    initRepo: (cwd: string, withDvc: boolean) => Promise<CommandResult>;
    cloneRepo: (url: string, targetDir: string, pullDvc: boolean) => Promise<CommandResult>;
    listGDriveRepos: (
      options: GDriveCloneAuthOptions
    ) => Promise<{ ok: boolean; repos: GDriveRemoteRepoEntry[]; error?: string }>;
    cloneFromGDrive: (options: GDriveCloneOptions) => Promise<CommandResult>;
    setOriginRemote: (cwd: string, url: string) => Promise<CommandResult>;
  };
  git: {
    stage: (cwd: string, files: string[]) => Promise<CommandResult>;
    unstage: (cwd: string, files: string[]) => Promise<CommandResult>;
    commit: (cwd: string, message: string) => Promise<CommandResult>;
    checkout: (cwd: string, target: string, syncDvc: boolean) => Promise<CommandResult>;
    createBranch: (cwd: string, name: string) => Promise<CommandResult>;
    mergeBranch: (cwd: string, sourceBranch: string) => Promise<CommandResult>;
    fetch: (cwd: string) => Promise<CommandResult>;
    pull: (cwd: string, syncDvc: boolean) => Promise<CommandResult>;
    push: (cwd: string, syncDvc: boolean) => Promise<CommandResult>;
    getWorkingDiff: (cwd: string, filePath: string, staged: boolean) => Promise<string>;
    getCommitFileDiff: (cwd: string, sha: string, filePath: string) => Promise<string>;
  };
  dvc: {
    init: (cwd: string) => Promise<CommandResult>;
    installHooks: (cwd: string) => Promise<CommandResult>;
    configureGDrive: (
      cwd: string,
      config: GDriveRemoteConfig,
      saveAsDefault?: boolean
    ) => Promise<CommandResult>;
    readGDrivePreset: (cwd: string) => Promise<GDriveDefaultPreset | null>;
    trackFile: (cwd: string, filePath: string) => Promise<CommandResult>;
    trackFiles: (cwd: string, filePaths: string[]) => Promise<CommandResult>;
    push: (cwd: string, targets?: string[]) => Promise<CommandResult>;
    pull: (cwd: string, targets?: string[]) => Promise<CommandResult>;
    checkout: (cwd: string) => Promise<CommandResult>;
    gcWorkspace: (cwd: string) => Promise<CommandResult>;
    freeLocalAsset: (cwd: string, dvcFilePath: string) => Promise<{ ok: boolean; message: string }>;
    getMetaAtCommit: (cwd: string, sha: string, dvcFilePath: string) => Promise<DvcFileMeta | null>;
    listAssets: (cwd: string, checkCloudStatus?: boolean) => Promise<DvcAssetItem[]>;
  };
  app: {
    checkUpdate: () => Promise<AppUpdateCheckResult>;
    performUpdate: () => Promise<AppUpdatePerformResult>;
    relaunch: () => Promise<void>;
  };
  onTaskProgress: (callback: (event: TaskProgressEvent) => void) => () => void;
  onPushDetail: (callback: (detail: PushSessionDetail) => void) => () => void;
}

declare global {
  interface Window {
    drivetree: DriveTreeApi;
  }
}
