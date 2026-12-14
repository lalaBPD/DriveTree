import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Minus, Package, Plus, Search } from 'lucide-react';
import type { GitStatusResult, WorkingFileItem } from '../types/drivetree';
import { DiffViewer } from './DiffViewer';

interface FileStatusViewProps {
  repoPath: string;
  status: GitStatusResult;
  thresholdMB: number;
  busy: boolean;
  onStage: (files: string[]) => void;
  onUnstage: (files: string[]) => void;
  onTrackWithDvc: (filePath: string) => void;
  onTrackAllLargeWithDvc: (filePaths: string[]) => void;
  onCommit: (message: string, autoPush: boolean) => void;
}

const PAGE_SIZE = 200;

export const FileStatusView: React.FC<FileStatusViewProps> = ({
  repoPath,
  status,
  thresholdMB,
  busy,
  onStage,
  onUnstage,
  onTrackWithDvc,
  onTrackAllLargeWithDvc,
  onCommit,
}) => {
  const [message, setMessage] = useState('');
  const [autoPush, setAutoPush] = useState(true);
  const [selectedItem, setSelectedItem] = useState<{ item: WorkingFileItem; staged: boolean } | null>(null);
  const [diffText, setDiffText] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [onlyLarge, setOnlyLarge] = useState(false);
  const [unstagedLimit, setUnstagedLimit] = useState(PAGE_SIZE);
  const [stagedLimit, setStagedLimit] = useState(PAGE_SIZE);

  const largeFiles = useMemo(() => status.unstaged.filter((f) => f.isLarge), [status.unstaged]);

  // Sort large files to the very top, then apply search/filter
  const filteredUnstaged = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const sorted = [...status.unstaged].sort((a, b) => Number(b.isLarge) - Number(a.isLarge));
    return sorted.filter((f) => {
      if (onlyLarge && !f.isLarge) return false;
      if (q && !f.path.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [status.unstaged, filterQuery, onlyLarge]);

  const visibleUnstaged = useMemo(
    () => filteredUnstaged.slice(0, unstagedLimit),
    [filteredUnstaged, unstagedLimit]
  );

  const visibleStaged = useMemo(
    () => status.staged.slice(0, stagedLimit),
    [status.staged, stagedLimit]
  );

  useEffect(() => {
    setUnstagedLimit(PAGE_SIZE);
    setStagedLimit(PAGE_SIZE);
  }, [repoPath, filterQuery, onlyLarge]);

  useEffect(() => {
    if (largeFiles.length === 0 && onlyLarge) {
      setOnlyLarge(false);
    }
  }, [largeFiles.length, onlyLarge]);

  useEffect(() => {
    let cancelled = false;
    async function loadDiff() {
      if (!selectedItem) {
        setDiffText('');
        return;
      }
      try {
        const diff = await window.drivetree.git.getWorkingDiff(
          repoPath,
          selectedItem.item.path,
          selectedItem.staged
        );
        if (!cancelled) setDiffText(diff);
      } catch (err) {
        if (!cancelled) setDiffText(err instanceof Error ? err.message : String(err));
      }
    }
    loadDiff();
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedItem]);

  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden text-xs">
      {/* Left: Unstaged & Staged Lists */}
      <div className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-[var(--dt-border)] flex flex-col min-h-0 overflow-hidden">
        {largeFiles.length > 0 && (
          <div
            className="m-3 mb-0 p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 shrink-0"
            style={{ backgroundColor: 'var(--dt-warn-bg)', borderColor: 'var(--dt-warn)' }}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--dt-warn)' }} />
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold" style={{ color: 'var(--dt-warn)' }}>
                  检测到 {largeFiles.length} 个超过 {thresholdMB} MB 的大文件（已置顶）
                </div>
                <div className="text-[var(--dt-text)] opacity-90">
                  建议先转交 DVC 追踪存至 Google Drive，避免拖慢或撑爆 Git 仓库。
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => onTrackAllLargeWithDvc(largeFiles.map((f) => f.path))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium text-white cursor-pointer disabled:opacity-45 shrink-0 shadow-sm"
              style={{ backgroundColor: 'var(--dt-dvc)' }}
            >
              <Package className="w-3.5 h-3.5" />
              <span>一键全部转交 DVC 追踪 ({largeFiles.length})</span>
            </button>
          </div>
        )}

        {/* Unstaged Header + Filter */}
        <div className="p-3 pb-1.5 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--dt-text)]">
              未暂存的变更 ({status.unstaged.length})
            </span>
            <button
              type="button"
              disabled={busy || status.unstaged.filter((f) => !f.isLarge).length === 0}
              onClick={() => onStage(status.unstaged.filter((f) => !f.isLarge).map((f) => f.path))}
              className="px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] disabled:opacity-45 cursor-pointer"
            >
              暂存全部普通文件
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--dt-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="筛选未暂存文件名..."
                className="w-full pl-8 pr-2.5 py-1 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] text-[var(--dt-text)] placeholder:text-[var(--dt-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--dt-accent)] text-xs"
              />
            </div>
            {largeFiles.length > 0 && (
              <button
                type="button"
                onClick={() => setOnlyLarge((v) => !v)}
                className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer shrink-0 transition ${
                  onlyLarge
                    ? 'border-transparent text-white'
                    : 'border-[var(--dt-border)] bg-[var(--dt-elevated)] text-[var(--dt-text)] hover:bg-[var(--dt-hover)]'
                }`}
                style={onlyLarge ? { backgroundColor: 'var(--dt-warn)' } : undefined}
              >
                仅看大文件 ({largeFiles.length})
              </button>
            )}
          </div>
        </div>

        <div className="px-3 space-y-1.5 overflow-y-auto dt-scroll flex-1 min-h-[120px]">
          {filteredUnstaged.length === 0 ? (
            <div className="p-3 text-center text-[var(--dt-muted)] border border-dashed border-[var(--dt-border)] rounded-md">
              {status.unstaged.length === 0 ? '工作区干净，暂无未暂存变更' : '没有匹配筛选条件的文件'}
            </div>
          ) : (
            <>
              {visibleUnstaged.map((f) => {
                const active = selectedItem?.item.path === f.path && !selectedItem.staged;
                return (
                  <div
                    key={`u-${f.path}`}
                    onClick={() => setSelectedItem({ item: f, staged: false })}
                    className={`p-2 rounded-md border border-[var(--dt-border)] flex flex-wrap items-center justify-between gap-2 cursor-pointer transition ${
                      active ? 'bg-[var(--dt-selected)]' : 'bg-[var(--dt-sidebar)] hover:bg-[var(--dt-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="font-mono font-bold text-amber-400 shrink-0">{f.statusLabel}</span>
                      <span className="font-mono text-[var(--dt-text)] truncate">{f.path}</span>
                      <span className="font-mono text-[var(--dt-muted)] shrink-0">{f.sizeFormatted}</span>
                      {f.isLarge && (
                        <span
                          className="px-1.5 py-0.5 rounded font-medium text-[11px] shrink-0"
                          style={{ backgroundColor: 'var(--dt-warn-bg)', color: 'var(--dt-warn)' }}
                        >
                          大文件
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {f.isLarge && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onTrackWithDvc(f.path)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium text-white cursor-pointer disabled:opacity-45"
                          style={{ backgroundColor: 'var(--dt-dvc)' }}
                        >
                          <Package className="w-3.5 h-3.5" />
                          <span>一键转交 DVC 追踪</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onStage([f.path])}
                        title={f.isLarge ? '仍强制按 Git 文件暂存（不推荐）' : '暂存此文件'}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] cursor-pointer disabled:opacity-45"
                      >
                        <Plus className="w-3 h-3" />
                        <span>暂存</span>
                      </button>
                    </div>
                  </div>
                );
              })}

              {filteredUnstaged.length > visibleUnstaged.length && (
                <button
                  type="button"
                  onClick={() => setUnstagedLimit((n) => n + PAGE_SIZE)}
                  className="w-full py-1.5 rounded-md border border-dashed border-[var(--dt-border)] text-[var(--dt-muted)] hover:text-[var(--dt-text)] hover:bg-[var(--dt-hover)] cursor-pointer"
                >
                  显示更多（当前已展示 {visibleUnstaged.length} / {filteredUnstaged.length}）
                </button>
              )}
            </>
          )}
        </div>

        {/* Staged */}
        <div className="p-3 pb-1.5 pt-3 flex items-center justify-between border-t border-[var(--dt-border)] mt-2 shrink-0">
          <span className="font-semibold text-[var(--dt-text)]">已暂存待提交 ({status.staged.length})</span>
          <button
            type="button"
            disabled={busy || status.staged.length === 0}
            onClick={() => onUnstage(status.staged.map((f) => f.path))}
            className="px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] disabled:opacity-45 cursor-pointer"
          >
            全部取消暂存
          </button>
        </div>

        <div className="px-3 pb-3 space-y-1.5 overflow-y-auto dt-scroll flex-1 min-h-[120px]">
          {status.staged.length === 0 ? (
            <div className="p-3 text-center text-[var(--dt-muted)] border border-dashed border-[var(--dt-border)] rounded-md">
              暂无已暂存文件
            </div>
          ) : (
            <>
              {visibleStaged.map((f) => {
                const active = selectedItem?.item.path === f.path && selectedItem.staged;
                return (
                  <div
                    key={`s-${f.path}`}
                    onClick={() => setSelectedItem({ item: f, staged: true })}
                    className={`p-2 rounded-md border border-[var(--dt-border)] flex items-center justify-between gap-2 cursor-pointer transition ${
                      active ? 'bg-[var(--dt-selected)]' : 'bg-[var(--dt-sidebar)] hover:bg-[var(--dt-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-emerald-400 shrink-0">
                        {f.isDvcPointer ? 'DVC' : f.statusLabel}
                      </span>
                      <span className="font-mono text-[var(--dt-text)] truncate">{f.path}</span>
                      <span className="font-mono text-[var(--dt-muted)] shrink-0">{f.sizeFormatted}</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUnstage([f.path]);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] cursor-pointer disabled:opacity-45 shrink-0"
                    >
                      <Minus className="w-3 h-3" />
                      <span>取消</span>
                    </button>
                  </div>
                );
              })}

              {status.staged.length > visibleStaged.length && (
                <button
                  type="button"
                  onClick={() => setStagedLimit((n) => n + PAGE_SIZE)}
                  className="w-full py-1.5 rounded-md border border-dashed border-[var(--dt-border)] text-[var(--dt-muted)] hover:text-[var(--dt-text)] hover:bg-[var(--dt-hover)] cursor-pointer"
                >
                  显示更多已暂存文件（{visibleStaged.length} / {status.staged.length}）
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right: Diff Preview + Commit Box */}
      <div className="lg:col-span-6 flex flex-col min-h-0 overflow-hidden bg-[var(--dt-sidebar)]">
        {/* Top Diff */}
        <div className="flex-1 min-h-[180px] flex flex-col border-b border-[var(--dt-border)] bg-[var(--dt-surface)] overflow-hidden">
          <div className="px-3 py-2 border-b border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono font-medium text-[var(--dt-text)] shrink-0">
            {selectedItem ? `文件预览: ${selectedItem.item.path}` : '点击左侧文件预览差异'}
          </div>
          <div className="flex-1 overflow-auto dt-scroll p-3">
            <DiffViewer diffText={diffText || '选择左侧任意变更文件即可预览实时 Diff'} />
          </div>
        </div>

        {/* Bottom Commit Box */}
        <div className="p-4 space-y-3 shrink-0">
          <div className="font-semibold text-sm text-[var(--dt-text)]">提交变更 (Commit)</div>
          <textarea
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="输入提交说明，例如：feat: 更新训练数据集 v2 与模型权重指针"
            className="w-full p-2.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] text-[var(--dt-text)] placeholder:text-[var(--dt-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--dt-accent)] text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-[var(--dt-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={autoPush}
                onChange={(e) => setAutoPush(e.target.checked)}
                className="accent-blue-500"
              />
              <span>提交后立即推送 (Git + Google Drive)</span>
            </label>

            <button
              type="button"
              disabled={busy || status.staged.length === 0 || !message.trim()}
              onClick={() => {
                const msg = message.trim();
                if (!msg) return;
                setMessage('');
                onCommit(msg, autoPush);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md font-medium shadow-sm disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
            >
              <Check className="w-3.5 h-3.5" />
              <span>提交 ({status.staged.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
