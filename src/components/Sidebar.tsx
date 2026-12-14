import React from 'react';
import { Check, Cloud, FileDiff, FolderGit2, GitBranch, HardDrive, History, Package, Tag } from 'lucide-react';
import type { DvcAssetItem, DvcInfo, RepoSummary } from '../types/drivetree';

export type WorkspaceView = 'status' | 'history' | 'assets';

interface SidebarProps {
  summary: RepoSummary;
  dvcInfo: DvcInfo;
  activeView: WorkspaceView;
  pendingCount: number;
  commitsCount: number;
  assets: DvcAssetItem[];
  onChangeView: (view: WorkspaceView) => void;
  onSwitchBranch: (branchName: string) => void;
  onOpenDriveSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  summary,
  dvcInfo,
  activeView,
  pendingCount,
  commitsCount,
  assets,
  onChangeView,
  onSwitchBranch,
  onOpenDriveSettings,
}) => {
  const gdriveRemote = dvcInfo.remotes.find((r) => r.isGDrive);
  const totalBytes = assets.reduce((acc, a) => acc + (a.sizeBytes || 0), 0);
  const cachedCount = assets.filter((a) => a.inLocalCache || a.inWorkingTree).length;

  function formatTotal(bytes: number) {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  return (
    <aside className="w-60 shrink-0 border-r border-[var(--dt-border)] bg-[var(--dt-sidebar)] flex flex-col justify-between overflow-y-auto dt-scroll p-2.5 text-xs">
      <div className="space-y-4">
        {/* Workspace Views */}
        <div>
          <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--dt-muted)]">
            工作区视图
          </div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => onChangeView('status')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-left cursor-pointer transition ${
                activeView === 'status'
                  ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] font-medium'
                  : 'text-[var(--dt-text)] hover:bg-[var(--dt-hover)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <FileDiff className="w-3.5 h-3.5 text-[var(--dt-muted)]" />
                <span>文件状态</span>
              </span>
              <span className="px-1.5 py-0.5 rounded-full text-[11px] font-mono bg-[var(--dt-elevated)] text-[var(--dt-text)]">
                {pendingCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onChangeView('history')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-left cursor-pointer transition ${
                activeView === 'history'
                  ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] font-medium'
                  : 'text-[var(--dt-text)] hover:bg-[var(--dt-hover)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-[var(--dt-muted)]" />
                <span>提交历史 (Graph)</span>
              </span>
              <span className="px-1.5 py-0.5 rounded-full text-[11px] font-mono bg-[var(--dt-elevated)] text-[var(--dt-muted)]">
                {commitsCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onChangeView('assets')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-left cursor-pointer transition ${
                activeView === 'assets'
                  ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] font-medium'
                  : 'text-[var(--dt-text)] hover:bg-[var(--dt-hover)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <Package className="w-3.5 h-3.5" style={{ color: 'var(--dt-dvc)' }} />
                <span>DVC 大文件资产</span>
              </span>
              <span
                className="px-1.5 py-0.5 rounded-full text-[11px] font-mono"
                style={{ backgroundColor: 'var(--dt-dvc-bg)', color: 'var(--dt-dvc)' }}
              >
                {assets.length}
              </span>
            </button>
          </div>
        </div>

        {/* Local Branches */}
        <div>
          <div className="px-2 pb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dt-muted)]">
              本地分支
            </span>
            <span className="text-[11px] text-[var(--dt-muted)]">双击切换</span>
          </div>
          <div className="space-y-0.5">
            {summary.branches.length === 0 ? (
              <div className="px-2.5 py-1 text-[var(--dt-muted)]">尚无提交分支</div>
            ) : (
              summary.branches.map((b) => (
                <button
                  key={b.name}
                  type="button"
                  onDoubleClick={() => {
                    if (!b.isCurrent) onSwitchBranch(b.name);
                  }}
                  title={b.isCurrent ? '当前分支' : '双击切换到此分支并联动更新 DVC 文件'}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-left cursor-pointer transition ${
                    b.isCurrent
                      ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] font-medium'
                      : 'text-[var(--dt-text)] hover:bg-[var(--dt-hover)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    {b.isCurrent ? (
                      <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--dt-accent)' }} />
                    ) : (
                      <GitBranch className="w-3.5 h-3.5 shrink-0 text-[var(--dt-muted)]" />
                    )}
                    <span className="truncate font-mono">{b.name}</span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[11px]">
                    {b.ahead > 0 && <span style={{ color: 'var(--dt-accent)' }}>↑{b.ahead}</span>}
                    {b.behind > 0 && <span style={{ color: 'var(--dt-warn)' }}>↓{b.behind}</span>}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Dual-track Remotes */}
        <div>
          <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--dt-muted)]">
            远端存储 (双轨)
          </div>
          <div className="space-y-1">
            {summary.remotes.length > 0 ? (
              summary.remotes.map((r) => (
                <div
                  key={`git-${r.name}`}
                  title={r.url}
                  className="px-2.5 py-1.5 rounded-md bg-[var(--dt-elevated)] flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-1.5 text-[var(--dt-text)] min-w-0">
                    <FolderGit2 className="w-3.5 h-3.5 shrink-0 text-[var(--dt-muted)]" />
                    <span className="truncate font-mono">{r.name}</span>
                  </span>
                  <span className="text-[11px] font-mono text-[var(--dt-muted)] shrink-0">Git 指针</span>
                </div>
              ))
            ) : gdriveRemote ? (
              <div
                title={`${gdriveRemote.url}/_git/repo.bundle`}
                className="px-2.5 py-1.5 rounded-md bg-[var(--dt-elevated)] flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-1.5 text-[var(--dt-text)] min-w-0">
                  <Cloud className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--dt-drive)' }} />
                  <span className="truncate">纯 Google Drive</span>
                </span>
                <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--dt-drive)' }}>
                  Git+DVC 托管
                </span>
              </div>
            ) : (
              <div className="px-2.5 py-1.5 rounded-md border border-dashed border-[var(--dt-border)] text-[var(--dt-muted)]">
                未绑定 Git 远端 (仅本地)
              </div>
            )}

            {dvcInfo.remotes.map((r) => (
              <button
                key={`dvc-${r.name}`}
                type="button"
                onClick={onOpenDriveSettings}
                title={r.url}
                className="w-full px-2.5 py-1.5 rounded-md bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-1.5 text-[var(--dt-text)] min-w-0">
                  <Cloud className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--dt-drive)' }} />
                  <span className="truncate font-mono">{r.name}</span>
                </span>
                <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--dt-drive)' }}>
                  {r.isGDrive ? 'Drive 大文件' : 'DVC 远端'}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Tags */}
        {summary.tags.length > 0 && (
          <div>
            <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--dt-muted)]">
              版本标签 (Tags)
            </div>
            <div className="space-y-0.5 max-h-28 overflow-y-auto dt-scroll">
              {summary.tags.map((t) => (
                <div
                  key={t}
                  className="px-2.5 py-1 rounded-md text-[var(--dt-muted)] flex items-center gap-1.5 font-mono"
                >
                  <Tag className="w-3 h-3 shrink-0" />
                  <span className="truncate">{t}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Drive & DVC Summary Card */}
      <div
        onClick={onOpenDriveSettings}
        className="mt-4 p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] space-y-1.5 cursor-pointer transition"
      >
        <div className="flex items-center justify-between">
          <span className="font-medium text-[var(--dt-text)] flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5" style={{ color: gdriveRemote ? 'var(--dt-drive)' : 'var(--dt-warn)' }} />
            <span>DVC 资产概览</span>
          </span>
          <span className="font-mono text-[11px]" style={{ color: dvcInfo.hooksInstalled ? 'var(--dt-drive)' : 'var(--dt-muted)' }}>
            {dvcInfo.hooksInstalled ? '钩子已就绪' : '钩子未装'}
          </span>
        </div>
        <div className="text-[var(--dt-muted)] font-mono text-[11px]">
          受管体积: {formatTotal(totalBytes)} · 本地缓存 {cachedCount}/{assets.length}
        </div>
        <div className="text-[11px] truncate" style={{ color: gdriveRemote ? 'var(--dt-drive)' : 'var(--dt-warn)' }}>
          {gdriveRemote
            ? `Folder: ${gdriveRemote.folderId}${gdriveRemote.subpath ? `/${gdriveRemote.subpath}` : ''}`
            : '点击配置 Google Drive 远端'}
        </div>
      </div>
    </aside>
  );
};
