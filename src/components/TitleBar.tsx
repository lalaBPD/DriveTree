import React from 'react';
import { ArrowDownCircle, Cloud, Minus, Moon, Plus, Square, Sun, X } from 'lucide-react';
import type { DvcInfo, RepoSummary, ThemeMode } from '../types/drivetree';

interface TitleBarProps {
  openRepos: string[];
  activeRepo: string | null;
  repoSummaries: Record<string, RepoSummary>;
  activeDvcInfo: DvcInfo | null;
  theme: ThemeMode;
  updateBehindCount: number;
  onSelectRepo: (repoPath: string) => void;
  onCloseRepo: (repoPath: string) => void;
  onOpenRepoModal: () => void;
  onOpenDriveSettings: () => void;
  onOpenAppUpdate: () => void;
  onToggleTheme: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  openRepos,
  activeRepo,
  repoSummaries,
  activeDvcInfo,
  theme,
  updateBehindCount,
  onSelectRepo,
  onCloseRepo,
  onOpenRepoModal,
  onOpenDriveSettings,
  onOpenAppUpdate,
  onToggleTheme,
}) => {
  const gdriveRemote = activeDvcInfo?.remotes.find((r) => r.isGDrive);

  return (
    <header className="app-drag flex items-center justify-between gap-2 px-3 pt-2 pb-0 border-b border-[var(--dt-border)] bg-[var(--dt-sidebar)] shrink-0">
      <div className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto dt-scroll">
        {/* App Brand */}
        <div className="flex items-center gap-2 pr-2 pb-2 shrink-0">
          <div
            className="w-6 h-6 rounded-md flex items-center justify-center font-bold text-white text-xs shadow-sm"
            style={{ background: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)' }}
          >
            D
          </div>
          <span className="font-semibold text-sm tracking-tight text-[var(--dt-text)]">DriveTree</span>
        </div>

        {/* Multi-Repo Tabs */}
        <div className="app-no-drag flex items-end gap-1 min-w-0">
          {openRepos.map((repoPath) => {
            const isActive = repoPath === activeRepo;
            const summary = repoSummaries[repoPath];
            const name = summary?.name || repoPath.split(/[\\/]/).filter(Boolean).pop() || repoPath;
            const branch = summary?.currentBranch;

            return (
              <div
                key={repoPath}
                onClick={() => onSelectRepo(repoPath)}
                title={repoPath}
                className={`group px-3 py-1.5 rounded-t-lg border text-xs flex items-center gap-2 shrink-0 cursor-pointer transition ${
                  isActive
                    ? 'border-[var(--dt-border)] border-b-0 bg-[var(--dt-surface)] text-[var(--dt-text)] font-medium'
                    : 'border-transparent text-[var(--dt-muted)] hover:bg-[var(--dt-hover)]'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isActive ? 'var(--dt-drive)' : 'var(--dt-muted)' }}
                />
                <span className="max-w-[140px] truncate">{name}</span>
                {branch && <span className="font-mono opacity-70 text-[11px]">({branch})</span>}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseRepo(repoPath);
                  }}
                  title="关闭标签页"
                  className="opacity-50 group-hover:opacity-100 hover:text-[var(--dt-danger)] rounded p-0.5 transition"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenRepoModal}
          title="打开、克隆或新建仓库"
          className="app-no-drag mb-1.5 ml-1 w-7 h-7 rounded-md flex items-center justify-center text-[var(--dt-muted)] hover:bg-[var(--dt-hover)] hover:text-[var(--dt-text)] border border-transparent hover:border-[var(--dt-border)] shrink-0 transition"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Right controls */}
      <div className="app-no-drag flex items-center gap-2 pb-2 shrink-0">
        {activeRepo && (
          <button
            type="button"
            onClick={onOpenDriveSettings}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-xs transition cursor-pointer"
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: gdriveRemote ? 'var(--dt-drive)' : 'var(--dt-warn)' }}
            />
            <Cloud className="w-3.5 h-3.5 text-[var(--dt-muted)]" />
            <span className="text-[var(--dt-text)] font-medium">
              {gdriveRemote ? 'Google Drive 已绑定' : '未绑定 Google Drive'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenAppUpdate}
          title="检查或拉取 DriveTree 最新 Git 版本"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] text-xs font-medium transition cursor-pointer"
        >
          {updateBehindCount > 0 ? (
            <>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--dt-drive)' }} />
              <ArrowDownCircle className="w-3.5 h-3.5" style={{ color: 'var(--dt-drive)' }} />
              <span style={{ color: 'var(--dt-drive)' }}>发现更新 ({updateBehindCount})</span>
            </>
          ) : (
            <>
              <ArrowDownCircle className="w-3.5 h-3.5 text-[var(--dt-muted)]" />
              <span>版本更新</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] text-xs font-medium transition cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-600" />}
          <span>{theme === 'dark' ? '切换浅色' : '切换深色'}</span>
        </button>

        {/* Native Window Controls */}
        <div className="flex items-center gap-0.5 pl-2 border-l border-[var(--dt-border)] text-[var(--dt-muted)]">
          <button
            type="button"
            onClick={() => window.drivetree.windowControls.minimize()}
            title="最小化"
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-[var(--dt-hover)] hover:text-[var(--dt-text)]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.drivetree.windowControls.toggleMaximize()}
            title="最大化 / 还原"
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-[var(--dt-hover)] hover:text-[var(--dt-text)]"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => window.drivetree.windowControls.close()}
            title="关闭"
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-red-500/20 hover:text-red-400"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
