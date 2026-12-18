import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  CheckCircle2,
  Cloud,
  FolderOpen,
  Loader2,
  RefreshCw,
  RotateCw,
  X,
} from 'lucide-react';
import type {
  AppUpdateCheckResult,
  AppUpdatePerformResult,
  BranchInfo,
  DvcInfo,
  GDriveCloneOptions,
  GDriveDefaultPreset,
  GDriveRemoteConfig,
  GDriveRemoteRepoEntry,
  PushSessionDetail,
  RepoSummary,
} from '../types/drivetree';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: React.ReactNode;
}

const ModalShell: React.FC<ModalShellProps> = ({ title, onClose, wide, children }) => (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50"
  >
    <div
      className={`w-full ${wide ? 'max-w-3xl' : 'max-w-xl'} rounded-xl border border-[var(--dt-border)] bg-[var(--dt-surface)] text-[var(--dt-text)] p-4 shadow-2xl space-y-3 text-xs`}
    >
      <div className="flex items-center justify-between border-b border-[var(--dt-border)] pb-2">
        <h3 className="font-semibold text-sm">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--dt-hover)] text-[var(--dt-muted)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

// 1. Add / Open / Clone / Init Repo Modal
interface AddRepoModalProps {
  onClose: () => void;
  onOpenExisting: (dir: string) => void;
  onInitNew: (dir: string, withDvc: boolean) => void;
  onClone: (url: string, targetDir: string, pullDvc: boolean) => void;
  onCloneFromGDrive: (options: GDriveCloneOptions) => void;
  defaultDriveRepoPath?: string;
  defaultDriveFolderId?: string;
  defaultDrivePreset?: GDriveDefaultPreset | null;
}

export const AddRepoModal: React.FC<AddRepoModalProps> = ({
  onClose,
  onOpenExisting,
  onInitNew,
  onClone,
  onCloneFromGDrive,
  defaultDriveRepoPath,
  defaultDriveFolderId,
  defaultDrivePreset,
}) => {
  const [mode, setMode] = useState<'menu' | 'clone' | 'clone-gdrive' | 'init'>('menu');
  const [cloneUrl, setCloneUrl] = useState('');
  const [targetDir, setTargetDir] = useState('');
  const [pullDvc, setPullDvc] = useState(true);
  const [withDvc, setWithDvc] = useState(true);

  const [gdriveFolderInput, setGdriveFolderInput] = useState(
    defaultDriveFolderId || defaultDrivePreset?.folderInput || ''
  );
  const [gdriveSubpath, setGdriveSubpath] = useState('');
  const [reuseSavedCreds, setReuseSavedCreds] = useState(Boolean(defaultDriveRepoPath));
  const [authMode, setAuthMode] = useState<'custom_oauth' | 'default_oauth' | 'service_account'>(
    defaultDrivePreset?.authMode || 'custom_oauth'
  );
  const [clientId, setClientId] = useState(defaultDrivePreset?.clientId || '');
  const [clientSecret, setClientSecret] = useState(defaultDrivePreset?.clientSecret || '');
  const [serviceAccountPath, setServiceAccountPath] = useState(defaultDrivePreset?.serviceAccountPath || '');
  const [scanning, setScanning] = useState(false);
  const [scannedRepos, setScannedRepos] = useState<GDriveRemoteRepoEntry[] | null>(null);
  const [gdriveError, setGdriveError] = useState<string | null>(null);

  async function pickExisting() {
    const dir = await window.drivetree.dialogs.selectDirectory('选择本地 Git / DVC 仓库目录');
    if (dir) {
      onOpenExisting(dir);
      onClose();
    }
  }

  async function pickTargetDir() {
    const dir = await window.drivetree.dialogs.selectDirectory('选择目标文件夹');
    if (dir) setTargetDir(dir);
  }

  async function pickSaJson() {
    const file = await window.drivetree.dialogs.selectJsonFile('选择 Service Account JSON 密钥文件');
    if (file) setServiceAccountPath(file);
  }

  function validateGDriveAuthInput(): string | null {
    if (!gdriveFolderInput.trim()) {
      return '请输入 Google Drive 根目录或仓库目录链接 / Folder ID。';
    }
    if (!reuseSavedCreds) {
      if (authMode === 'custom_oauth' && (!clientId.trim() || !clientSecret.trim())) {
        return '自有 OAuth2 模式下请填写完整的 Client ID 和 Client Secret。';
      }
      if (authMode === 'service_account' && !serviceAccountPath.trim()) {
        return 'Service Account 模式下请选择 JSON 密钥文件。';
      }
    }
    return null;
  }

  async function handleScanGDriveRepos() {
    setGdriveError(null);
    const err = validateGDriveAuthInput();
    if (err) {
      setGdriveError(err);
      return;
    }
    setScanning(true);
    try {
      const res = await window.drivetree.repo.listGDriveRepos({
        folderInput: gdriveFolderInput.trim(),
        authMode,
        clientId: clientId.trim() || undefined,
        clientSecret: clientSecret.trim() || undefined,
        serviceAccountPath: serviceAccountPath.trim() || undefined,
        reuseFromRepoPath: reuseSavedCreds ? defaultDriveRepoPath : undefined,
      });
      if (!res.ok) {
        setGdriveError(res.error || '扫描云端仓库失败。');
        setScannedRepos(null);
      } else {
        setScannedRepos(res.repos);
        if (res.repos.length === 1 && !gdriveSubpath.trim()) {
          setGdriveSubpath(res.repos[0].subpath);
        }
      }
    } catch (e) {
      setGdriveError(e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  }

  function handleStartGDriveClone() {
    setGdriveError(null);
    const err = validateGDriveAuthInput();
    if (err) {
      setGdriveError(err);
      return;
    }
    if (!targetDir.trim()) {
      setGdriveError('请先选择或输入本地保存路径。');
      return;
    }
    onCloneFromGDrive({
      folderInput: gdriveFolderInput.trim(),
      subpath: gdriveSubpath.trim() || undefined,
      targetDir: targetDir.trim(),
      pullDvc,
      authMode,
      clientId: clientId.trim() || undefined,
      clientSecret: clientSecret.trim() || undefined,
      serviceAccountPath: serviceAccountPath.trim() || undefined,
      reuseFromRepoPath: reuseSavedCreds ? defaultDriveRepoPath : undefined,
    });
    onClose();
  }

  return (
    <ModalShell title="添加 / 初始化仓库" onClose={onClose} wide={mode === 'clone-gdrive'}>
      {mode === 'menu' && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={pickExisting}
            className="w-full p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] hover:bg-[var(--dt-hover)] text-left cursor-pointer transition"
          >
            <div className="font-semibold text-[var(--dt-text)]">📂 打开本地 Git / DVC 仓库</div>
            <div className="text-[var(--dt-muted)] mt-0.5">导入已有项目目录，自动识别 .dvc 资产与 Google Drive 远端配置</div>
          </button>
          <button
            type="button"
            onClick={() => {
              setGdriveError(null);
              setMode('clone-gdrive');
            }}
            className="w-full p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] hover:bg-[var(--dt-hover)] text-left cursor-pointer transition"
          >
            <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--dt-drive)' }}>
              <Cloud className="w-4 h-4" />
              <span>从 Google Drive 克隆纯云端仓库</span>
            </div>
            <div className="text-[var(--dt-muted)] mt-0.5">
              无需 GitHub/Gitee：扫描并下载 Google Drive 上的 _git/repo.bundle 还原代码与提交历史，并自动拉取 DVC 大文件
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMode('init')}
            className="w-full p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] hover:bg-[var(--dt-hover)] text-left cursor-pointer transition"
          >
            <div className="font-semibold text-[var(--dt-text)]">✨ 新建 Git + DVC 仓库</div>
            <div className="text-[var(--dt-muted)] mt-0.5">在本地目录执行 git init、dvc init 并安装 Git 自动联动钩子</div>
          </button>
          <button
            type="button"
            onClick={() => setMode('clone')}
            className="w-full p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] hover:bg-[var(--dt-hover)] text-left cursor-pointer transition"
          >
            <div className="font-semibold text-[var(--dt-text)]">⬇ 从 Git 远端克隆 (GitHub / Gitee + DVC)</div>
            <div className="text-[var(--dt-muted)] mt-0.5">从 Git 远程仓库克隆代码与指针，并联动从 Google Drive 拉取大文件</div>
          </button>
        </div>
      )}

      {mode === 'init' && (
        <div className="space-y-3">
          <div>
            <label className="block font-medium mb-1">项目目录路径</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="例如：D:\Projects\my-ai-repo"
                className="flex-1 px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
              />
              <button
                type="button"
                onClick={pickTargetDir}
                className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[var(--dt-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={withDvc}
              onChange={(e) => setWithDvc(e.target.checked)}
              className="accent-blue-500"
            />
            <span>同时初始化 DVC 并安装 Git 联动钩子 (dvc init + dvc install)</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] cursor-pointer"
            >
              返回
            </button>
            <button
              type="button"
              disabled={!targetDir.trim()}
              onClick={() => {
                onInitNew(targetDir.trim(), withDvc);
                onClose();
              }}
              className="px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
            >
              立即初始化
            </button>
          </div>
        </div>
      )}

      {mode === 'clone' && (
        <div className="space-y-3">
          <div>
            <label className="block font-medium mb-1">Git 远程仓库地址 (HTTPS / SSH)</label>
            <input
              type="text"
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
              placeholder="https://github.com/user/repo.git"
              className="w-full px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">本地保存路径</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="例如：D:\Projects\cloned-repo"
                className="flex-1 px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
              />
              <button
                type="button"
                onClick={pickTargetDir}
                className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[var(--dt-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={pullDvc}
              onChange={(e) => setPullDvc(e.target.checked)}
              className="accent-blue-500"
            />
            <span>克隆后自动检测并从 Google Drive 拉取 DVC 大文件</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] cursor-pointer"
            >
              返回
            </button>
            <button
              type="button"
              disabled={!cloneUrl.trim() || !targetDir.trim()}
              onClick={() => {
                onClone(cloneUrl.trim(), targetDir.trim(), pullDvc);
                onClose();
              }}
              className="px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
            >
              开始克隆
            </button>
          </div>
        </div>
      )}

      {mode === 'clone-gdrive' && (
        <div className="space-y-3">
          <div>
            <label className="block font-medium mb-1">Google Drive 文件夹链接或 Folder ID</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={gdriveFolderInput}
                onChange={(e) => setGdriveFolderInput(e.target.value)}
                placeholder="粘贴 https://drive.google.com/drive/folders/xxx 或根目录 Folder ID"
                className="flex-1 px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
              />
              <button
                type="button"
                disabled={scanning}
                onClick={handleScanGDriveRepos}
                className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] disabled:opacity-50 flex items-center gap-1.5 cursor-pointer shrink-0 font-medium"
              >
                {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                <span>{scanning ? '扫描中...' : '扫描云端仓库'}</span>
              </button>
            </div>
          </div>

          {scannedRepos !== null && (
            <div className="p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--dt-muted)]">
                {scannedRepos.length > 0
                  ? `在云端检测到 ${scannedRepos.length} 个 DriveTree 仓库（点击卡片快速选中）：`
                  : '该 Google Drive 目录下暂未发现包含 _git/repo.bundle 的仓库。'}
              </div>
              {scannedRepos.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {scannedRepos.map((repo) => {
                    const active = gdriveSubpath.trim() === repo.subpath;
                    return (
                      <button
                        key={repo.folderId + repo.subpath}
                        type="button"
                        onClick={() => setGdriveSubpath(repo.subpath)}
                        className={`p-2 rounded-md border text-left transition cursor-pointer ${
                          active
                            ? 'border-[var(--dt-accent)] bg-[var(--dt-surface)]'
                            : 'border-[var(--dt-border)] bg-[var(--dt-surface)]/50 hover:bg-[var(--dt-hover)]'
                        }`}
                      >
                        <div className="font-semibold truncate" style={{ color: active ? 'var(--dt-drive)' : 'var(--dt-text)' }}>
                          {repo.name}
                        </div>
                        <div className="text-[11px] text-[var(--dt-muted)] flex items-center justify-between gap-2 mt-0.5 font-mono">
                          <span>Git 包: {repo.bundleSizeFormatted}</span>
                          {repo.modifiedTime && <span>{repo.modifiedTime.slice(0, 10)}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block font-medium mb-1">
              云端仓库子目录名
              <span className="text-[var(--dt-muted)] font-normal ml-1">（若上面填写的是总根目录如 GitManager，填仓库子目录名；若直接填的仓库文件夹则留空）</span>
            </label>
            <input
              type="text"
              value={gdriveSubpath}
              onChange={(e) => setGdriveSubpath(e.target.value)}
              placeholder="例如：MyProject（可点上方「扫描云端仓库」自动填入）"
              className="w-full px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">本地保存路径（需为空目录或新建文件夹）</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder={`例如：D:\\Projects\\${gdriveSubpath.trim() || 'cloned-repo'}`}
                className="flex-1 px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
              />
              <button
                type="button"
                onClick={pickTargetDir}
                className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-2">
            {defaultDriveRepoPath && (
              <label className="flex items-center gap-2 cursor-pointer font-medium text-[var(--dt-text)]">
                <input
                  type="checkbox"
                  checked={reuseSavedCreds}
                  onChange={(e) => setReuseSavedCreds(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>复用当前已绑定仓库的 Google Drive 凭据（本机快捷克隆）</span>
              </label>
            )}

            {(!reuseSavedCreds || !defaultDriveRepoPath) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-[var(--dt-text)]">Google Drive 认证凭据</div>
                  {!defaultDriveRepoPath && defaultDrivePreset && (
                    <span className="text-[11px]" style={{ color: 'var(--dt-drive)' }}>
                      ✓ 已自动填入全局默认凭据
                    </span>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="gdriveCloneAuth"
                      checked={authMode === 'custom_oauth'}
                      onChange={() => setAuthMode('custom_oauth')}
                    />
                    <span>自有 Google Cloud OAuth2 Client ID & Secret（推荐）</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="gdriveCloneAuth"
                      checked={authMode === 'default_oauth'}
                      onChange={() => setAuthMode('default_oauth')}
                    />
                    <span>DVC 默认内置 OAuth</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="gdriveCloneAuth"
                      checked={authMode === 'service_account'}
                      onChange={() => setAuthMode('service_account')}
                    />
                    <span>Service Account JSON 密钥</span>
                  </label>
                </div>

                {authMode === 'custom_oauth' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <input
                      type="text"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      placeholder="OAuth Client ID (xxx.apps.googleusercontent.com)"
                      className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
                    />
                    <input
                      type="password"
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      placeholder="OAuth Client Secret"
                      className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
                    />
                  </div>
                )}

                {authMode === 'service_account' && (
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={serviceAccountPath}
                      onChange={(e) => setServiceAccountPath(e.target.value)}
                      placeholder="选择 service_account.json 文件路径"
                      className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
                    />
                    <button
                      type="button"
                      onClick={pickSaJson}
                      className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] cursor-pointer"
                    >
                      浏览...
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-[var(--dt-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={pullDvc}
              onChange={(e) => setPullDvc(e.target.checked)}
              className="accent-blue-500"
            />
            <span>克隆后自动从 Google Drive 拉取 DVC 大文件（dvc pull）</span>
          </label>

          {gdriveError && (
            <div
              className="p-2.5 rounded-lg border text-xs"
              style={{
                backgroundColor: 'var(--dt-danger-bg)',
                borderColor: 'var(--dt-danger)',
                color: 'var(--dt-text)',
              }}
            >
              {gdriveError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--dt-border)]">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] cursor-pointer"
            >
              返回
            </button>
            <button
              type="button"
              disabled={scanning || !gdriveFolderInput.trim() || !targetDir.trim()}
              onClick={handleStartGDriveClone}
              className="px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
            >
              开始从 Google Drive 克隆
            </button>
          </div>
        </div>
      )}
    </ModalShell>
  );
};

// 2. New Branch Modal
export const NewBranchModal: React.FC<{
  onClose: () => void;
  onCreate: (name: string) => void;
}> = ({ onClose, onCreate }) => {
  const [name, setName] = useState('');
  return (
    <ModalShell title="新建本地分支" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="block font-medium mb-1">新分支名称</label>
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：feat/dataset-v3"
            className="w-full px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => {
              onCreate(name.trim());
              onClose();
            }}
            className="px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
          >
            创建并切换
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

// 3. Merge Branch Modal
export const MergeBranchModal: React.FC<{
  currentBranch: string;
  branches: BranchInfo[];
  onClose: () => void;
  onMerge: (sourceBranch: string) => void;
}> = ({ currentBranch, branches, onClose, onMerge }) => {
  const others = branches.filter((b) => !b.isCurrent);
  const [selected, setSelected] = useState(others[0]?.name ?? '');

  return (
    <ModalShell title={`合并分支到 ${currentBranch}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-[var(--dt-muted)]">
          选择要合并进 <span className="font-mono font-semibold text-[var(--dt-text)]">{currentBranch}</span> 的源分支：
        </p>
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="w-full px-3 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] text-[var(--dt-text)] font-mono"
        >
          {others.length === 0 ? (
            <option value="">暂无其他分支可合并</option>
          ) : (
            others.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))
          )}
        </select>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => {
              onMerge(selected);
              onClose();
            }}
            className="px-3 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
          >
            执行合并
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

// 4. Google Drive & DVC Settings Modal
interface DriveSettingsModalProps {
  summary: RepoSummary;
  dvcInfo: DvcInfo;
  thresholdMB: number;
  defaultPreset?: GDriveDefaultPreset | null;
  onClose: () => void;
  onSave: (payload: {
    gdriveConfig?: GDriveRemoteConfig;
    originUrl?: string;
    thresholdMB: number;
    saveAsDefault: boolean;
  }) => Promise<boolean>;
  onInstallHooks: () => void;
}

function extractFolderIdPreview(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('gdrive://')) {
    return trimmed.slice('gdrive://'.length).split(/[/?#]/)[0].trim();
  }
  const m1 = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m1) return m1[1];
  const m2 = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2) return m2[1];
  return trimmed;
}

function normalizeSubpathPreview(subpath: string): string {
  return subpath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== '.' && s !== '..')
    .join('/');
}

export const DriveSettingsModal: React.FC<DriveSettingsModalProps> = ({
  summary,
  dvcInfo,
  thresholdMB,
  defaultPreset,
  onClose,
  onSave,
  onInstallHooks,
}) => {
  const existingGDrive = dvcInfo.remotes.find((r) => r.isGDrive);
  const existingOrigin = summary.remotes.find((r) => r.name === 'origin');
  const canUsePreset = !existingGDrive && Boolean(defaultPreset?.folderInput);

  const [remoteName, setRemoteName] = useState(
    existingGDrive?.name || (canUsePreset ? defaultPreset?.remoteName : undefined) || 'mygdrive'
  );
  const [folderInput, setFolderInput] = useState(
    existingGDrive?.folderId || (canUsePreset ? defaultPreset?.folderInput : undefined) || ''
  );
  const [useAutoSubfolder, setUseAutoSubfolder] = useState(
    existingGDrive ? Boolean(existingGDrive.subpath) : (defaultPreset?.useAutoSubfolder ?? true)
  );
  const [subpath, setSubpath] = useState(existingGDrive?.subpath || summary.name);
  const [authMode, setAuthMode] = useState<GDriveRemoteConfig['authMode']>(
    existingGDrive && existingGDrive.authMode !== 'other'
      ? existingGDrive.authMode
      : (canUsePreset && defaultPreset ? defaultPreset.authMode : 'custom_oauth')
  );
  const [clientId, setClientId] = useState(canUsePreset ? (defaultPreset?.clientId || '') : '');
  const [clientSecret, setClientSecret] = useState(canUsePreset ? (defaultPreset?.clientSecret || '') : '');
  const [serviceAccountPath, setServiceAccountPath] = useState(
    existingGDrive?.serviceAccountPath || (canUsePreset ? (defaultPreset?.serviceAccountPath || '') : '')
  );
  const [prefilledFromDefault, setPrefilledFromDefault] = useState(canUsePreset);
  const [saveAsDefault, setSaveAsDefault] = useState(true);
  const [originUrl, setOriginUrl] = useState(existingOrigin?.url || '');
  const [localThreshold, setLocalThreshold] = useState(String(thresholdMB));
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewFolderId = extractFolderIdPreview(folderInput);
  const previewSubpath = useAutoSubfolder ? normalizeSubpathPreview(subpath) : '';
  const previewUrl = previewFolderId
    ? previewSubpath
      ? `gdrive://${previewFolderId}/${previewSubpath}`
      : `gdrive://${previewFolderId}`
    : '';

  async function pickSaJson() {
    const file = await window.drivetree.dialogs.selectJsonFile();
    if (file) setServiceAccountPath(file);
  }

  return (
    <ModalShell title="Google Drive 与 DVC 双轨配置" onClose={onClose}>
      <div className="space-y-3 max-h-[72vh] overflow-y-auto dt-scroll pr-1">
        {/* Status Banner */}
        <div className="p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-medium">DVC 引擎与 Git 自动钩子</span>
            <span style={{ color: dvcInfo.hooksInstalled ? 'var(--dt-drive)' : 'var(--dt-warn)' }}>
              {dvcInfo.hooksInstalled ? '✓ 已安装钩子 (dvc install)' : '尚未安装联动钩子'}
            </span>
          </div>
          {!dvcInfo.hooksInstalled && (
            <button
              type="button"
              onClick={onInstallHooks}
              className="mt-1 px-2.5 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] cursor-pointer"
            >
              一键初始化 DVC 并安装联动钩子
            </button>
          )}
        </div>

        {prefilledFromDefault && (
          <div className="p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] flex items-center justify-between gap-2">
            <div className="text-[11px] leading-relaxed">
              <span className="font-semibold" style={{ color: 'var(--dt-drive)' }}>
                ✓ 已自动填入全局默认 Google Drive 配置
              </span>
              <span className="text-[var(--dt-muted)] ml-1">
                （子目录已自动设为当前仓库名「{summary.name}」，直接点击「保存配置」即可绑定）
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setRemoteName('mygdrive');
                setFolderInput('');
                setUseAutoSubfolder(true);
                setSubpath(summary.name);
                setAuthMode('custom_oauth');
                setClientId('');
                setClientSecret('');
                setServiceAccountPath('');
                setPrefilledFromDefault(false);
              }}
              className="px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[11px] shrink-0 cursor-pointer"
            >
              清空重填
            </button>
          </div>
        )}

        {/* Folder ID */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label className="block font-medium mb-1">DVC 远端名称</label>
            <input
              type="text"
              value={remoteName}
              onChange={(e) => setRemoteName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">Google Drive 文件夹 ID 或完整链接</label>
            <input
              type="text"
              value={folderInput}
              onChange={(e) => setFolderInput(e.target.value)}
              placeholder="粘贴 https://drive.google.com/drive/folders/xxx 或 Folder ID"
              className="w-full px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
            />
          </div>
        </div>

        {/* Auto Subfolder */}
        <div className="p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-2">
          <label className="flex items-center gap-2 cursor-pointer font-medium text-[var(--dt-text)]">
            <input
              type="checkbox"
              checked={useAutoSubfolder}
              onChange={(e) => setUseAutoSubfolder(e.target.checked)}
              className="accent-blue-500"
            />
            <span>在目标文件夹下自动按仓库名建子目录（首次推送自动创建）</span>
          </label>

          {useAutoSubfolder && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={subpath}
                onChange={(e) => setSubpath(e.target.value)}
                placeholder={summary.name}
                className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
              />
              {subpath !== summary.name && (
                <button
                  type="button"
                  onClick={() => setSubpath(summary.name)}
                  className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] text-[var(--dt-muted)] hover:text-[var(--dt-text)] cursor-pointer shrink-0"
                >
                  恢复仓库名
                </button>
              )}
            </div>
          )}

          {previewUrl && (
            <div className="px-2 py-1 rounded bg-[var(--dt-surface)] border border-[var(--dt-border)] font-mono text-[11px] break-all">
              <span className="text-[var(--dt-muted)]">最终云端路径预览：</span>
              <span style={{ color: 'var(--dt-drive)' }}>{previewUrl}</span>
            </div>
          )}
        </div>

        {/* Auth Mode */}
        <div className="space-y-2 p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)]">
          <div className="font-medium">Google Drive 认证模式（敏感密钥自动写入 .dvc/config.local 并忽略提交）</div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="gdriveAuth"
                checked={authMode === 'custom_oauth'}
                onChange={() => setAuthMode('custom_oauth')}
              />
              <span>自有 Google Cloud OAuth2 Client ID & Secret（个人日常强烈推荐，防限流）</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="gdriveAuth"
                checked={authMode === 'default_oauth'}
                onChange={() => setAuthMode('default_oauth')}
              />
              <span>DVC 默认内置 OAuth（首次推送弹出浏览器登录，易受共享配额限制）</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="gdriveAuth"
                checked={authMode === 'service_account'}
                onChange={() => setAuthMode('service_account')}
              />
              <span>Service Account JSON 密钥（适合无浏览器弹窗自动化）</span>
            </label>
          </div>

          {authMode === 'custom_oauth' && (
            <div className="space-y-2 pt-1">
              <input
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder={
                  existingGDrive?.hasClientId
                    ? `已配置 (${existingGDrive.clientIdPreview}) — 留空保持不变`
                    : '输入 OAuth Client ID (xxx.apps.googleusercontent.com)'
                }
                className="w-full px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
              />
              <input
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder={
                  existingGDrive?.hasClientSecret
                    ? '已配置 Client Secret — 留空保持不变'
                    : '输入 OAuth Client Secret'
                }
                className="w-full px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
              />
            </div>
          )}

          {authMode === 'service_account' && (
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={serviceAccountPath}
                onChange={(e) => setServiceAccountPath(e.target.value)}
                placeholder="选择 service_account.json 文件路径"
                className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-surface)] font-mono"
              />
              <button
                type="button"
                onClick={pickSaJson}
                className="px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] cursor-pointer"
              >
                浏览...
              </button>
            </div>
          )}
        </div>

        {/* Git origin + Threshold */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="sm:col-span-2">
            <label className="block font-medium mb-1">可选：额外同步 GitHub/Gitee（纯 Google Drive 模式请留空）</label>
            <input
              type="text"
              value={originUrl}
              onChange={(e) => setOriginUrl(e.target.value)}
              placeholder="纯 Google Drive 托管无需填写，留空即可"
              className="w-full px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">大文件拦截阈值 (MB)</label>
            <input
              type="number"
              min={1}
              value={localThreshold}
              onChange={(e) => setLocalThreshold(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-sidebar)] font-mono"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 cursor-pointer text-[var(--dt-text)] px-0.5">
          <input
            type="checkbox"
            checked={saveAsDefault}
            onChange={(e) => setSaveAsDefault(e.target.checked)}
            className="accent-blue-500"
          />
          <span>保存为全局默认配置（以后新建 / 打开新项目时自动填入 Folder ID 与认证凭据）</span>
        </label>

        {errorMsg && (
          <div
            className="p-2.5 rounded-lg border text-xs"
            style={{
              backgroundColor: 'var(--dt-danger-bg)',
              borderColor: 'var(--dt-danger)',
              color: 'var(--dt-text)',
            }}
          >
            {errorMsg}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--dt-border)]">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] disabled:opacity-45 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setErrorMsg(null);
              const trimmedFolder = folderInput.trim();
              const trimmedClientId = clientId.trim();
              const trimmedSecret = clientSecret.trim();
              const trimmedSa = serviceAccountPath.trim();
              const originChanged = originUrl.trim() !== (existingOrigin?.url || '');

              if (
                !trimmedFolder &&
                (trimmedClientId || trimmedSecret || trimmedSa || (!existingGDrive && !originChanged))
              ) {
                setErrorMsg('请先粘贴 Google Drive 文件夹链接或 Folder ID（例如 GitManager 的链接），才能绑定 Google Drive 远端。');
                return;
              }

              if (
                trimmedFolder &&
                authMode === 'custom_oauth' &&
                (!(trimmedClientId || existingGDrive?.hasClientId) ||
                  !(trimmedSecret || existingGDrive?.hasClientSecret))
              ) {
                setErrorMsg('已选择“自有 OAuth2”，请填写 Client ID 与 Client Secret（或改选“DVC 默认内置 OAuth”）。');
                return;
              }

              const numThreshold = Math.max(1, Number(localThreshold) || 50);
              setSaving(true);
              try {
                const ok = await onSave({
                  gdriveConfig: trimmedFolder
                    ? {
                        remoteName: remoteName.trim() || 'mygdrive',
                        folderInput: trimmedFolder,
                        subpath: useAutoSubfolder ? subpath.trim() : undefined,
                        authMode,
                        clientId: trimmedClientId || undefined,
                        clientSecret: trimmedSecret || undefined,
                        serviceAccountPath: trimmedSa || undefined,
                      }
                    : undefined,
                  originUrl: originUrl.trim() || undefined,
                  thresholdMB: numThreshold,
                  saveAsDefault,
                });
                if (ok) {
                  onClose();
                } else {
                  setErrorMsg('配置保存失败，请检查所填内容或查看底部状态栏日志。');
                }
              } finally {
                setSaving(false);
              }
            }}
            className="px-4 py-1.5 rounded-md font-medium disabled:opacity-60 cursor-pointer"
            style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
          >
            {saving ? '保存中...' : '保存配置'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

// 5. Push Details Modal
function formatSizeBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const PushDetailsModal: React.FC<{
  sessions: PushSessionDetail[];
  onClose: () => void;
}> = ({ sessions, onClose }) => {
  const [selectedId, setSelectedId] = useState<string>(sessions[0]?.id ?? '');
  const current = sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null;

  if (!current) {
    return (
      <ModalShell title="推送明细" onClose={onClose}>
        <div className="p-6 text-center text-[var(--dt-muted)]">本次启动尚未执行过推送操作</div>
      </ModalShell>
    );
  }

  const pushedCount = current.dvcFiles.filter((f) => f.status === 'pushed').length;
  const skippedCount = current.dvcFiles.filter((f) => f.status === 'skipped').length;
  const failedCount = current.dvcFiles.filter((f) => f.status === 'failed').length;
  const completedCount = pushedCount + skippedCount + failedCount;
  const pct =
    current.dvcFiles.length > 0
      ? Math.round((completedCount / current.dvcFiles.length) * 100)
      : current.status === 'running'
        ? 50
        : 100;

  return (
    <ModalShell title="推送实时明细 (Git + Google Drive)" onClose={onClose} wide>
      <div className="space-y-3 max-h-[75vh] flex flex-col">
        {/* Session selector + Status summary */}
        <div className="p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="px-2 py-0.5 rounded-full font-medium text-[11px]"
                style={
                  current.status === 'running'
                    ? { backgroundColor: 'var(--dt-selected)', color: 'var(--dt-accent)' }
                    : current.status === 'success'
                      ? { backgroundColor: 'var(--dt-drive-bg)', color: 'var(--dt-drive)' }
                      : { backgroundColor: 'var(--dt-danger-bg)', color: 'var(--dt-danger)' }
                }
              >
                {current.status === 'running' ? '⏳ 推送进行中...' : current.status === 'success' ? '✓ 推送完成' : '✗ 推送异常'}
              </span>
              <span className="font-mono text-[var(--dt-muted)]">
                开始 {current.startedAt}
                {current.finishedAt ? ` · 结束 ${current.finishedAt}` : ''}
              </span>
            </div>

            {sessions.length > 1 && (
              <select
                value={current.id}
                onChange={(e) => setSelectedId(e.target.value)}
                className="px-2 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-surface)] text-[var(--dt-text)] font-mono text-[11px]"
              >
                {sessions.map((s, idx) => (
                  <option key={s.id} value={s.id}>
                    {idx === 0 ? `最新 (${s.startedAt})` : `历史 (${s.startedAt})`}
                  </option>
                ))}
              </select>
            )}
          </div>

          {current.remoteUrl && (
            <div className="font-mono text-[11px] text-[var(--dt-muted)] break-all">
              Google Drive 目标：<span className="text-[var(--dt-text)]">{current.remoteUrl}</span>
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--dt-text)]">
                DVC 大文件：{completedCount} / {current.dvcFiles.length} 个（新上传 {pushedCount} · 云端已存在跳过 {skippedCount}
                {failedCount > 0 ? ` · 失败 ${failedCount}` : ''}）
              </span>
              <span className="font-mono text-[var(--dt-muted)]">
                {formatSizeBytes(current.uploadedBytes)} / {formatSizeBytes(current.totalBytes)} ({pct}%)
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-[var(--dt-surface)] border border-[var(--dt-border)] overflow-hidden">
              <div
                className="h-full transition-all duration-200"
                style={{
                  width: `${pct}%`,
                  backgroundColor: current.status === 'error' ? 'var(--dt-danger)' : 'var(--dt-drive)',
                }}
              />
            </div>
          </div>

          {current.summaryMessage && (
            <div className="text-[11px] text-[var(--dt-text)] pt-0.5">{current.summaryMessage}</div>
          )}
        </div>

        {/* Itemized DVC Files Table */}
        <div className="flex-1 min-h-[180px] overflow-auto dt-scroll border border-[var(--dt-border)] rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[var(--dt-sidebar)] border-b border-[var(--dt-border)] text-[var(--dt-muted)]">
              <tr>
                <th className="py-2 px-2.5 font-semibold">资产文件</th>
                <th className="py-2 px-2 font-semibold">体积</th>
                <th className="py-2 px-2 font-semibold hidden sm:table-cell">MD5</th>
                <th className="py-2 px-2 font-semibold">状态</th>
                <th className="py-2 px-2.5 font-semibold text-right">耗时</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--dt-border)]">
              {current.dvcFiles.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-[var(--dt-muted)]">
                    本次推送未包含 DVC 大文件
                  </td>
                </tr>
              ) : (
                current.dvcFiles.map((f) => (
                  <tr key={f.dvcFilePath} className="hover:bg-[var(--dt-hover)]">
                    <td className="py-2 px-2.5 font-mono text-[var(--dt-text)]">
                      <div className="truncate max-w-[300px]" title={f.assetPath}>
                        {f.assetPath}
                      </div>
                      {f.error && (
                        <div className="text-[11px] text-[var(--dt-danger)] break-all mt-0.5">{f.error}</div>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono text-[var(--dt-text)] whitespace-nowrap">
                      {f.sizeFormatted}
                    </td>
                    <td className="py-2 px-2 font-mono text-[var(--dt-muted)] hidden sm:table-cell">
                      {f.md5 ? f.md5.slice(0, 8) : '-'}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      {f.status === 'queued' && <span className="text-[var(--dt-muted)]">排队中</span>}
                      {f.status === 'uploading' && (
                        <span style={{ color: 'var(--dt-accent)' }} className="font-medium">
                          ⏳ 上传/校验中...
                        </span>
                      )}
                      {f.status === 'pushed' && (
                        <span style={{ color: 'var(--dt-drive)' }} className="font-medium">
                          ✓ 已上传 Drive
                        </span>
                      )}
                      {f.status === 'skipped' && (
                        <span className="text-[var(--dt-muted)]">⏭ 云端已存在跳过</span>
                      )}
                      {f.status === 'failed' && (
                        <span style={{ color: 'var(--dt-danger)' }} className="font-medium">
                          ✗ 失败
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono text-[var(--dt-muted)] whitespace-nowrap">
                      {typeof f.elapsedMs === 'number'
                        ? f.elapsedMs >= 1000
                          ? `${(f.elapsedMs / 1000).toFixed(1)}s`
                          : `${f.elapsedMs}ms`
                        : '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Git Commits / Bundle Section */}
        <div className="p-2.5 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-1.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-[var(--dt-text)]">
              Git 代码与提交历史：{current.gitRemoteUrl || '未绑定'}
            </div>
            {current.gitBundle && (
              <span
                className="font-mono text-[11px] font-medium"
                style={{
                  color:
                    current.gitBundle.status === 'pushed'
                      ? 'var(--dt-drive)'
                      : current.gitBundle.status === 'failed'
                        ? 'var(--dt-danger)'
                        : 'var(--dt-accent)',
                }}
              >
                {current.gitBundle.status === 'pushed'
                  ? `✓ repo.bundle (${current.gitBundle.sizeFormatted}) 已同步 Drive`
                  : current.gitBundle.status === 'uploading'
                    ? `⏳ repo.bundle ${current.gitBundle.sizeFormatted}`
                    : current.gitBundle.status === 'failed'
                      ? '✗ repo.bundle 上传失败'
                      : '排队打包中...'}
                {typeof current.gitBundle.elapsedMs === 'number'
                  ? ` · ${(current.gitBundle.elapsedMs / 1000).toFixed(1)}s`
                  : ''}
              </span>
            )}
          </div>
          {current.gitBundle?.error && (
            <div className="text-[11px] text-[var(--dt-danger)] break-all">{current.gitBundle.error}</div>
          )}
          {current.gitCommits.length === 0 ? (
            <div className="text-[var(--dt-muted)]">
              {current.gitRemoteUrl ? '没有新的待推送提交' : '当前仅使用本地 Git 历史'}
            </div>
          ) : (
            <div className="space-y-1 max-h-24 overflow-y-auto dt-scroll">
              {current.gitCommits.map((c) => (
                <div key={c.shortSha} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="truncate text-[var(--dt-text)]">
                    <span className="text-[var(--dt-muted)]">{c.shortSha}</span> {c.message}
                  </span>
                  <span
                    style={{
                      color:
                        c.status === 'pushed'
                          ? 'var(--dt-drive)'
                          : c.status === 'failed'
                            ? 'var(--dt-danger)'
                            : 'var(--dt-muted)',
                    }}
                  >
                    {c.status === 'pushed'
                      ? '✓ 已推送'
                      : c.status === 'failed'
                        ? '✗ 失败'
                        : c.status === 'skipped'
                          ? '已跳过'
                          : '待推送'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] font-medium cursor-pointer"
          >
            关闭（后台继续执行）
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

// 6. DriveTree App Self-Update Modal
export const AppUpdateModal: React.FC<{
  initialCheck: AppUpdateCheckResult | null;
  onCheckResult: (res: AppUpdateCheckResult) => void;
  onClose: () => void;
}> = ({ initialCheck, onCheckResult, onClose }) => {
  const [checkInfo, setCheckInfo] = useState<AppUpdateCheckResult | null>(initialCheck);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateResult, setUpdateResult] = useState<AppUpdatePerformResult | null>(null);

  async function handleCheck() {
    setChecking(true);
    try {
      const res = await window.drivetree.app.checkUpdate();
      setCheckInfo(res);
      onCheckResult(res);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    handleCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePerformUpdate() {
    setUpdating(true);
    setUpdateResult(null);
    try {
      const res = await window.drivetree.app.performUpdate();
      setUpdateResult(res);
      if (res.ok) {
        const refreshed = await window.drivetree.app.checkUpdate();
        setCheckInfo(refreshed);
        onCheckResult(refreshed);
      }
    } finally {
      setUpdating(false);
    }
  }

  const canUpdate = Boolean(
    checkInfo?.ok &&
      checkInfo.isGitRepo &&
      checkInfo.behindCount > 0 &&
      !checkInfo.hasLocalChanges &&
      !updateResult?.needsRestart
  );

  return (
    <ModalShell title="DriveTree 软件版本更新（Git）" onClose={onClose} wide>
      <div className="space-y-3">
        {/* Current Version Card */}
        <div className="p-3 rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--dt-text)]">当前本地版本</span>
            <button
              type="button"
              disabled={checking || updating}
              onClick={handleCheck}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--dt-border)] bg-[var(--dt-elevated)] hover:bg-[var(--dt-hover)] disabled:opacity-45 cursor-pointer"
            >
              {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{checking ? '检查中...' : '重新检查更新'}</span>
            </button>
          </div>

          {checkInfo ? (
            <div className="space-y-1 text-[11px] font-mono">
              <div className="flex flex-wrap items-center gap-2 text-[var(--dt-text)]">
                <span className="px-1.5 py-0.5 rounded bg-[var(--dt-surface)] border border-[var(--dt-border)]">
                  分支: {checkInfo.branch || '-'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--dt-surface)] border border-[var(--dt-border)]">
                  SHA: {checkInfo.currentSha || '-'}
                </span>
                {checkInfo.currentDate && <span className="text-[var(--dt-muted)]">{checkInfo.currentDate}</span>}
              </div>
              {checkInfo.currentSubject && (
                <div className="text-[var(--dt-text)] truncate" title={checkInfo.currentSubject}>
                  最近提交：{checkInfo.currentSubject}
                </div>
              )}
              {checkInfo.remoteUrl && (
                <div className="text-[var(--dt-muted)] truncate" title={checkInfo.remoteUrl}>
                  远端仓库：{checkInfo.remoteUrl}
                </div>
              )}
              <div className="text-[var(--dt-muted)] truncate" title={checkInfo.appRoot}>
                安装路径：{checkInfo.appRoot}
              </div>
            </div>
          ) : (
            <div className="text-[var(--dt-muted)] flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>正在读取本地 Git 版本信息...</span>
            </div>
          )}
        </div>

        {/* Local changes warning */}
        {checkInfo?.hasLocalChanges && (
          <div
            className="p-2.5 rounded-lg border flex items-start gap-2"
            style={{
              backgroundColor: 'var(--dt-warn-bg)',
              borderColor: 'var(--dt-warn)',
              color: 'var(--dt-text)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--dt-warn)' }} />
            <div>
              检测到 DriveTree 安装目录存在未提交的本地修改。为防止更新时覆盖改动，自动更新已被保护性锁定；请先清理或提交后再更新。
            </div>
          </div>
        )}

        {/* Check result status */}
        {checkInfo && !checkInfo.ok && (
          <div
            className="p-2.5 rounded-lg border flex items-start gap-2"
            style={{
              backgroundColor: 'var(--dt-danger-bg)',
              borderColor: 'var(--dt-danger)',
              color: 'var(--dt-text)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--dt-danger)' }} />
            <div className="break-all">{checkInfo.error || '检查更新失败'}</div>
          </div>
        )}

        {checkInfo?.ok && checkInfo.behindCount === 0 && !updateResult?.needsRestart && (
          <div
            className="p-2.5 rounded-lg border flex items-center gap-2"
            style={{
              backgroundColor: 'var(--dt-drive-bg)',
              borderColor: 'var(--dt-drive)',
              color: 'var(--dt-text)',
            }}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--dt-drive)' }} />
            <span>当前 DriveTree 已是 Git 最新版本，无需更新。</span>
          </div>
        )}

        {checkInfo?.ok && checkInfo.behindCount > 0 && (
          <div className="space-y-1.5">
            <div className="font-medium flex items-center justify-between">
              <span style={{ color: 'var(--dt-drive)' }}>
                发现 {checkInfo.behindCount} 个待拉取的新提交：
              </span>
              <span className="text-[var(--dt-muted)] text-[11px]">更新将执行 git pull --ff-only 与重新构建</span>
            </div>
            <div className="max-h-44 overflow-y-auto dt-scroll rounded-lg border border-[var(--dt-border)] bg-[var(--dt-sidebar)] divide-y divide-[var(--dt-border)]">
              {checkInfo.incomingCommits.map((c) => (
                <div key={c.shortSha} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="font-mono px-1.5 py-0.5 rounded bg-[var(--dt-surface)] border border-[var(--dt-border)] text-[var(--dt-muted)] shrink-0">
                      {c.shortSha}
                    </span>
                    <span className="truncate text-[var(--dt-text)] font-medium" title={c.subject}>
                      {c.subject}
                    </span>
                  </div>
                  <span className="text-[var(--dt-muted)] shrink-0">{c.relativeTime}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Update execution result */}
        {updateResult && (
          <div
            className="p-2.5 rounded-lg border flex items-start gap-2"
            style={{
              backgroundColor: updateResult.ok ? 'var(--dt-drive-bg)' : 'var(--dt-danger-bg)',
              borderColor: updateResult.ok ? 'var(--dt-drive)' : 'var(--dt-danger)',
              color: 'var(--dt-text)',
            }}
          >
            {updateResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--dt-drive)' }} />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--dt-danger)' }} />
            )}
            <div className="space-y-0.5 break-all">
              <div className="font-semibold">{updateResult.ok ? '更新成功' : '更新失败'}</div>
              <div>{updateResult.error || updateResult.message}</div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--dt-border)]">
          <button
            type="button"
            disabled={updating}
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--dt-border)] hover:bg-[var(--dt-hover)] disabled:opacity-45 cursor-pointer"
          >
            关闭
          </button>

          {canUpdate && (
            <button
              type="button"
              disabled={updating || checking}
              onClick={handlePerformUpdate}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md font-medium disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--dt-accent)', color: 'var(--dt-accent-fg)' }}
            >
              {updating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowDownCircle className="w-3.5 h-3.5" />}
              <span>{updating ? '正在拉取并构建...' : '一键更新并重新构建'}</span>
            </button>
          )}

          {updateResult?.needsRestart && (
            <button
              type="button"
              onClick={() => window.drivetree.app.relaunch()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md font-medium cursor-pointer text-white"
              style={{ backgroundColor: 'var(--dt-drive)' }}
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>立即重启 DriveTree 生效</span>
            </button>
          )}
        </div>
      </div>
    </ModalShell>
  );
};
