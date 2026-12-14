import React from 'react';
import { Cloud, CloudDownload, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { DvcAssetItem } from '../types/drivetree';

interface DvcAssetsViewProps {
  repoPath: string;
  assets: DvcAssetItem[];
  busy: boolean;
  onRefreshCloudStatus: () => void;
  onPullAll: () => void;
  onPullTarget: (dvcFilePath: string) => void;
  onFreeLocalSpace: (dvcFilePath: string) => void;
  onGcWorkspace: () => void;
}

export const DvcAssetsView: React.FC<DvcAssetsViewProps> = ({
  repoPath,
  assets,
  busy,
  onRefreshCloudStatus,
  onPullAll,
  onPullTarget,
  onFreeLocalSpace,
  onGcWorkspace,
}) => {
  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden text-xs">
      <div className="p-3 border-b border-[var(--dt-border)] bg-[var(--dt-sidebar)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <div className="font-semibold text-sm text-[var(--dt-text)]">Google Drive 大文件资产管理</div>
          <div className="text-[var(--dt-muted)] mt-0.5">
            管理当前分支下所有受 DVC 追踪的大文件；可按需从 Google Drive 拉取，或安全清理本地空间仅留云端副本
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onRefreshCloudStatus}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>校对云端同步状态</span>
          </button>

          <button
            type="button"
            disabled={busy || assets.length === 0}
            onClick={onPullAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
          >
            <CloudDownload className="w-3.5 h-3.5" />
            <span>全部从 Drive 下载</span>
          </button>

          <button
            type="button"
            disabled={busy || assets.length === 0}
            onClick={onGcWorkspace}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] font-medium disabled:opacity-45 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清理过期历史缓存 (dvc gc)</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto dt-scroll p-3">
        {assets.length === 0 ? (
          <div className="h-48 flex flex-col items-center justify-center text-[var(--dt-muted)] border border-dashed border-[var(--dt-border)] rounded-lg space-y-1">
            <Cloud className="w-6 h-6 opacity-50" />
            <div className="text-[var(--dt-text)] font-medium">当前分支暂无 DVC 追踪的大文件</div>
            <div>在「文件状态」中将大文件一键转交 DVC 后，资产将显示在这里</div>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--dt-border)] text-[var(--dt-muted)]">
                <th className="py-2 px-2 font-semibold">资产路径</th>
                <th className="py-2 px-2 font-semibold">体积</th>
                <th className="py-2 px-2 font-semibold hidden md:table-cell">MD5 校验</th>
                <th className="py-2 px-2 font-semibold">本地状态</th>
                <th className="py-2 px-2 font-semibold">Google Drive 状态</th>
                <th className="py-2 px-2 font-semibold text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--dt-border)]">
              {assets.map((a) => (
                <tr key={a.dvcFilePath} className="hover:bg-[var(--dt-hover)]">
                  <td className="py-2.5 px-2 font-mono text-[var(--dt-text)] font-medium">
                    <div>{a.assetPath}</div>
                    <div className="text-[11px] text-[var(--dt-muted)] font-normal">{a.dvcFilePath}</div>
                  </td>
                  <td className="py-2.5 px-2 font-mono text-[var(--dt-text)]">
                    {a.sizeFormatted}
                    {a.nfiles ? <span className="text-[var(--dt-muted)]"> ({a.nfiles}项)</span> : null}
                  </td>
                  <td className="py-2.5 px-2 font-mono text-[var(--dt-muted)] hidden md:table-cell">
                    {a.md5 ? `${a.md5.slice(0, 12)}...` : '-'}
                  </td>
                  <td className="py-2.5 px-2">
                    {a.inWorkingTree ? (
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px]"
                        style={{ backgroundColor: 'var(--dt-drive-bg)', color: 'var(--dt-drive)' }}
                      >
                        工作区已就绪
                      </span>
                    ) : a.inLocalCache ? (
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--dt-elevated)] text-[var(--dt-text)]">
                        仅本地缓存
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--dt-elevated)] text-[var(--dt-muted)]">
                        未下载（仅指针）
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-2">
                    {a.cloudStatus === 'synced' && <span style={{ color: 'var(--dt-drive)' }}>✓ 已同步 Drive</span>}
                    {a.cloudStatus === 'pendingPush' && <span style={{ color: 'var(--dt-warn)' }}>⏳ 待推送至 Drive</span>}
                    {a.cloudStatus === 'cloudOnly' && <span className="text-[var(--dt-muted)]">☁ 仅存于云端</span>}
                    {a.cloudStatus === 'unknown' && (
                      <span className="text-[var(--dt-muted)]">未校对（点右上角刷新）</span>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-right space-x-1.5 whitespace-nowrap">
                    {a.inWorkingTree && (
                      <button
                        type="button"
                        onClick={() => window.drivetree.dialogs.openInExplorer(`${repoPath}\\${a.assetPath}`)}
                        title="在资源管理器中定位"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" />
                      </button>
                    )}
                    {a.inWorkingTree || a.inLocalCache ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onFreeLocalSpace(a.dvcFilePath)}
                        className="px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] disabled:opacity-45 cursor-pointer"
                      >
                        释放本地空间
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onPullTarget(a.dvcFilePath)}
                        className="px-2.5 py-1 rounded font-medium disabled:opacity-45 cursor-pointer"
                        style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
                      >
                        从 Drive 下载
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
