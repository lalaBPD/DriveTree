import React, { useCallback, useEffect, useState } from 'react';
import { Cloud, FolderGit2, GitBranch, Plus } from 'lucide-react';
import type {
  AppConfig,
  CommandResult,
  GDriveCloneOptions,
  GDriveRemoteConfig,
  PushSessionDetail,
  RepoSummary,
  RepoTabData,
  TaskProgressEvent,
} from './types/drivetree';
import { TitleBar } from './components/TitleBar';
import { Toolbar } from './components/Toolbar';
import { Sidebar, type WorkspaceView } from './components/Sidebar';
import { CommitGraphView } from './components/CommitGraphView';
import { FileStatusView } from './components/FileStatusView';
import { DvcAssetsView } from './components/DvcAssetsView';
import { StatusBar } from './components/StatusBar';
import {
  AddRepoModal,
  DriveSettingsModal,
  MergeBranchModal,
  NewBranchModal,
  PushDetailsModal,
} from './components/Modals';

export default function App() {
  const [config, setConfig] = useState<AppConfig>({
    openRepos: [],
    activeRepo: null,
    theme: 'dark',
    largeFileThresholdMB: 50,
  });
  const [repoDataMap, setRepoDataMap] = useState<Record<string, RepoTabData>>({});
  const [activeView, setActiveView] = useState<WorkspaceView>('history');
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<TaskProgressEvent | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const [showAddRepo, setShowAddRepo] = useState(false);
  const [showNewBranch, setShowNewBranch] = useState(false);
  const [showMergeBranch, setShowMergeBranch] = useState(false);
  const [showDriveSettings, setShowDriveSettings] = useState(false);
  const [showPushDetails, setShowPushDetails] = useState(false);
  const [pushHistory, setPushHistory] = useState<PushSessionDetail[]>([]);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const loadRepo = useCallback(async (repoPath: string, checkCloudStatus = false) => {
    try {
      const data = await window.drivetree.repo.loadAll(repoPath, checkCloudStatus);
      setRepoDataMap((prev) => ({ ...prev, [repoPath]: data }));
      return data;
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true);
      return null;
    }
  }, [showToast]);

  // Initial config load + task progress listener
  useEffect(() => {
    window.drivetree.config.get().then((cfg) => {
      setConfig(cfg);
      if (cfg.activeRepo) {
        loadRepo(cfg.activeRepo, false);
      }
      for (const r of cfg.openRepos) {
        if (r !== cfg.activeRepo) loadRepo(r, false);
      }
    });

    const unsubProgress = window.drivetree.onTaskProgress((ev) => {
      setProgress((prev) => ({
        ...ev,
        percent: ev.percent ?? (prev && prev.taskId === ev.taskId ? prev.percent : undefined),
      }));
      if (ev.message) {
        setLogs((prev) => [...prev.slice(-200), `[${ev.label}] ${ev.message}`]);
      } else {
        setLogs((prev) => [...prev.slice(-200), `[${ev.stage}] ${ev.label}`]);
      }
    });

    const unsubPush = window.drivetree.onPushDetail((detail) => {
      setPushHistory((prev) => {
        const exists = prev.some((s) => s.id === detail.id);
        if (!exists) {
          setShowPushDetails(true);
          return [detail, ...prev.slice(0, 9)];
        }
        return prev.map((s) => (s.id === detail.id ? detail : s));
      });
    });

    return () => {
      unsubProgress();
      unsubPush();
    };
  }, [loadRepo]);

  const activeRepoPath = config.activeRepo;
  const activeData = activeRepoPath ? repoDataMap[activeRepoPath] : undefined;

  const summaryMap: Record<string, RepoSummary> = {};
  for (const [k, v] of Object.entries(repoDataMap)) {
    summaryMap[k] = v.summary;
  }

  const defaultDriveEntry = (() => {
    const candidates: Array<[string, RepoTabData]> = [];
    if (activeRepoPath && activeData) {
      candidates.push([activeRepoPath, activeData]);
    }
    for (const [p, d] of Object.entries(repoDataMap)) {
      if (p !== activeRepoPath) candidates.push([p, d]);
    }
    for (const [p, d] of candidates) {
      const rem = d.dvcInfo.remotes.find((r) => r.isGDrive && r.folderId);
      if (rem) return { repoPath: p, folderId: rem.folderId };
    }
    return null;
  })();

  async function updateAndSaveConfig(partial: Partial<AppConfig>) {
    const next = await window.drivetree.config.update(partial);
    setConfig(next);
    return next;
  }

  async function openRepoTab(dir: string) {
    const normalized = dir.replace(/[\\/]+$/, '');
    const nextOpen = config.openRepos.includes(normalized)
      ? config.openRepos
      : [...config.openRepos, normalized];
    await updateAndSaveConfig({ openRepos: nextOpen, activeRepo: normalized });
    await loadRepo(normalized, false);
  }

  async function closeRepoTab(dir: string) {
    const nextOpen = config.openRepos.filter((p) => p !== dir);
    const nextActive = config.activeRepo === dir ? nextOpen[0] ?? null : config.activeRepo;
    await updateAndSaveConfig({ openRepos: nextOpen, activeRepo: nextActive });
    if (nextActive && !repoDataMap[nextActive]) {
      await loadRepo(nextActive, false);
    }
  }

  async function runAction(
    fn: () => Promise<CommandResult>,
    successMsg: string,
    refreshAfter = true
  ) {
    if (!activeRepoPath) return;
    setBusy(true);
    try {
      const res = await fn();
      if (res.stdout.trim()) setLogs((p) => [...p.slice(-200), res.stdout.trim()]);
      if (res.stderr.trim()) setLogs((p) => [...p.slice(-200), res.stderr.trim()]);

      if (res.code !== 0) {
        showToast(res.stderr.trim() || res.stdout.trim() || '操作执行失败，请查看右下角日志', true);
      } else {
        showToast(successMsg);
      }
      if (refreshAfter) {
        await loadRepo(activeRepoPath, false);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-theme={config.theme}
      className="h-screen w-screen flex flex-col bg-[var(--dt-bg)] text-[var(--dt-text)] overflow-hidden"
    >
      <TitleBar
        openRepos={config.openRepos}
        activeRepo={activeRepoPath}
        repoSummaries={summaryMap}
        activeDvcInfo={activeData?.dvcInfo ?? null}
        theme={config.theme}
        onSelectRepo={async (p) => {
          await updateAndSaveConfig({ activeRepo: p });
          if (!repoDataMap[p]) await loadRepo(p, false);
        }}
        onCloseRepo={closeRepoTab}
        onOpenRepoModal={() => setShowAddRepo(true)}
        onOpenDriveSettings={() => setShowDriveSettings(true)}
        onToggleTheme={() =>
          updateAndSaveConfig({ theme: config.theme === 'dark' ? 'light' : 'dark' })
        }
      />

      <Toolbar
        disabled={!activeRepoPath || !activeData?.summary.isGitRepo}
        busy={busy}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onPull={(syncDvc, dvcOnly) => {
          if (!activeRepoPath) return;
          if (dvcOnly) {
            runAction(() => window.drivetree.dvc.pull(activeRepoPath), '已从 Google Drive 拉取 DVC 大文件');
          } else {
            runAction(
              () => window.drivetree.git.pull(activeRepoPath, syncDvc),
              syncDvc ? 'Git + Google Drive 拉取完成' : 'Git 拉取完成'
            );
          }
        }}
        onPush={(syncDvc, dvcOnly) => {
          if (!activeRepoPath) return;
          if (dvcOnly) {
            runAction(() => window.drivetree.dvc.push(activeRepoPath), '已上传 DVC 大文件到 Google Drive');
          } else {
            runAction(
              () => window.drivetree.git.push(activeRepoPath, syncDvc),
              syncDvc ? 'Git + Google Drive 推送完成' : 'Git 推送完成'
            );
          }
        }}
        onFetch={() => activeRepoPath && runAction(() => window.drivetree.git.fetch(activeRepoPath), '远端抓取完成')}
        onRefresh={() => activeRepoPath && loadRepo(activeRepoPath, false).then(() => showToast('已刷新仓库状态'))}
        onNewBranch={() => setShowNewBranch(true)}
        onMergeBranch={() => setShowMergeBranch(true)}
        onOpenDriveSettings={() => setShowDriveSettings(true)}
      />

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--dt-surface)]">
        {!activeRepoPath || !activeData ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-5">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center font-bold text-white text-2xl shadow-lg"
              style={{ background: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)' }}
            >
              D
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-[var(--dt-text)]">欢迎使用 DriveTree</h1>
              <p className="text-xs text-[var(--dt-muted)] max-w-md">
                融合 SourceTree 分支图谱与 DVC Google Drive 大文件双轨版本控制。打开一个本地仓库或新建项目即可开始。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setShowAddRepo(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg font-medium shadow-sm cursor-pointer"
                style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
              >
                <Plus className="w-4 h-4" />
                <span>打开 / 新建 / 克隆仓库</span>
              </button>
            </div>
          </div>
        ) : !activeData.summary.isGitRepo ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4 text-xs">
            <FolderGit2 className="w-10 h-10 text-[var(--dt-muted)]" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-[var(--dt-text)]">所选目录尚不是 Git 仓库</div>
              <div className="font-mono text-[var(--dt-muted)]">{activeRepoPath}</div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runAction(
                  () => window.drivetree.repo.initRepo(activeRepoPath, true),
                  '已初始化 Git + DVC 仓库'
                )
              }
              className="px-4 py-2 rounded-md font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
            >
              在此目录初始化 Git + DVC 仓库
            </button>
          </div>
        ) : (
          <>
            <Sidebar
              summary={activeData.summary}
              dvcInfo={activeData.dvcInfo}
              activeView={activeView}
              pendingCount={activeData.status.staged.length + activeData.status.unstaged.length}
              commitsCount={activeData.commits.length}
              assets={activeData.assets}
              onChangeView={setActiveView}
              onSwitchBranch={(branchName) =>
                runAction(
                  () => window.drivetree.git.checkout(activeRepoPath, branchName, true),
                  `已切换到分支 ${branchName} 并同步大文件`
                )
              }
              onOpenDriveSettings={() => setShowDriveSettings(true)}
            />

            <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
              {activeView === 'history' && (
                <CommitGraphView
                  repoPath={activeRepoPath}
                  commits={activeData.commits}
                  searchQuery={searchQuery}
                  onCheckoutCommit={(sha) =>
                    runAction(
                      () => window.drivetree.git.checkout(activeRepoPath, sha, true),
                      `已检出提交 ${sha.slice(0, 7)} 并联动恢复 DVC 资产`
                    )
                  }
                  onPullDvcTarget={(dvcFilePath) =>
                    runAction(
                      () => window.drivetree.dvc.pull(activeRepoPath, [dvcFilePath]),
                      `已从 Google Drive 拉取 ${dvcFilePath}`
                    )
                  }
                />
              )}

              {activeView === 'status' && (
                <FileStatusView
                  repoPath={activeRepoPath}
                  status={activeData.status}
                  thresholdMB={config.largeFileThresholdMB}
                  busy={busy}
                  onStage={(files) =>
                    runAction(() => window.drivetree.git.stage(activeRepoPath, files), '已暂存所选文件')
                  }
                  onUnstage={(files) =>
                    runAction(() => window.drivetree.git.unstage(activeRepoPath, files), '已取消暂存')
                  }
                  onTrackWithDvc={(filePath) =>
                    runAction(
                      () => window.drivetree.dvc.trackFile(activeRepoPath, filePath),
                      `已将 ${filePath} 转交 DVC 追踪并暂存指针`
                    )
                  }
                  onTrackAllLargeWithDvc={(filePaths) =>
                    runAction(
                      () => window.drivetree.dvc.trackFiles(activeRepoPath, filePaths),
                      `已将 ${filePaths.length} 个大文件全部转交 DVC 追踪并暂存指针`
                    )
                  }
                  onCommit={async (msg, autoPush) => {
                    await runAction(() => window.drivetree.git.commit(activeRepoPath, msg), '提交成功');
                    if (autoPush) {
                      const hasRemote =
                        activeData.summary.remotes.length > 0 || activeData.dvcInfo.remotes.length > 0;
                      if (hasRemote) {
                        await runAction(
                          () => window.drivetree.git.push(activeRepoPath, true),
                          '已自动推送到远端与 Google Drive'
                        );
                      }
                    }
                  }}
                />
              )}

              {activeView === 'assets' && (
                <DvcAssetsView
                  repoPath={activeRepoPath}
                  assets={activeData.assets}
                  busy={busy}
                  onRefreshCloudStatus={async () => {
                    setBusy(true);
                    try {
                      await loadRepo(activeRepoPath, true);
                      showToast('已完成云端同步状态校对');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  onPullAll={() =>
                    runAction(() => window.drivetree.dvc.pull(activeRepoPath), '已从 Google Drive 下载全部大文件')
                  }
                  onPullTarget={(dvcFilePath) =>
                    runAction(
                      () => window.drivetree.dvc.pull(activeRepoPath, [dvcFilePath]),
                      `已从 Google Drive 下载 ${dvcFilePath}`
                    )
                  }
                  onFreeLocalSpace={async (dvcFilePath) => {
                    setBusy(true);
                    try {
                      const res = await window.drivetree.dvc.freeLocalAsset(activeRepoPath, dvcFilePath);
                      showToast(res.message, !res.ok);
                      await loadRepo(activeRepoPath, false);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  onGcWorkspace={() =>
                    runAction(() => window.drivetree.dvc.gcWorkspace(activeRepoPath), '已清理过期本地缓存')
                  }
                />
              )}
            </main>
          </>
        )}
      </div>

      <StatusBar
        summary={activeData?.summary ?? null}
        dvcInfo={activeData?.dvcInfo ?? null}
        progress={progress}
        logs={logs}
        latestPushDetail={pushHistory[0] ?? null}
        onOpenPushDetails={() => setShowPushDetails(true)}
        onClearLogs={() => setLogs([])}
      />

      {/* Modals */}
      {showAddRepo && (
        <AddRepoModal
          defaultDriveRepoPath={defaultDriveEntry?.repoPath}
          defaultDriveFolderId={defaultDriveEntry?.folderId}
          onClose={() => setShowAddRepo(false)}
          onOpenExisting={(dir) => openRepoTab(dir)}
          onInitNew={async (dir, withDvc) => {
            setBusy(true);
            try {
              const res = await window.drivetree.repo.initRepo(dir, withDvc);
              if (res.code !== 0) {
                showToast(res.stderr || '初始化失败', true);
              } else {
                showToast('仓库初始化完成');
                await openRepoTab(dir);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              setLogs((prev) => [...prev.slice(-200), `[初始化异常] ${msg}`]);
              showToast(msg, true);
            } finally {
              setBusy(false);
            }
          }}
          onClone={async (url, targetDir, pullDvc) => {
            setBusy(true);
            try {
              const res = await window.drivetree.repo.cloneRepo(url, targetDir, pullDvc);
              if (res.code !== 0) {
                showToast(res.stderr || '克隆失败', true);
              } else {
                showToast('克隆完成');
                await openRepoTab(targetDir);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              setLogs((prev) => [...prev.slice(-200), `[克隆异常] ${msg}`]);
              showToast(msg, true);
            } finally {
              setBusy(false);
            }
          }}
          onCloneFromGDrive={async (options: GDriveCloneOptions) => {
            setBusy(true);
            try {
              const res = await window.drivetree.repo.cloneFromGDrive(options);
              if (res.code !== 0) {
                showToast(res.stderr || '从 Google Drive 克隆失败', true);
              } else {
                showToast('已从 Google Drive 克隆并同步完成');
                await openRepoTab(options.targetDir);
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              setLogs((prev) => [...prev.slice(-200), `[Google Drive 克隆异常] ${msg}`]);
              showToast(msg, true);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {showNewBranch && activeRepoPath && (
        <NewBranchModal
          onClose={() => setShowNewBranch(false)}
          onCreate={(name) =>
            runAction(() => window.drivetree.git.createBranch(activeRepoPath, name), `已创建并切换到 ${name}`)
          }
        />
      )}

      {showMergeBranch && activeRepoPath && activeData && (
        <MergeBranchModal
          currentBranch={activeData.summary.currentBranch}
          branches={activeData.summary.branches}
          onClose={() => setShowMergeBranch(false)}
          onMerge={(src) =>
            runAction(() => window.drivetree.git.mergeBranch(activeRepoPath, src), `已合并 ${src}`)
          }
        />
      )}

      {showDriveSettings && activeRepoPath && activeData && (
        <DriveSettingsModal
          summary={activeData.summary}
          dvcInfo={activeData.dvcInfo}
          thresholdMB={config.largeFileThresholdMB}
          onClose={() => setShowDriveSettings(false)}
          onInstallHooks={() =>
            runAction(
              () => window.drivetree.dvc.init(activeRepoPath),
              '已初始化 DVC 并安装 Git 联动钩子'
            )
          }
          onSave={async (payload) => {
            setBusy(true);
            try {
              await updateAndSaveConfig({ largeFileThresholdMB: payload.thresholdMB });
              if (payload.originUrl) {
                const orgRes = await window.drivetree.repo.setOriginRemote(activeRepoPath, payload.originUrl);
                if (orgRes.code !== 0) {
                  if (orgRes.stderr.trim()) setLogs((p) => [...p.slice(-200), orgRes.stderr.trim()]);
                  showToast(orgRes.stderr || '设置 origin 失败', true);
                  return false;
                }
              }
              if (payload.gdriveConfig) {
                const cfg: GDriveRemoteConfig = payload.gdriveConfig;
                const dvcRes = await window.drivetree.dvc.configureGDrive(activeRepoPath, cfg);
                if (dvcRes.stdout.trim()) setLogs((p) => [...p.slice(-200), dvcRes.stdout.trim()]);
                if (dvcRes.stderr.trim()) setLogs((p) => [...p.slice(-200), dvcRes.stderr.trim()]);
                if (dvcRes.code !== 0) {
                  showToast(dvcRes.stderr || '配置 Google Drive 远端失败', true);
                  return false;
                }
              }
              await loadRepo(activeRepoPath, false);
              showToast(payload.gdriveConfig ? 'Google Drive 远端配置已保存并绑定' : '配置已保存');
              return true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              setLogs((p) => [...p.slice(-200), msg]);
              showToast(msg, true);
              return false;
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {showPushDetails && (
        <PushDetailsModal
          sessions={pushHistory}
          onClose={() => setShowPushDetails(false)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div
          className="fixed bottom-11 right-4 px-3.5 py-2 rounded-lg shadow-xl border text-xs font-medium z-50 flex items-center gap-2"
          style={{
            backgroundColor: toast.isError ? 'var(--dt-danger)' : 'var(--dt-elevated)',
            color: toast.isError ? '#ffffff' : 'var(--dt-text)',
            borderColor: toast.isError ? 'var(--dt-danger)' : 'var(--dt-border)',
          }}
        >
          {!toast.isError && (
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--dt-drive)' }} />
          )}
          {toast.isError ? <GitBranch className="w-3.5 h-3.5" /> : <Cloud className="w-3.5 h-3.5 hidden" />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
