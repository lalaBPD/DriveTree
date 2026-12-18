import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppConfig,
  GDriveCloneAuthOptions,
  GDriveCloneOptions,
  GDriveRemoteConfig,
  PushSessionDetail,
  TaskProgressEvent,
} from './types';

const api = {
  windowControls: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggleMaximize'),
    close: () => ipcRenderer.invoke('win:close'),
  },
  dialogs: {
    selectDirectory: (title?: string) => ipcRenderer.invoke('dialog:selectDirectory', title),
    selectJsonFile: (title?: string) => ipcRenderer.invoke('dialog:selectJsonFile', title),
    openInExplorer: (targetPath: string) => ipcRenderer.invoke('dialog:openInExplorer', targetPath),
  },
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    update: (partial: Partial<AppConfig>) => ipcRenderer.invoke('config:update', partial),
  },
  repo: {
    loadAll: (cwd: string, checkCloudStatus = false) =>
      ipcRenderer.invoke('repo:loadAll', cwd, checkCloudStatus),
    initRepo: (cwd: string, withDvc: boolean) => ipcRenderer.invoke('repo:init', cwd, withDvc),
    cloneRepo: (url: string, targetDir: string, pullDvc: boolean) =>
      ipcRenderer.invoke('repo:clone', url, targetDir, pullDvc),
    listGDriveRepos: (options: GDriveCloneAuthOptions) =>
      ipcRenderer.invoke('repo:listGDriveRepos', options),
    cloneFromGDrive: (options: GDriveCloneOptions) =>
      ipcRenderer.invoke('repo:cloneFromGDrive', options),
    setOriginRemote: (cwd: string, url: string) =>
      ipcRenderer.invoke('repo:setOriginRemote', cwd, url),
  },
  git: {
    stage: (cwd: string, files: string[]) => ipcRenderer.invoke('git:stage', cwd, files),
    unstage: (cwd: string, files: string[]) => ipcRenderer.invoke('git:unstage', cwd, files),
    commit: (cwd: string, message: string) => ipcRenderer.invoke('git:commit', cwd, message),
    checkout: (cwd: string, target: string, syncDvc: boolean) =>
      ipcRenderer.invoke('git:checkout', cwd, target, syncDvc),
    createBranch: (cwd: string, name: string) => ipcRenderer.invoke('git:createBranch', cwd, name),
    mergeBranch: (cwd: string, sourceBranch: string) =>
      ipcRenderer.invoke('git:mergeBranch', cwd, sourceBranch),
    fetch: (cwd: string) => ipcRenderer.invoke('git:fetch', cwd),
    pull: (cwd: string, syncDvc: boolean) => ipcRenderer.invoke('git:pull', cwd, syncDvc),
    push: (cwd: string, syncDvc: boolean) => ipcRenderer.invoke('git:push', cwd, syncDvc),
    getWorkingDiff: (cwd: string, filePath: string, staged: boolean) =>
      ipcRenderer.invoke('git:getWorkingDiff', cwd, filePath, staged),
    getCommitFileDiff: (cwd: string, sha: string, filePath: string) =>
      ipcRenderer.invoke('git:getCommitFileDiff', cwd, sha, filePath),
  },
  dvc: {
    init: (cwd: string) => ipcRenderer.invoke('dvc:init', cwd),
    installHooks: (cwd: string) => ipcRenderer.invoke('dvc:installHooks', cwd),
    configureGDrive: (cwd: string, config: GDriveRemoteConfig, saveAsDefault = true) =>
      ipcRenderer.invoke('dvc:configureGDrive', cwd, config, saveAsDefault),
    readGDrivePreset: (cwd: string) => ipcRenderer.invoke('dvc:readGDrivePreset', cwd),
    trackFile: (cwd: string, filePath: string) => ipcRenderer.invoke('dvc:trackFile', cwd, filePath),
    trackFiles: (cwd: string, filePaths: string[]) => ipcRenderer.invoke('dvc:trackFiles', cwd, filePaths),
    push: (cwd: string, targets?: string[]) => ipcRenderer.invoke('dvc:push', cwd, targets),
    pull: (cwd: string, targets?: string[]) => ipcRenderer.invoke('dvc:pull', cwd, targets),
    checkout: (cwd: string) => ipcRenderer.invoke('dvc:checkout', cwd),
    gcWorkspace: (cwd: string) => ipcRenderer.invoke('dvc:gcWorkspace', cwd),
    freeLocalAsset: (cwd: string, dvcFilePath: string) =>
      ipcRenderer.invoke('dvc:freeLocalAsset', cwd, dvcFilePath),
    getMetaAtCommit: (cwd: string, sha: string, dvcFilePath: string) =>
      ipcRenderer.invoke('dvc:getMetaAtCommit', cwd, sha, dvcFilePath),
    listAssets: (cwd: string, checkCloudStatus = false) =>
      ipcRenderer.invoke('dvc:listAssets', cwd, checkCloudStatus),
  },
  app: {
    checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
    performUpdate: () => ipcRenderer.invoke('app:performUpdate'),
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
  },
  onTaskProgress: (callback: (event: TaskProgressEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: TaskProgressEvent) => {
      callback(payload);
    };
    ipcRenderer.on('task:progress', handler);
    return () => ipcRenderer.removeListener('task:progress', handler);
  },
  onPushDetail: (callback: (detail: PushSessionDetail) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: PushSessionDetail) => {
      callback(payload);
    };
    ipcRenderer.on('push:detail', handler);
    return () => ipcRenderer.removeListener('push:detail', handler);
  },
};

contextBridge.exposeInMainWorld('drivetree', api);
