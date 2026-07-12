import { useConnectionStore } from '../../stores/connectionStore';

export function StatusBar() {
  const activeConnection = useConnectionStore((s) => s.activeConnection);

  return (
    <div className="flex items-center justify-between px-3 py-1 bg-surface-1 border-t border-border text-[10px] text-text-muted select-none">
      <div className="flex items-center gap-3">
        {activeConnection ? (
          <span className="flex items-center gap-1">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-green" />
            Session Connected
          </span>
        ) : (
          <span>Ready</span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <span>FilePilot Shell v0.1.0</span>
      </div>
    </div>
  );
}
