import React, { useEffect, useMemo, useState } from 'react';
import { Cloud, CloudDownload, FileCode2, HardDrive, Package, RotateCcw, Search } from 'lucide-react';
import type { CommitFileItem, CommitRecord, DvcFileMeta } from '../types/drivetree';
import { computeGraphLayout } from '../utils/graphLayout';
import { DiffViewer } from './DiffViewer';

interface CommitGraphViewProps {
  repoPath: string;
  commits: CommitRecord[];
  searchQuery: string;
  onCheckoutCommit: (sha: string) => void;
  onPullDvcTarget: (dvcFilePath: string) => void;
}

const ROW_HEIGHT = 42;
const LANE_WIDTH = 16;
const PAD_LEFT = 14;
const FILES_PAGE_SIZE = 200;

export const CommitGraphView: React.FC<CommitGraphViewProps> = ({
  repoPath,
  commits,
  searchQuery,
  onCheckoutCommit,
  onPullDvcTarget,
}) => {
  const [selectedSha, setSelectedSha] = useState<string | null>(commits[0]?.sha ?? null);
  const [selectedFile, setSelectedFile] = useState<CommitFileItem | null>(commits[0]?.files[0] ?? null);
  const [diffText, setDiffText] = useState<string>('');
  const [dvcMeta, setDvcMeta] = useState<(DvcFileMeta & { inLocalCache?: boolean }) | null>(null);
  const [loadingInspector, setLoadingInspector] = useState(false);
  const [syncFilter, setSyncFilter] = useState<'all' | 'pushed' | 'unpushed'>('all');
  const [fileFilter, setFileFilter] = useState('');
  const [filesLimit, setFilesLimit] = useState(FILES_PAGE_SIZE);

  const pushedCount = useMemo(
    () => commits.filter((c) => c.gitSyncState === 'pushed').length,
    [commits]
  );
  const unpushedCount = useMemo(
    () => commits.filter((c) => c.gitSyncState === 'unpushed' || c.gitSyncState === 'localOnly').length,
    [commits]
  );

  const filteredCommits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return commits.filter((c) => {
      if (syncFilter === 'pushed' && c.gitSyncState !== 'pushed') return false;
      if (syncFilter === 'unpushed' && c.gitSyncState === 'pushed') return false;
      if (!q) return true;
      return (
        c.message.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.sha.toLowerCase().includes(q) ||
        c.refs.some((r) => r.toLowerCase().includes(q))
      );
    });
  }, [commits, searchQuery, syncFilter]);

  const layoutRows = useMemo(() => computeGraphLayout(filteredCommits), [filteredCommits]);

  useEffect(() => {
    if (commits.length === 0) {
      setSelectedSha(null);
      setSelectedFile(null);
      return;
    }
    const exists = commits.some((c) => c.sha === selectedSha);
    if (!exists) {
      setSelectedSha(commits[0].sha);
      setSelectedFile(commits[0].files[0] ?? null);
    }
  }, [commits, selectedSha]);

  const selectedCommit = useMemo(
    () => commits.find((c) => c.sha === selectedSha) ?? commits[0] ?? null,
    [commits, selectedSha]
  );

  useEffect(() => {
    setFilesLimit(FILES_PAGE_SIZE);
    setFileFilter('');
  }, [selectedCommit?.sha]);

  const filteredCommitFiles = useMemo(() => {
    if (!selectedCommit) return [];
    const q = fileFilter.trim().toLowerCase();
    if (!q) return selectedCommit.files;
    return selectedCommit.files.filter((f) => f.path.toLowerCase().includes(q));
  }, [selectedCommit, fileFilter]);

  const visibleCommitFiles = useMemo(
    () => filteredCommitFiles.slice(0, filesLimit),
    [filteredCommitFiles, filesLimit]
  );

  useEffect(() => {
    if (!selectedCommit) {
      setSelectedFile(null);
      return;
    }
    if (!selectedFile || !selectedCommit.files.some((f) => f.path === selectedFile.path)) {
      setSelectedFile(selectedCommit.files[0] ?? null);
    }
  }, [selectedCommit, selectedFile]);

  useEffect(() => {
    let cancelled = false;
    async function loadInspector() {
      if (!selectedCommit || !selectedFile) {
        setDiffText('');
        setDvcMeta(null);
        return;
      }
      setLoadingInspector(true);
      try {
        if (selectedFile.isDvcPointer) {
          const meta = await window.drivetree.dvc.getMetaAtCommit(repoPath, selectedCommit.sha, selectedFile.path);
          if (!cancelled) {
            setDvcMeta(meta);
            setDiffText('');
          }
        } else {
          const diff = await window.drivetree.git.getCommitFileDiff(repoPath, selectedCommit.sha, selectedFile.path);
          if (!cancelled) {
            setDiffText(diff);
            setDvcMeta(null);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setDiffText(err instanceof Error ? err.message : String(err));
          setDvcMeta(null);
        }
      } finally {
        if (!cancelled) setLoadingInspector(false);
      }
    }
    loadInspector();
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedCommit, selectedFile]);

  if (commits.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[var(--dt-muted)] space-y-2">
        <div className="text-sm font-medium text-[var(--dt-text)]">当前仓库暂无提交记录</div>
        <p className="text-xs max-w-md">
          你可以先切换到左侧「文件状态」视图，将代码暂存（或将大文件一键转交 DVC 追踪），完成首次提交后这里将渲染多分支提交树。
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Sync Filter Bar */}
      <div className="bg-[var(--dt-sidebar)] border-b border-[var(--dt-border)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSyncFilter('all')}
            className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
              syncFilter === 'all'
                ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] border border-[var(--dt-border)]'
                : 'text-[var(--dt-muted)] hover:bg-[var(--dt-hover)]'
            }`}
          >
            全部提交 ({commits.length})
          </button>
          <button
            type="button"
            onClick={() => setSyncFilter('pushed')}
            className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
              syncFilter === 'pushed'
                ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] border border-[var(--dt-border)]'
                : 'text-[var(--dt-muted)] hover:bg-[var(--dt-hover)]'
            }`}
          >
            已推送云端 ({pushedCount})
          </button>
          <button
            type="button"
            onClick={() => setSyncFilter('unpushed')}
            className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
              syncFilter === 'unpushed'
                ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] border border-[var(--dt-border)]'
                : 'text-[var(--dt-muted)] hover:bg-[var(--dt-hover)]'
            }`}
          >
            待推送 / 仅本地 ({unpushedCount})
          </button>
        </div>
        <span className="text-[11px] text-[var(--dt-muted)]">
          本地提交保留在历史中方便版本对比与回滚，每条记录均标明云端同步状态
        </span>
      </div>

      {/* Top Commit Graph List */}
      <div className="flex-1 min-h-[240px] flex flex-col border-b border-[var(--dt-border)] overflow-hidden">
        <div className="bg-[var(--dt-sidebar)] border-b border-[var(--dt-border)] px-3 py-1.5 grid grid-cols-12 gap-2 text-xs font-semibold text-[var(--dt-muted)] shrink-0">
          <div className="col-span-3 sm:col-span-2">分支图谱</div>
          <div className="col-span-6 sm:col-span-5">提交说明与同步状态</div>
          <div className="col-span-2 hidden sm:block">作者</div>
          <div className="col-span-2 hidden sm:block">时间</div>
          <div className="col-span-3 sm:col-span-1 text-right">SHA</div>
        </div>

        <div className="flex-1 overflow-y-auto dt-scroll divide-y divide-[var(--dt-border)]">
          {filteredCommits.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--dt-muted)]">
              {syncFilter === 'pushed'
                ? '暂无已推送到云端（Google Drive 或 Git 远端）的提交记录，点击「推送」即可将本地提交同步上云。'
                : '没有符合筛选条件的提交记录'}
            </div>
          ) : (
            filteredCommits.map((commit, idx) => {
            const row = layoutRows[idx];
            const isSelected = commit.sha === selectedCommit?.sha;
            const svgWidth = Math.max(84, PAD_LEFT * 2 + (row.maxLane + 1) * LANE_WIDTH);
            const cx = PAD_LEFT + row.lane * LANE_WIDTH;
            const cy = ROW_HEIGHT / 2;

            return (
              <div
                key={commit.sha}
                onClick={() => {
                  setSelectedSha(commit.sha);
                  setSelectedFile(commit.files[0] ?? null);
                }}
                style={{ minHeight: `${ROW_HEIGHT}px` }}
                className={`px-3 grid grid-cols-12 gap-2 items-center cursor-pointer transition text-xs ${
                  isSelected ? 'bg-[var(--dt-selected)]' : 'hover:bg-[var(--dt-hover)]'
                }`}
              >
                {/* SVG Graph Lane */}
                <div className="col-span-3 sm:col-span-2 flex items-center overflow-hidden">
                  <svg width={svgWidth} height={ROW_HEIGHT} viewBox={`0 0 ${svgWidth} ${ROW_HEIGHT}`} className="shrink-0">
                    {row.segments.map((seg, sIdx) => {
                      const x1 = PAD_LEFT + seg.fromLane * LANE_WIDTH;
                      const x2 = PAD_LEFT + seg.toLane * LANE_WIDTH;
                      if (seg.kind === 'pass-through') {
                        return (
                          <line
                            key={sIdx}
                            x1={x1}
                            y1={0}
                            x2={x2}
                            y2={ROW_HEIGHT}
                            stroke={seg.color}
                            strokeWidth={2}
                            strokeOpacity={0.72}
                          />
                        );
                      }
                      if (seg.kind === 'top-in') {
                        if (x1 === x2) {
                          return (
                            <line
                              key={sIdx}
                              x1={x1}
                              y1={0}
                              x2={x2}
                              y2={cy}
                              stroke={seg.color}
                              strokeWidth={2}
                            />
                          );
                        }
                        return (
                          <path
                            key={sIdx}
                            d={`M ${x1} 0 C ${x1} ${cy * 0.6}, ${x2} ${cy * 0.4}, ${x2} ${cy}`}
                            fill="none"
                            stroke={seg.color}
                            strokeWidth={2}
                          />
                        );
                      }
                      // bottom-out
                      if (x1 === x2) {
                        return (
                          <line
                            key={sIdx}
                            x1={x1}
                            y1={cy}
                            x2={x2}
                            y2={ROW_HEIGHT}
                            stroke={seg.color}
                            strokeWidth={2}
                          />
                        );
                      }
                      return (
                        <path
                          key={sIdx}
                          d={`M ${x1} ${cy} C ${x2} ${cy}, ${x2} ${ROW_HEIGHT}, ${x2} ${ROW_HEIGHT}`}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth={2}
                        />
                      );
                    })}
                    <circle cx={cx} cy={cy} r={5.2} fill="var(--dt-surface)" stroke={row.color} strokeWidth={2.5} />
                    <circle cx={cx} cy={cy} r={2} fill={row.color} />
                  </svg>
                </div>

                {/* Message + Refs + DVC Badge */}
                <div className="col-span-6 sm:col-span-5 flex items-center gap-1.5 min-w-0 py-1.5">
                  {commit.refs.map((r) => {
                    const isHead = r.includes('HEAD');
                    return (
                      <span
                        key={r}
                        className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-medium shrink-0 ${
                          isHead
                            ? ''
                            : 'bg-[var(--dt-elevated)] text-[var(--dt-text)] border border-[var(--dt-border)]'
                        }`}
                        style={isHead ? { backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' } : undefined}
                      >
                        {r}
                      </span>
                    );
                  })}
                  {commit.hasDvc && (
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[11px] font-medium shrink-0 inline-flex items-center gap-1"
                      style={{ backgroundColor: 'var(--dt-dvc-bg)', color: 'var(--dt-dvc)' }}
                    >
                      <Package className="w-3 h-3" />
                      DVC ({commit.dvcFiles.length})
                    </span>
                  )}
                  <span
                    className="px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0"
                    style={
                      commit.gitSyncState === 'pushed'
                        ? { backgroundColor: 'var(--dt-drive-bg)', color: 'var(--dt-drive)' }
                        : commit.gitSyncState === 'unpushed'
                          ? { backgroundColor: 'var(--dt-warn-bg)', color: 'var(--dt-warn)' }
                          : { backgroundColor: 'var(--dt-elevated)', color: 'var(--dt-muted)' }
                    }
                  >
                    {commit.gitSyncState === 'pushed'
                      ? commit.syncTarget === 'both'
                        ? '双端已推送'
                        : commit.syncTarget === 'gdrive'
                          ? 'Drive 已推送'
                          : 'Git 已推送'
                      : commit.gitSyncState === 'unpushed'
                        ? '待推送'
                        : '仅本地'}
                  </span>
                  <span className={`truncate text-[var(--dt-text)] ${isSelected ? 'font-semibold' : ''}`}>
                    {commit.message}
                  </span>
                </div>

                <div className="col-span-2 hidden sm:block text-[var(--dt-muted)] truncate">{commit.author}</div>
                <div className="col-span-2 hidden sm:block text-[var(--dt-muted)] truncate">{commit.relativeTime}</div>
                <div className="col-span-3 sm:col-span-1 text-right font-mono text-[var(--dt-muted)]">
                  {commit.shortSha}
                </div>
              </div>
            );
          })
          )}
        </div>
      </div>

      {/* Bottom Split Inspector */}
      {selectedCommit && (
        <div className="h-[300px] shrink-0 grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* Left: Commit summary + Changed files */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--dt-border)] flex flex-col min-h-0 overflow-hidden">
            <div className="p-3 border-b border-[var(--dt-border)] bg-[var(--dt-sidebar)] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-xs text-[var(--dt-text)] truncate">{selectedCommit.message}</div>
                <div className="text-[11px] text-[var(--dt-muted)] font-mono mt-0.5">
                  {selectedCommit.shortSha} · {selectedCommit.author} · {selectedCommit.relativeTime}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onCheckoutCommit(selectedCommit.sha)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer shrink-0 shadow-sm"
                style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>检出此版本（联动恢复大文件）</span>
              </button>
            </div>

            <div className="px-3 py-1.5 border-b border-[var(--dt-border)] text-[11px] font-semibold text-[var(--dt-muted)] flex items-center justify-between gap-2 shrink-0">
              <span>本次变更文件</span>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3 h-3 text-[var(--dt-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder="筛选文件..."
                    className="w-32 pl-6 pr-2 py-0.5 rounded border border-[var(--dt-border)] bg-[var(--dt-surface)] text-[var(--dt-text)] font-normal focus:outline-none"
                  />
                </div>
                <span className="font-mono">{selectedCommit.files.length} 项</span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto dt-scroll p-1.5 space-y-0.5 text-xs">
              {filteredCommitFiles.length === 0 ? (
                <div className="p-3 text-center text-[var(--dt-muted)]">
                  {selectedCommit.files.length === 0 ? '此提交未列出文件变更' : '没有匹配的变更文件'}
                </div>
              ) : (
                <>
                  {visibleCommitFiles.map((f) => {
                    const active = selectedFile?.path === f.path;
                    const statusColor =
                      f.status === 'A'
                        ? 'text-emerald-400'
                        : f.status === 'D'
                          ? 'text-red-400'
                          : 'text-amber-400';

                    return (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => setSelectedFile(f)}
                        className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 text-left cursor-pointer ${
                          active
                            ? 'bg-[var(--dt-selected)] text-[var(--dt-text)] font-medium'
                            : 'hover:bg-[var(--dt-hover)] text-[var(--dt-text)]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className={`font-mono font-bold ${statusColor}`}>{f.status}</span>
                          <span className="truncate font-mono">{f.path}</span>
                        </span>
                        {f.isDvcPointer && (
                          <span
                            className="px-1.5 py-0.5 rounded font-mono text-[11px] shrink-0"
                            style={{ backgroundColor: 'var(--dt-dvc-bg)', color: 'var(--dt-dvc)' }}
                          >
                            DVC
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {filteredCommitFiles.length > visibleCommitFiles.length && (
                    <button
                      type="button"
                      onClick={() => setFilesLimit((n) => n + FILES_PAGE_SIZE)}
                      className="w-full py-1.5 rounded border border-dashed border-[var(--dt-border)] text-[var(--dt-muted)] hover:text-[var(--dt-text)] hover:bg-[var(--dt-hover)] cursor-pointer"
                    >
                      显示更多（已展示 {visibleCommitFiles.length} / {filteredCommitFiles.length}）
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right: Git Diff or DVC Metadata Card */}
          <div className="lg:col-span-7 flex flex-col min-h-0 overflow-hidden bg-[var(--dt-surface)]">
            <div className="px-3 py-2 border-b border-[var(--dt-border)] bg-[var(--dt-sidebar)] flex items-center justify-between gap-2 shrink-0 text-xs">
              <span className="font-mono text-[var(--dt-text)] font-medium truncate flex items-center gap-1.5">
                {selectedFile?.isDvcPointer ? (
                  <Package className="w-3.5 h-3.5" style={{ color: 'var(--dt-dvc)' }} />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-[var(--dt-muted)]" />
                )}
                <span>{selectedFile?.path || '请选择文件查看详情'}</span>
              </span>
              {selectedFile && (
                <span
                  className="px-2 py-0.5 rounded font-mono text-[11px]"
                  style={
                    selectedFile.isDvcPointer
                      ? { backgroundColor: 'var(--dt-dvc-bg)', color: 'var(--dt-dvc)' }
                      : { backgroundColor: 'var(--dt-elevated)', color: 'var(--dt-muted)' }
                  }
                >
                  {selectedFile.isDvcPointer ? 'DVC Google Drive 指针' : 'Git Unified Diff'}
                </span>
              )}
            </div>

            <div className="flex-1 overflow-auto dt-scroll p-3">
              {loadingInspector ? (
                <div className="text-xs text-[var(--dt-muted)]">正在读取文件详情...</div>
              ) : selectedFile?.isDvcPointer ? (
                dvcMeta ? (
                  <div className="p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-sm text-[var(--dt-text)] flex items-center gap-2">
                        <Cloud className="w-4 h-4" style={{ color: 'var(--dt-drive)' }} />
                        <span>{dvcMeta.outPath || selectedFile.path.replace(/\.dvc$/, '')}</span>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full font-medium text-[11px]"
                        style={{
                          backgroundColor: dvcMeta.inLocalCache ? 'var(--dt-drive-bg)' : 'var(--dt-elevated)',
                          color: dvcMeta.inLocalCache ? 'var(--dt-drive)' : 'var(--dt-muted)',
                        }}
                      >
                        {dvcMeta.inLocalCache ? '✓ 本地缓存已存在' : '☁ 仅存于 Google Drive / 远端'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="p-2.5 rounded border border-[var(--dt-border)] bg-[var(--dt-surface)]">
                        <div className="text-[var(--dt-muted)]">真实数据体积</div>
                        <div className="font-mono font-semibold text-[var(--dt-text)] mt-0.5">
                          {dvcMeta.sizeFormatted}
                          {dvcMeta.nfiles ? ` (${dvcMeta.nfiles} 个文件)` : ''}
                        </div>
                      </div>
                      <div className="p-2.5 rounded border border-[var(--dt-border)] bg-[var(--dt-surface)]">
                        <div className="text-[var(--dt-muted)]">内容寻址哈希 ({dvcMeta.hashType})</div>
                        <div className="font-mono text-[var(--dt-text)] mt-0.5 break-all">{dvcMeta.md5}</div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[var(--dt-muted)] flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5" />
                        <span>指针源文件已保存在 Git 历史，实体保存在 Google Drive</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onPullDvcTarget(selectedFile.path)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium cursor-pointer shrink-0"
                        style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        <span>从 Drive 拉取此资产</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-[var(--dt-muted)]">无法解析该历史提交中的 .dvc 指针文件（可能在该提交中被删除）。</div>
                )
              ) : (
                <DiffViewer diffText={diffText || '选择一个文件查看差异'} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
