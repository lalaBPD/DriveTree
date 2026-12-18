import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as appUpdateService from './services/appUpdateService';
import * as dvcService from './services/dvcService';
import * as gitService from './services/gitService';
import { clearDvcCache } from './services/runner';
import { loadConfig, saveConfig } from './services/store';
import type {
  AppConfig,
  CommandResult,
  GDriveCloneAuthOptions,
  GDriveCloneOptions,
  GDriveRemoteConfig,
  PushFileDetail,
  PushSessionDetail,
  RepoTabData,
  TaskProgressEvent,
} from './types';

let mainWindow: BrowserWindow | null = null;

function emitProgress(event: TaskProgressEvent) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('task:progress', event);
  }
}

function emitPushDetail(detail: PushSessionDetail) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('push:detail', detail);
  }
}

function showDesktopNotification(title: string, body: string) {
  try {
    if (!Notification.isSupported()) return;
    const iconFile = path.join(__dirname, '..', 'build', 'icon.ico');
    const notification = new Notification({
      title,
      body: body.length > 200 ? `${body.slice(0, 197)}...` : body,
      ...(fs.existsSync(iconFile) ? { icon: iconFile } : {}),
    });
    notification.show();
  } catch {
    // ignore OS notification failures
  }
}

function parsePercentFromOutput(text: string): number | undefined {
  const matches = [...text.matchAll(/(\d{1,3})%/g)];
  if (matches.length === 0) return undefined;
  const val = Number(matches[matches.length - 1][1]);
  return Number.isFinite(val) && val <= 100 ? val : undefined;
}

function makeOutputEmitter(taskId: string, label: string) {
  return (chunk: string) => {
    const trimmed = chunk.trim();
    if (!trimmed) return;
    const pct = parsePercentFromOutput(trimmed);
    emitProgress({
      taskId,
      label,
      stage: 'progress',
      percent: pct,
      message: trimmed,
    });
  };
}

async function runTrackedIpcTask(
  taskId: string,
  errorLabel: string,
  fn: () => Promise<CommandResult>,
  onError?: (msg: string) => void
): Promise<CommandResult> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onError?.(msg);
    emitProgress({
      taskId,
      label: errorLabel,
      stage: 'error',
      percent: 100,
      message: msg,
    });
    return { code: 1, stdout: '', stderr: msg };
  }
}

function getAppCfg(): AppConfig {
  return loadConfig(app.getPath('userData'));
}

function maybeSaveGDriveDefaultFromRepo(
  cwd: string,
  forceOverwrite: boolean,
  overrideUseAutoSubfolder?: boolean
): void {
  const current = getAppCfg();
  if (!forceOverwrite && current.gdriveDefault) return;
  const preset = dvcService.readRepoGDrivePreset(cwd);
  if (!preset) return;
  if (overrideUseAutoSubfolder !== undefined) {
    preset.useAutoSubfolder = overrideUseAutoSubfolder;
  }
  saveConfig(app.getPath('userData'), {
    ...current,
    gdriveDefault: preset,
  });
}

function createWindow() {
  const iconFile = path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    backgroundColor: '#0f1117',
    ...(fs.existsSync(iconFile) ? { icon: iconFile } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function registerIpc() {
  ipcMain.handle('win:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('win:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('win:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('dialog:selectDirectory', async (_e, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || '选择目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle('dialog:selectJsonFile', async (_e, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || '选择 Service Account JSON 密钥文件',
      properties: ['openFile'],
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle('dialog:openInExplorer', async (_e, targetPath: string) => {
    if (fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      if (stat.isDirectory()) {
        await shell.openPath(targetPath);
      } else {
        shell.showItemInFolder(targetPath);
      }
    }
  });

  ipcMain.handle('config:get', () => getAppCfg());

  ipcMain.handle('config:update', (_e, partial: Partial<AppConfig>) => {
    const current = getAppCfg();
    const updated = { ...current, ...partial };
    if (partial.customDvcPath !== undefined) clearDvcCache();
    return saveConfig(app.getPath('userData'), updated);
  });

  ipcMain.handle('repo:loadAll', async (_e, cwd: string, checkCloudStatus = false): Promise<RepoTabData> => {
    const cfg = getAppCfg();
    const [summary, dvcInfo] = await Promise.all([
      gitService.getRepoSummary(cwd),
      dvcService.getDvcInfo(cwd, cfg.customDvcPath),
    ]);

    if (!summary.isGitRepo) {
      return {
        summary,
        dvcInfo,
        commits: [],
        status: { staged: [], unstaged: [] },
        assets: [],
      };
    }

    const [commits, status, assets] = await Promise.all([
      gitService.getCommitLog(cwd),
      gitService.getWorkingStatus(cwd, cfg.largeFileThresholdMB),
      dvcService.listDvcAssets(cwd, checkCloudStatus, cfg.customDvcPath),
    ]);

    if (!cfg.gdriveDefault) {
      maybeSaveGDriveDefaultFromRepo(cwd, false);
    }

    return { summary, dvcInfo, commits, status, assets };
  });

  ipcMain.handle('repo:init', async (_e, cwd: string, withDvc: boolean): Promise<CommandResult> => {
    const cfg = getAppCfg();
    const taskId = `init-${Date.now()}`;
    return runTrackedIpcTask(taskId, '仓库初始化异常', async () => {
      emitProgress({ taskId, label: '正在初始化 Git 仓库...', stage: 'start' });
      const gitRes = await gitService.initRepo(cwd);
      if (gitRes.code !== 0) {
        emitProgress({ taskId, label: 'Git 初始化失败', stage: 'error', percent: 100, message: gitRes.stderr });
        return gitRes;
      }
      if (withDvc) {
        emitProgress({ taskId, label: '正在初始化 DVC 与 Git 自动钩子...', stage: 'progress', percent: 50 });
        const dvcRes = await dvcService.initDvc(cwd, makeOutputEmitter(taskId, 'DVC 初始化'), cfg.customDvcPath);
        emitProgress({
          taskId,
          label: dvcRes.code === 0 ? '仓库初始化完成' : 'DVC 初始化失败',
          stage: dvcRes.code === 0 ? 'done' : 'error',
          percent: 100,
          message: dvcRes.stderr || dvcRes.stdout,
        });
        return dvcRes;
      }
      emitProgress({ taskId, label: 'Git 仓库初始化完成', stage: 'done', percent: 100 });
      return gitRes;
    });
  });

  ipcMain.handle('repo:clone', async (_e, url: string, targetDir: string, pullDvc: boolean): Promise<CommandResult> => {
    const cfg = getAppCfg();
    const taskId = `clone-${Date.now()}`;
    const repoName = path.basename(targetDir) || targetDir;
    return runTrackedIpcTask(
      taskId,
      '克隆异常',
      async () => {
        emitProgress({ taskId, label: '正在克隆 Git 仓库...', stage: 'start' });
        const cloneRes = await gitService.cloneRepo(url, targetDir, makeOutputEmitter(taskId, '正在克隆仓库...'));
        if (cloneRes.code !== 0) {
          emitProgress({ taskId, label: '克隆失败', stage: 'error', percent: 100, message: cloneRes.stderr });
          showDesktopNotification(`DriveTree · 克隆失败 (${repoName})`, cloneRes.stderr || 'Git 克隆失败');
          return cloneRes;
        }

        if (pullDvc && fs.existsSync(path.join(targetDir, '.dvc'))) {
          emitProgress({ taskId, label: '检测到 DVC 配置，正在同步大文件...', stage: 'progress', percent: 55 });
          await dvcService.installDvcHooks(targetDir, undefined, cfg.customDvcPath).catch(() => undefined);
          const dvcRes = await dvcService.dvcPull(
            targetDir,
            undefined,
            makeOutputEmitter(taskId, '正在从 Google Drive 拉取大文件...'),
            cfg.customDvcPath
          );
          emitProgress({
            taskId,
            label: dvcRes.code === 0 ? '克隆与大文件拉取完成' : 'Git 已克隆，DVC 拉取异常',
            stage: dvcRes.code === 0 ? 'done' : 'error',
            percent: 100,
            message: dvcRes.stderr || dvcRes.stdout,
          });
          showDesktopNotification(
            dvcRes.code === 0 ? `DriveTree · 克隆已完成 (${repoName})` : `DriveTree · DVC 拉取异常 (${repoName})`,
            dvcRes.code === 0 ? 'Git 仓库与 DVC 大文件已同步到本地。' : (dvcRes.stderr || dvcRes.stdout || 'DVC 大文件拉取失败')
          );
          return dvcRes;
        }

        emitProgress({ taskId, label: '克隆完成', stage: 'done', percent: 100 });
        showDesktopNotification(`DriveTree · 克隆已完成 (${repoName})`, `已克隆至 ${targetDir}`);
        return cloneRes;
      },
      (msg) => showDesktopNotification(`DriveTree · 克隆异常 (${repoName})`, msg)
    );
  });

  ipcMain.handle('repo:listGDriveRepos', async (_e, options: GDriveCloneAuthOptions) => {
    const cfg = getAppCfg();
    return dvcService.listGDriveRepos(options, cfg.customDvcPath);
  });

  ipcMain.handle('repo:cloneFromGDrive', async (_e, options: GDriveCloneOptions): Promise<CommandResult> => {
    const cfg = getAppCfg();
    const taskId = `clone-gdrive-${Date.now()}`;
    const repoName = path.basename(options.targetDir) || options.targetDir;
    return runTrackedIpcTask(
      taskId,
      '从 Google Drive 克隆失败',
      async () => {
        emitProgress({ taskId, label: '正在准备从 Google Drive 克隆...', stage: 'start', percent: 5 });

        const res = await dvcService.cloneFromGDrive(
          options,
          {
            onStage: (label, percent) => {
              emitProgress({ taskId, label, stage: 'progress', percent });
            },
            onOutput: makeOutputEmitter(taskId, '从 Google Drive 克隆...'),
          },
          cfg.customDvcPath
        );

        if (res.code === 0) {
          maybeSaveGDriveDefaultFromRepo(options.targetDir, false, Boolean(options.subpath?.trim()));
        }

        emitProgress({
          taskId,
          label: res.code === 0 ? 'Google Drive 仓库克隆完成' : '从 Google Drive 克隆失败',
          stage: res.code === 0 ? 'done' : 'error',
          percent: 100,
          message: res.stderr || res.stdout,
        });
        showDesktopNotification(
          res.code === 0 ? `DriveTree · 云端克隆已完成 (${repoName})` : `DriveTree · 云端克隆失败 (${repoName})`,
          res.code === 0 ? `已还原 Git 历史并同步至 ${options.targetDir}` : (res.stderr || res.stdout || '克隆失败')
        );
        return res;
      },
      (msg) => showDesktopNotification(`DriveTree · 云端克隆异常 (${repoName})`, msg)
    );
  });

  ipcMain.handle('repo:setOriginRemote', (_e, cwd: string, url: string) =>
    gitService.setOriginRemote(cwd, url)
  );

  ipcMain.handle('git:stage', (_e, cwd: string, files: string[]) => gitService.stageFiles(cwd, files));
  ipcMain.handle('git:unstage', (_e, cwd: string, files: string[]) => gitService.unstageFiles(cwd, files));
  ipcMain.handle('git:commit', (_e, cwd: string, message: string) => gitService.commitChanges(cwd, message));

  ipcMain.handle('git:checkout', async (_e, cwd: string, target: string, syncDvc: boolean) => {
    const cfg = getAppCfg();
    const taskId = `checkout-${Date.now()}`;
    return runTrackedIpcTask(taskId, '检出异常', async () => {
      emitProgress({ taskId, label: `正在检出 ${target}...`, stage: 'start' });
      const res = await gitService.checkoutTarget(cwd, target);
      if (res.code !== 0) {
        emitProgress({ taskId, label: '检出失败', stage: 'error', percent: 100, message: res.stderr });
        return res;
      }
      if (syncDvc && fs.existsSync(path.join(cwd, '.dvc'))) {
        emitProgress({ taskId, label: '正在联动恢复 DVC 大文件版本...', stage: 'progress', percent: 60 });
        const coRes = await dvcService.dvcCheckout(cwd, makeOutputEmitter(taskId, '正在执行 dvc checkout...'), cfg.customDvcPath);
        if (coRes.code !== 0) {
          const pullRes = await dvcService.dvcPull(cwd, undefined, makeOutputEmitter(taskId, '本地缓存缺失，正从 Drive 下载...'), cfg.customDvcPath);
          emitProgress({
            taskId,
            label: pullRes.code === 0 ? '版本与大文件恢复完成' : 'DVC 恢复部分失败',
            stage: pullRes.code === 0 ? 'done' : 'error',
            percent: 100,
            message: pullRes.stderr || pullRes.stdout,
          });
          return pullRes;
        }
      }
      emitProgress({ taskId, label: `已切换至 ${target}`, stage: 'done', percent: 100 });
      return res;
    });
  });

  ipcMain.handle('git:createBranch', (_e, cwd: string, name: string) => gitService.createBranch(cwd, name));
  ipcMain.handle('git:mergeBranch', (_e, cwd: string, sourceBranch: string) =>
    gitService.mergeBranch(cwd, sourceBranch)
  );

  ipcMain.handle('git:fetch', async (_e, cwd: string) => {
    const taskId = `fetch-${Date.now()}`;
    return runTrackedIpcTask(taskId, '抓取失败', async () => {
      emitProgress({ taskId, label: '正在抓取远端更新...', stage: 'start' });
      const res = await gitService.fetchRemote(cwd, makeOutputEmitter(taskId, '正在抓取远端更新...'));
      emitProgress({
        taskId,
        label: res.code === 0 ? '抓取完成' : '抓取失败',
        stage: res.code === 0 ? 'done' : 'error',
        percent: 100,
        message: res.stderr || res.stdout,
      });
      return res;
    });
  });

  ipcMain.handle('git:pull', async (_e, cwd: string, syncDvc: boolean) => {
    const cfg = getAppCfg();
    const taskId = `pull-${Date.now()}`;
    const repoName = path.basename(cwd) || cwd;
    return runTrackedIpcTask(
      taskId,
      '拉取失败',
      async () => {
        const [summary, dvcInfo] = await Promise.all([
          gitService.getRepoSummary(cwd),
          fs.existsSync(path.join(cwd, '.dvc'))
            ? dvcService.getDvcInfo(cwd, cfg.customDvcPath)
            : Promise.resolve(null),
        ]);
        const hasGDriveRemote = Boolean(dvcInfo?.remotes.some((r) => r.isGDrive));

        if (summary.remotes.length === 0 && hasGDriveRemote) {
          emitProgress({ taskId, label: '正在从 Google Drive 拉取 Git 仓库包...', stage: 'start', percent: 15 });
          const bundleRes = await dvcService.pullGitBundleFromGDrive(
            cwd,
            makeOutputEmitter(taskId, '正在从 Google Drive 拉取 Git 历史...'),
            cfg.customDvcPath
          );
          if (bundleRes.code !== 0) {
            emitProgress({ taskId, label: 'Google Drive Git 拉取失败', stage: 'error', percent: 100, message: bundleRes.stderr });
            showDesktopNotification(`DriveTree · 拉取失败 (${repoName})`, bundleRes.stderr || '从 Google Drive 拉取 Git 历史失败');
            return bundleRes;
          }
          if (syncDvc) {
            emitProgress({ taskId, label: '正在从 Google Drive 拉取 DVC 大文件...', stage: 'progress', percent: 60 });
            const dvcRes = await dvcService.dvcPull(cwd, undefined, makeOutputEmitter(taskId, '正在下载大文件...'), cfg.customDvcPath);
            emitProgress({
              taskId,
              label: dvcRes.code === 0 ? 'Google Drive 全量拉取完成' : 'DVC 大文件拉取失败',
              stage: dvcRes.code === 0 ? 'done' : 'error',
              percent: 100,
              message: dvcRes.stderr || dvcRes.stdout,
            });
            showDesktopNotification(
              dvcRes.code === 0 ? `DriveTree · 拉取已完成 (${repoName})` : `DriveTree · 拉取失败 (${repoName})`,
              dvcRes.code === 0 ? '已完成 Git 历史与 Google Drive 大文件拉取。' : (dvcRes.stderr || dvcRes.stdout || 'DVC 大文件拉取失败')
            );
            return dvcRes;
          }
          emitProgress({ taskId, label: '已从 Google Drive 拉取 Git 历史', stage: 'done', percent: 100 });
          showDesktopNotification(`DriveTree · 拉取已完成 (${repoName})`, '已从 Google Drive 拉取最新 Git 历史。');
          return bundleRes;
        }

        emitProgress({ taskId, label: '正在从 Git 远端拉取代码与指针...', stage: 'start' });
        const gitRes = await gitService.pullRemote(cwd, makeOutputEmitter(taskId, '正在执行 git pull...'));
        if (gitRes.code !== 0) {
          emitProgress({ taskId, label: 'Git 拉取失败', stage: 'error', percent: 100, message: gitRes.stderr });
          showDesktopNotification(`DriveTree · 拉取失败 (${repoName})`, gitRes.stderr || 'Git 拉取失败');
          return gitRes;
        }
        if (syncDvc && fs.existsSync(path.join(cwd, '.dvc'))) {
          if (dvcInfo && dvcInfo.remotes.length > 0) {
            emitProgress({ taskId, label: '正在从 Google Drive 拉取大文件...', stage: 'progress', percent: 50 });
            const dvcRes = await dvcService.dvcPull(cwd, undefined, makeOutputEmitter(taskId, '正在从 Google Drive 下载...'), cfg.customDvcPath);
            emitProgress({
              taskId,
              label: dvcRes.code === 0 ? 'Git + Google Drive 拉取完成' : 'DVC 拉取失败',
              stage: dvcRes.code === 0 ? 'done' : 'error',
              percent: 100,
              message: dvcRes.stderr || dvcRes.stdout,
            });
            showDesktopNotification(
              dvcRes.code === 0 ? `DriveTree · 拉取已完成 (${repoName})` : `DriveTree · DVC 拉取失败 (${repoName})`,
              dvcRes.code === 0 ? 'Git 代码与 Google Drive 大文件已同步。' : (dvcRes.stderr || dvcRes.stdout || 'DVC 拉取失败')
            );
            return dvcRes;
          }
        }
        emitProgress({ taskId, label: '拉取完成', stage: 'done', percent: 100 });
        showDesktopNotification(`DriveTree · 拉取已完成 (${repoName})`, 'Git 代码与指针已拉取至最新。');
        return gitRes;
      },
      (msg) => showDesktopNotification(`DriveTree · 拉取异常 (${repoName})`, msg)
    );
  });

  ipcMain.handle('git:push', async (_e, cwd: string, syncDvc: boolean) => {
    const cfg = getAppCfg();
    const taskId = `push-${Date.now()}`;
    const repoName = path.basename(cwd) || cwd;
    let activeSession: PushSessionDetail | null = null;
    return runTrackedIpcTask(
      taskId,
      '推送异常',
      async () => {
        const hasDvcDir = fs.existsSync(path.join(cwd, '.dvc'));
        const [summary, dvcInfo, assets, unpushedInfo, allCommits] = await Promise.all([
          gitService.getRepoSummary(cwd),
          hasDvcDir ? dvcService.getDvcInfo(cwd, cfg.customDvcPath) : Promise.resolve(null),
          hasDvcDir ? dvcService.listDvcAssets(cwd, false, cfg.customDvcPath) : Promise.resolve([]),
          gitService.getUnpushedCommits(cwd),
          gitService.getAllCommitSummaries(cwd),
        ]);

        const defaultDvcRemote = dvcInfo?.remotes.find((r) => r.isDefault) || dvcInfo?.remotes[0];
        const originRemote = summary.remotes.find((r) => r.name === 'origin') || summary.remotes[0];
        const shouldPushDvc = Boolean(syncDvc && hasDvcDir && dvcInfo && dvcInfo.remotes.length > 0);
        const isPureGDrive = summary.remotes.length === 0 && Boolean(defaultDvcRemote?.isGDrive);
        const driveSync = gitService.readDriveSyncState(cwd);
        const driveSyncedSet = new Set(driveSync.syncedShas);

        const dvcFiles: PushFileDetail[] = shouldPushDvc
          ? assets.map((a) => ({
              dvcFilePath: a.dvcFilePath,
              assetPath: a.assetPath,
              sizeBytes: a.sizeBytes,
              sizeFormatted: a.sizeFormatted,
              md5: a.md5,
              status: 'queued',
            }))
          : [];

        const pendingDriveCommits = allCommits.filter((c) => !driveSyncedSet.has(c.sha));
        const totalBytes = dvcFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
        const session: PushSessionDetail = {
          id: taskId,
          startedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          mode: isPureGDrive ? 'pure_gdrive' : shouldPushDvc ? 'git_and_dvc' : 'git_only',
          status: 'running',
          remoteUrl: defaultDvcRemote?.url,
          gitRemoteUrl: originRemote?.url || (isPureGDrive ? `${defaultDvcRemote?.url.replace(/\/+$/, '')}/_git/repo.bundle` : undefined),
          gitBundle: isPureGDrive
            ? {
                sizeBytes: 0,
                sizeFormatted: '待打包',
                status: 'queued',
                remotePath: `${defaultDvcRemote?.url.replace(/\/+$/, '')}/_git/repo.bundle`,
              }
            : undefined,
          gitCommits: isPureGDrive
            ? pendingDriveCommits.map((c) => ({
                shortSha: c.shortSha,
                message: c.message,
                status: 'pending',
              }))
            : unpushedInfo.unpushedList.map((c) => ({
                shortSha: c.shortSha,
                message: c.message,
                status: summary.remotes.length > 0 ? 'pending' : 'skipped',
              })),
          dvcFiles,
          totalBytes,
          uploadedBytes: 0,
        };
        activeSession = session;

        emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });

        if (shouldPushDvc) {
          emitProgress({ taskId, label: '正在上传 DVC 大文件到 Google Drive...', stage: 'start', percent: 5 });
          const dvcRes = await dvcService.dvcPushDetailed(cwd, {
            customDvcPath: cfg.customDvcPath,
            onOutput: makeOutputEmitter(taskId, '正在上传至 Google Drive...'),
            onFileEvent: (ev) => {
              const item = session.dvcFiles.find((f) => f.dvcFilePath === ev.dvcFilePath);
              if (item) {
                item.status = ev.status;
                if (ev.elapsedMs !== undefined) item.elapsedMs = ev.elapsedMs;
                if (ev.error) item.error = ev.error;
              }
              const completed = session.dvcFiles.filter((f) =>
                f.status === 'pushed' || f.status === 'skipped' || f.status === 'failed'
              );
              session.uploadedBytes = completed
                .filter((f) => f.status === 'pushed' || f.status === 'skipped')
                .reduce((sum, f) => sum + f.sizeBytes, 0);
              const pct = session.dvcFiles.length > 0
                ? Math.round((completed.length / session.dvcFiles.length) * 80)
                : 75;
              emitProgress({
                taskId,
                label: `Google Drive 同步 (${completed.length}/${session.dvcFiles.length}): ${item?.assetPath || ev.dvcFilePath}`,
                stage: 'progress',
                percent: pct,
              });
              emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
            },
          });
          if (dvcRes.code !== 0) {
            session.status = 'error';
            session.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
            session.summaryMessage = dvcRes.stderr || dvcRes.stdout || 'Google Drive 上传失败';
            emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
            emitProgress({ taskId, label: 'Google Drive 上传失败，已中止 Git 推送以防断链', stage: 'error', percent: 100, message: dvcRes.stderr || dvcRes.stdout });
            showDesktopNotification(`DriveTree · 推送失败 (${repoName})`, session.summaryMessage);
            return dvcRes;
          }
        }

        if (summary.remotes.length === 0) {
          if (isPureGDrive) {
            const t0 = Date.now();
            if (session.gitBundle) {
              session.gitBundle = { ...session.gitBundle, status: 'uploading', sizeFormatted: '打包上传中...' };
              emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
            }
            emitProgress({ taskId, label: '正在打包并上传 Git 历史与代码到 Google Drive...', stage: 'progress', percent: 88 });
            const bundleRes = await dvcService.pushGitBundleToGDrive(
              cwd,
              makeOutputEmitter(taskId, '上传 Git 仓库包...'),
              cfg.customDvcPath
            );
            const elapsedMs = Date.now() - t0;
            if (bundleRes.code !== 0) {
              if (session.gitBundle) {
                session.gitBundle = {
                  ...session.gitBundle,
                  status: 'failed',
                  sizeBytes: bundleRes.sizeBytes ?? 0,
                  sizeFormatted: bundleRes.sizeFormatted ?? '-',
                  elapsedMs,
                  error: bundleRes.stderr || bundleRes.stdout,
                };
              }
              session.gitCommits = session.gitCommits.map((c) => ({ ...c, status: 'failed' }));
              session.status = 'error';
              session.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
              session.summaryMessage = bundleRes.stderr || 'Git 仓库包上传 Google Drive 失败';
              emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
              emitProgress({ taskId, label: 'Git 仓库包上传失败', stage: 'error', percent: 100, message: bundleRes.stderr });
              showDesktopNotification(`DriveTree · 推送失败 (${repoName})`, session.summaryMessage);
              return bundleRes;
            }

            if (session.gitBundle) {
              session.gitBundle = {
                ...session.gitBundle,
                status: 'pushed',
                sizeBytes: bundleRes.sizeBytes ?? 0,
                sizeFormatted: bundleRes.sizeFormatted ?? '0 B',
                elapsedMs,
                remotePath: bundleRes.remotePath || session.gitBundle.remotePath,
              };
            }
            session.gitCommits = session.gitCommits.map((c) => ({ ...c, status: 'pushed' }));
            session.status = 'success';
            session.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
            session.summaryMessage = 'Google Drive 全量推送完成（DVC 大文件 + Git 历史代码包均已同步）';
            emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
            emitProgress({ taskId, label: session.summaryMessage, stage: 'done', percent: 100, message: bundleRes.stdout });
            showDesktopNotification(`DriveTree · 推送已完成 (${repoName})`, session.summaryMessage);
            return bundleRes;
          }

          const errMsg = '当前仓库尚未绑定 Git 远端或 Google Drive 远端，无法推送。';
          session.status = 'error';
          session.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
          session.summaryMessage = errMsg;
          emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
          emitProgress({ taskId, label: errMsg, stage: 'error', percent: 100, message: errMsg });
          showDesktopNotification(`DriveTree · 推送失败 (${repoName})`, errMsg);
          return { code: 1, stdout: '', stderr: errMsg };
        }

        emitProgress({ taskId, label: '正在推送 Git 代码与指针到远端...', stage: 'progress', percent: 90 });
        const gitRes = await gitService.pushRemote(cwd, makeOutputEmitter(taskId, '正在执行 git push...'));
        session.gitCommits = session.gitCommits.map((c) => ({
          ...c,
          status: gitRes.code === 0 ? 'pushed' : 'failed',
        }));
        session.status = gitRes.code === 0 ? 'success' : 'error';
        session.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        session.summaryMessage = gitRes.code === 0 ? 'Git 指针与 Google Drive 大文件已全部推送完成' : (gitRes.stderr || 'Git 推送失败');
        emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
        emitProgress({
          taskId,
          label: gitRes.code === 0 ? '双端推送全部完成' : 'Git 推送失败',
          stage: gitRes.code === 0 ? 'done' : 'error',
          percent: 100,
          message: gitRes.stderr || gitRes.stdout,
        });
        showDesktopNotification(
          gitRes.code === 0 ? `DriveTree · 推送已完成 (${repoName})` : `DriveTree · 推送失败 (${repoName})`,
          session.summaryMessage
        );
        return gitRes;
      },
      (msg) => {
        if (activeSession) {
          activeSession.status = 'error';
          activeSession.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
          activeSession.summaryMessage = msg;
          emitPushDetail({ ...activeSession, dvcFiles: activeSession.dvcFiles.map((f) => ({ ...f })) });
        }
        showDesktopNotification(`DriveTree · 推送异常 (${repoName})`, msg);
      }
    );
  });

  ipcMain.handle('git:getWorkingDiff', (_e, cwd: string, filePath: string, staged: boolean) =>
    gitService.getWorkingFileDiff(cwd, filePath, staged)
  );

  ipcMain.handle('git:getCommitFileDiff', (_e, cwd: string, sha: string, filePath: string) =>
    gitService.getCommitFileDiff(cwd, sha, filePath)
  );

  ipcMain.handle('dvc:init', async (_e, cwd: string) => {
    const cfg = getAppCfg();
    return dvcService.initDvc(cwd, undefined, cfg.customDvcPath);
  });

  ipcMain.handle('dvc:installHooks', async (_e, cwd: string) => {
    const cfg = getAppCfg();
    return dvcService.installDvcHooks(cwd, undefined, cfg.customDvcPath);
  });

  ipcMain.handle(
    'dvc:configureGDrive',
    async (_e, cwd: string, config: GDriveRemoteConfig, saveAsDefault = true) => {
      const cfg = getAppCfg();
      const res = await dvcService.configureGDriveRemote(cwd, config, undefined, cfg.customDvcPath);
      if (res.code === 0 && saveAsDefault) {
        maybeSaveGDriveDefaultFromRepo(
          cwd,
          true,
          config.subpath !== undefined ? Boolean(config.subpath.trim()) : true
        );
      }
      return res;
    }
  );

  ipcMain.handle('dvc:readGDrivePreset', (_e, cwd: string) => dvcService.readRepoGDrivePreset(cwd));

  ipcMain.handle('dvc:trackFile', async (_e, cwd: string, filePath: string) => {
    const cfg = getAppCfg();
    const taskId = `track-${Date.now()}`;
    return runTrackedIpcTask(taskId, 'DVC 追踪异常', async () => {
      emitProgress({ taskId, label: `正在将 ${filePath} 转交 DVC 计算哈希...`, stage: 'start' });
      const res = await dvcService.trackWithDvc(cwd, filePath, makeOutputEmitter(taskId, '正在执行 dvc add...'), cfg.customDvcPath);
      emitProgress({
        taskId,
        label: res.code === 0 ? `已生成 ${filePath}.dvc 并加入暂存区` : 'DVC 追踪失败',
        stage: res.code === 0 ? 'done' : 'error',
        percent: 100,
        message: res.stderr || res.stdout,
      });
      return res;
    });
  });

  ipcMain.handle('dvc:trackFiles', async (_e, cwd: string, filePaths: string[]) => {
    const cfg = getAppCfg();
    const taskId = `track-batch-${Date.now()}`;
    return runTrackedIpcTask(taskId, '批量 DVC 追踪异常', async () => {
      emitProgress({ taskId, label: `正在将 ${filePaths.length} 个大文件转交 DVC...`, stage: 'start' });
      const res = await dvcService.trackMultipleWithDvc(
        cwd,
        filePaths,
        (filePath, idx, total) => {
          emitProgress({
            taskId,
            label: `正在转交第 ${idx}/${total} 个大文件: ${filePath}`,
            stage: 'progress',
            percent: Math.round(((idx - 1) / Math.max(1, total)) * 100),
          });
        },
        makeOutputEmitter(taskId, '正在执行 dvc add...'),
        cfg.customDvcPath
      );
      emitProgress({
        taskId,
        label: res.code === 0 ? `已将 ${filePaths.length} 个大文件转交 DVC 并加入暂存区` : '批量 DVC 追踪失败',
        stage: res.code === 0 ? 'done' : 'error',
        percent: 100,
        message: res.stderr || res.stdout,
      });
      return res;
    });
  });

  ipcMain.handle('dvc:push', async (_e, cwd: string, targets?: string[]) => {
    const cfg = getAppCfg();
    const taskId = `dvc-push-${Date.now()}`;
    const repoName = path.basename(cwd) || cwd;
    let activeSession: PushSessionDetail | null = null;
    return runTrackedIpcTask(
      taskId,
      'Google Drive 上传异常',
      async () => {
        const [dvcInfo, assets] = await Promise.all([
          dvcService.getDvcInfo(cwd, cfg.customDvcPath),
          dvcService.listDvcAssets(cwd, false, cfg.customDvcPath),
        ]);
        const defaultDvcRemote = dvcInfo.remotes.find((r) => r.isDefault) || dvcInfo.remotes[0];
        const targetAssets = targets && targets.length > 0
          ? assets.filter((a) => targets.includes(a.dvcFilePath))
          : assets;

        const dvcFiles: PushFileDetail[] = targetAssets.map((a) => ({
          dvcFilePath: a.dvcFilePath,
          assetPath: a.assetPath,
          sizeBytes: a.sizeBytes,
          sizeFormatted: a.sizeFormatted,
          md5: a.md5,
          status: 'queued',
        }));

        const session: PushSessionDetail = {
          id: taskId,
          startedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          mode: 'dvc_only',
          status: 'running',
          remoteUrl: defaultDvcRemote?.url,
          gitCommits: [],
          dvcFiles,
          totalBytes: dvcFiles.reduce((sum, f) => sum + f.sizeBytes, 0),
          uploadedBytes: 0,
        };
        activeSession = session;

        emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
        emitProgress({ taskId, label: '正在上传大文件到 Google Drive...', stage: 'start', percent: 5 });

        const res = await dvcService.dvcPushDetailed(cwd, {
          targets,
          customDvcPath: cfg.customDvcPath,
          onOutput: makeOutputEmitter(taskId, '正在上传到 Google Drive...'),
          onFileEvent: (ev) => {
            const item = session.dvcFiles.find((f) => f.dvcFilePath === ev.dvcFilePath);
            if (item) {
              item.status = ev.status;
              if (ev.elapsedMs !== undefined) item.elapsedMs = ev.elapsedMs;
              if (ev.error) item.error = ev.error;
            }
            const completed = session.dvcFiles.filter((f) =>
              f.status === 'pushed' || f.status === 'skipped' || f.status === 'failed'
            );
            session.uploadedBytes = completed
              .filter((f) => f.status === 'pushed' || f.status === 'skipped')
              .reduce((sum, f) => sum + f.sizeBytes, 0);
            const pct = session.dvcFiles.length > 0
              ? Math.round((completed.length / session.dvcFiles.length) * 100)
              : 100;
            emitProgress({
              taskId,
              label: `Google Drive 同步 (${completed.length}/${session.dvcFiles.length}): ${item?.assetPath || ev.dvcFilePath}`,
              stage: 'progress',
              percent: pct,
            });
            emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
          },
        });

        session.status = res.code === 0 ? 'success' : 'error';
        session.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        session.summaryMessage = res.code === 0 ? 'Google Drive 大文件上传完成' : (res.stderr || res.stdout || 'Google Drive 上传失败');
        emitPushDetail({ ...session, dvcFiles: session.dvcFiles.map((f) => ({ ...f })) });
        emitProgress({
          taskId,
          label: res.code === 0 ? 'Google Drive 上传完成' : 'Google Drive 上传失败',
          stage: res.code === 0 ? 'done' : 'error',
          percent: 100,
          message: res.stderr || res.stdout,
        });
        showDesktopNotification(
          res.code === 0 ? `DriveTree · DVC 推送已完成 (${repoName})` : `DriveTree · DVC 推送失败 (${repoName})`,
          session.summaryMessage
        );
        return res;
      },
      (msg) => {
        if (activeSession) {
          activeSession.status = 'error';
          activeSession.finishedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
          activeSession.summaryMessage = msg;
          emitPushDetail({ ...activeSession, dvcFiles: activeSession.dvcFiles.map((f) => ({ ...f })) });
        }
        showDesktopNotification(`DriveTree · DVC 推送异常 (${repoName})`, msg);
      }
    );
  });

  ipcMain.handle('dvc:pull', async (_e, cwd: string, targets?: string[]) => {
    const cfg = getAppCfg();
    const taskId = `dvc-pull-${Date.now()}`;
    const repoName = path.basename(cwd) || cwd;
    return runTrackedIpcTask(
      taskId,
      'Google Drive 下载失败',
      async () => {
        emitProgress({ taskId, label: '正在从 Google Drive 下载大文件...', stage: 'start' });
        const res = await dvcService.dvcPull(cwd, targets, makeOutputEmitter(taskId, '正在从 Google Drive 下载...'), cfg.customDvcPath);
        emitProgress({
          taskId,
          label: res.code === 0 ? 'Google Drive 下载完成' : 'Google Drive 下载失败',
          stage: res.code === 0 ? 'done' : 'error',
          percent: 100,
          message: res.stderr || res.stdout,
        });
        showDesktopNotification(
          res.code === 0 ? `DriveTree · DVC 拉取已完成 (${repoName})` : `DriveTree · DVC 拉取失败 (${repoName})`,
          res.code === 0 ? '已从 Google Drive 下载所选 DVC 大文件。' : (res.stderr || res.stdout || 'DVC 下载失败')
        );
        return res;
      },
      (msg) => showDesktopNotification(`DriveTree · DVC 拉取异常 (${repoName})`, msg)
    );
  });

  ipcMain.handle('dvc:checkout', async (_e, cwd: string) => {
    const cfg = getAppCfg();
    return dvcService.dvcCheckout(cwd, undefined, cfg.customDvcPath);
  });

  ipcMain.handle('dvc:gcWorkspace', async (_e, cwd: string) => {
    const cfg = getAppCfg();
    const taskId = `dvc-gc-${Date.now()}`;
    return runTrackedIpcTask(taskId, '缓存清理失败', async () => {
      emitProgress({ taskId, label: '正在清理本地过期 DVC 缓存...', stage: 'start' });
      const res = await dvcService.dvcGcWorkspace(cwd, makeOutputEmitter(taskId, 'dvc gc -w -f'), cfg.customDvcPath);
      emitProgress({
        taskId,
        label: res.code === 0 ? '缓存清理完成' : '缓存清理失败',
        stage: res.code === 0 ? 'done' : 'error',
        percent: 100,
        message: res.stderr || res.stdout,
      });
      return res;
    });
  });

  ipcMain.handle('dvc:freeLocalAsset', (_e, cwd: string, dvcFilePath: string) =>
    dvcService.freeLocalAssetSpace(cwd, dvcFilePath)
  );

  ipcMain.handle('dvc:getMetaAtCommit', (_e, cwd: string, sha: string, dvcFilePath: string) =>
    dvcService.getDvcMetaAtCommit(cwd, sha, dvcFilePath)
  );

  ipcMain.handle('dvc:listAssets', (_e, cwd: string, checkCloudStatus = false) => {
    const cfg = getAppCfg();
    return dvcService.listDvcAssets(cwd, checkCloudStatus, cfg.customDvcPath);
  });

  ipcMain.handle('app:checkUpdate', () => {
    const appRoot = path.resolve(__dirname, '..');
    return appUpdateService.checkAppUpdate(appRoot);
  });

  ipcMain.handle('app:performUpdate', async () => {
    const appRoot = path.resolve(__dirname, '..');
    const taskId = `app-update-${Date.now()}`;
    emitProgress({ taskId, label: '正在更新 DriveTree 版本...', stage: 'start', percent: 5 });
    try {
      const res = await appUpdateService.performAppUpdate(appRoot, {
        onStage: (label, percent) => {
          emitProgress({ taskId, label, stage: 'progress', percent });
        },
        onOutput: makeOutputEmitter(taskId, 'DriveTree 自更新...'),
      });
      emitProgress({
        taskId,
        label: res.ok ? res.message : (res.error || 'DriveTree 更新失败'),
        stage: res.ok ? 'done' : 'error',
        percent: 100,
        message: res.error || res.message,
      });
      if (res.ok && res.updated) {
        showDesktopNotification('DriveTree · 版本更新完成', `${res.message}，点击弹窗「立即重启」即可生效。`);
      } else if (!res.ok) {
        showDesktopNotification('DriveTree · 版本更新失败', res.error || res.message);
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emitProgress({ taskId, label: 'DriveTree 更新异常', stage: 'error', percent: 100, message: msg });
      showDesktopNotification('DriveTree · 版本更新异常', msg);
      return {
        ok: false,
        updated: false,
        oldSha: '',
        newSha: '',
        installedDeps: false,
        needsRestart: false,
        message: msg,
        error: msg,
      };
    }
  });

  ipcMain.handle('app:relaunch', () => {
    app.relaunch();
    app.exit(0);
  });
}

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.drivetree.app');
  }
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
