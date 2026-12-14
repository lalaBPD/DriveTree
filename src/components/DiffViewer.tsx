import React from 'react';

interface DiffViewerProps {
  diffText: string;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ diffText }) => {
  const lines = diffText.split(/\r?\n/);

  return (
    <div className="font-mono text-xs leading-5 whitespace-pre-wrap break-all">
      {lines.map((line, idx) => {
        if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') || line.startsWith('index ')) {
          return (
            <div key={idx} className="px-2 py-0.5 text-[var(--dt-muted)] opacity-80">
              {line}
            </div>
          );
        }
        if (line.startsWith('@@')) {
          return (
            <div
              key={idx}
              className="px-2 py-0.5 font-semibold"
              style={{ color: 'var(--dt-diff-hunk)', backgroundColor: 'var(--dt-elevated)' }}
            >
              {line}
            </div>
          );
        }
        if (line.startsWith('+')) {
          return (
            <div
              key={idx}
              className="px-2 py-0.5"
              style={{ backgroundColor: 'var(--dt-diff-add-bg)', color: 'var(--dt-diff-add-text)' }}
            >
              {line}
            </div>
          );
        }
        if (line.startsWith('-')) {
          return (
            <div
              key={idx}
              className="px-2 py-0.5"
              style={{ backgroundColor: 'var(--dt-diff-del-bg)', color: 'var(--dt-diff-del-text)' }}
            >
              {line}
            </div>
          );
        }
        return (
          <div key={idx} className="px-2 py-0.5 text-[var(--dt-text)] opacity-85">
            {line || ' '}
          </div>
        );
      })}
    </div>
  );
};
