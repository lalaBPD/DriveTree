import React, { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  CloudCog,
  GitBranchPlus,
  GitMerge,
  RefreshCw,
  Search,
} from 'lucide-react';

interface ToolbarProps {
  disabled: boolean;
  busy: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onPull: (syncDvc: boolean, dvcOnly?: boolean) => void;
  onPush: (syncDvc: boolean, dvcOnly?: boolean) => void;
  onFetch: () => void;
  onRefresh: () => void;
  onNewBranch: () => void;
  onMergeBranch: () => void;
  onOpenDriveSettings: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  disabled,
  busy,
  searchQuery,
  onSearchChange,
  onPull,
  onPush,
  onFetch,
  onRefresh,
  onNewBranch,
  onMergeBranch,
  onOpenDriveSettings,
}) => {
  const [pullMenuOpen, setPullMenuOpen] = useState(false);
  const [pushMenuOpen, setPushMenuOpen] = useState(false);

  return (
    <div className="bg-[var(--dt-surface)] border-b border-[var(--dt-border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Pull Split Button */}
        <div className="relative flex items-center">
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => onPull(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-l-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            <span>拉取 (Git+DVC)</span>
          </button>
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => {
              setPullMenuOpen((v) => !v);
              setPushMenuOpen(false);
            }}
            className="px-1.5 py-1.5 rounded-r-md border border-l-0 border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-muted)] disabled:opacity-45 cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {pullMenuOpen && (
            <div
              onMouseLeave={() => setPullMenuOpen(false)}
              className="absolute left-0 top-full mt-1 w-44 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-surface)] shadow-xl z-40 py-1"
            >
              <button
                type="button"
                onClick={() => {
                  setPullMenuOpen(false);
                  onPull(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--dt-hover)] text-[var(--dt-text)]"
              >
                仅拉取 Git 代码与指针
              </button>
              <button
                type="button"
                onClick={() => {
                  setPullMenuOpen(false);
                  onPull(true, true);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--dt-hover)] text-[var(--dt-text)]"
              >
                仅从 Google Drive 拉取大文件
              </button>
            </div>
          )}
        </div>

        {/* Push Split Button */}
        <div className="relative flex items-center">
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => onPush(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-l-md font-medium shadow-sm disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
          >
            <ArrowUpFromLine className="w-3.5 h-3.5" />
            <span>推送 (Git+DVC)</span>
          </button>
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => {
              setPushMenuOpen((v) => !v);
              setPullMenuOpen(false);
            }}
            className="px-1.5 py-1.5 rounded-r-md border-l border-white/20 disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {pushMenuOpen && (
            <div
              onMouseLeave={() => setPushMenuOpen(false)}
              className="absolute left-0 top-full mt-1 w-44 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-surface)] shadow-xl z-40 py-1"
            >
              <button
                type="button"
                onClick={() => {
                  setPushMenuOpen(false);
                  onPush(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--dt-hover)] text-[var(--dt-text)]"
              >
                仅推送 Git 代码与指针
              </button>
              <button
                type="button"
                onClick={() => {
                  setPushMenuOpen(false);
                  onPush(true, true);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--dt-hover)] text-[var(--dt-text)]"
              >
                仅上传 DVC 大文件到 Drive
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={disabled || busy}
          onClick={onFetch}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>抓取</span>
        </button>

        <div className="h-5 w-px mx-1 bg-[var(--dt-border)] hidden sm:block" />

        <button
          type="button"
          disabled={disabled || busy}
          onClick={onNewBranch}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
        >
          <GitBranchPlus className="w-3.5 h-3.5" />
          <span>新建分支</span>
        </button>

        <button
          type="button"
          disabled={disabled || busy}
          onClick={onMergeBranch}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
        >
          <GitMerge className="w-3.5 h-3.5" />
          <span>合并</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={onOpenDriveSettings}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
        >
          <CloudCog className="w-3.5 h-3.5" />
          <span>Google Drive 设置</span>
        </button>

        <button
          type="button"
          disabled={disabled || busy}
          onClick={onRefresh}
          title="刷新当前仓库状态"
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-muted)] hover:text-[var(--dt-text)] disabled:opacity-45 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Commit Search */}
      <div className="relative min-w-[200px] w-full sm:w-64">
        <Search className="w-3.5 h-3.5 text-[var(--dt-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          disabled={disabled}
          placeholder="搜索提交说明、作者或 SHA..."
          className="w-full pl-8 pr-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] text-[var(--dt-text)] placeholder:text-[var(--dt-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--dt-accent)] text-xs disabled:opacity-45"
        />
      </div>
    </div>
  );
};
