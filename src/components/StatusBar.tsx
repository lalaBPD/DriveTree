import React, { useState } from 'react';
import { ChevronUp, ListChecks, Terminal } from 'lucide-react';
import type { DvcInfo, PushSessionDetail, RepoSummary, TaskProgressEvent } from '../types/drivetree';

interface StatusBarProps {
  summary: RepoSummary | null;
  dvcInfo: DvcInfo | null;
  progress: TaskProgressEvent | null;
  logs: string[];
  latestPushDetail: PushSessionDetail | null;
  onOpenPushDetails: () => void;
  onClearLogs: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  summary,
  dvcInfo,
  progress,
  logs,
  latestPushDetail,
  onOpenPushDetails,
  onClearLogs,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isRunning = progress && (progress.stage === 'start' || progress.stage === 'progress');

  return (
    <div className="relative shrink-0">
      {/* Expandable Log Drawer */}
      {drawerOpen && (
        <div className="absolute bottom-full inset-x-0 h-52 bg-[var(--dt-sidebar)] border-t border-[var(--dt-border)] shadow-2xl flex flex-col z-40">
          <div className="px-3 py-1.5 border-b border-[var(--dt-border)] flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--dt-text)] flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" />
              <span>Git / DVC 实时执行日志</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClearLogs}
                className="px-2 py-0.5 rounded border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] text-[var(--dt-muted)] cursor-pointer"
              >
                清空
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-2 py-0.5 rounded border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] cursor-pointer"
              >
                收起
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto dt-scroll p-2.5 font-mono text-[11px] text-[var(--dt-text)] space-y-0.5 select-text">
            {logs.length === 0 ? (
              <div className="text-[var(--dt-muted)]">暂无命令输出</div>
            ) : (
              logs.map((line, i) => (
                <div key={i} className="whitespace-pre-wrap break-all opacity-90">
                  {line}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Footer Status Bar */}
      <footer className="bg-[var(--dt-sidebar)] border-t border-[var(--dt-border)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-[var(--dt-muted)] truncate max-w-[360px]">
            {summary ? `📁 ${summary.path}` : '未打开仓库'}
          </span>
          {summary?.currentBranch && (
            <span className="px-2 py-0.5 rounded bg-[var(--dt-elevated)] text-[var(--dt-text)] font-mono">
              分支: {summary.currentBranch}
            </span>
          )}
          {dvcInfo && (
            <span className="hidden md:inline font-mono text-[11px] text-[var(--dt-muted)]">
              Git {dvcInfo.gitVersion || '?'} · DVC {dvcInfo.dvcVersion || '未检测到'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 ml-auto">
          {isRunning ? (
            <div className="flex items-center gap-2">
              <span className="text-[var(--dt-text)] font-medium truncate max-w-[260px]">{progress.label}</span>
              <div className="w-32 h-2 rounded-full bg-[var(--dt-elevated)] overflow-hidden border border-[var(--dt-border)]">
                <div
                  className="h-full transition-all duration-200"
                  style={{
                    width: `${progress.percent ?? 45}%`,
                    backgroundColor: 'var(--dt-drive)',
                  }}
                />
              </div>
              {typeof progress.percent === 'number' && (
                <span className="font-mono text-[var(--dt-muted)] w-9 text-right">{progress.percent}%</span>
              )}
            </div>
          ) : (
            <div className="text-[var(--dt-muted)] flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor:
                    progress?.stage === 'error'
                      ? 'var(--dt-danger)'
                      : dvcInfo?.dvcVersion
                        ? 'var(--dt-drive)'
                        : 'var(--dt-warn)',
                }}
              />
              <span>
                {progress?.stage === 'error'
                  ? progress.label
                  : dvcInfo?.dvcVersion
                    ? '就绪 · Git + DVC 服务正常'
                    : '未检测到 DVC 命令'}
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenPushDetails}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] cursor-pointer"
          >
            <ListChecks className="w-3 h-3" />
            <span>推送明细</span>
            {latestPushDetail && (
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    latestPushDetail.status === 'running'
                      ? 'var(--dt-accent)'
                      : latestPushDetail.status === 'success'
                        ? 'var(--dt-drive)'
                        : 'var(--dt-danger)',
                }}
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-text)] cursor-pointer"
          >
            <Terminal className="w-3 h-3" />
            <span>日志 ({logs.length})</span>
            <ChevronUp className={`w-3 h-3 transition-transform ${drawerOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </footer>
    </div>
  );
};
