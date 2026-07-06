import { useTransferStore } from '../../stores/transferStore';
import { useConnectionStore } from '../../stores/connectionStore';
import { formatSpeed } from '../../lib/formatters';

export function StatusBar() {
  const transfers = useTransferStore((s) => s.transfers);
  const activeConnection = useConnectionStore((s) => s.activeConnection);

  const activeTransfers = Array.from(transfers.values());
  const totalSpeed = activeTransfers.reduce((sum, t) => sum + t.speed_bps, 0);

  return (
    <div className="flex items-center justify-between px-3 py-1 bg-surface-1 border-t border-border text-[10px] text-text-muted">
      <div className="flex items-center gap-3">
        {activeTransfers.length > 0 ? (
          <>
            <span className="flex items-center gap-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-cyan animate-pulse" />
              {activeTransfers.length} transfer{activeTransfers.length !== 1 ? 's' : ''} active
            </span>
            <span>{formatSpeed(totalSpeed)}</span>
          </>
        ) : (
          <span>Ready</span>
        )}
      </div>
      <div className="flex items-center gap-3">
        {activeConnection && (
          <span className="flex items-center gap-1">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-green" />
            Connected
          </span>
        )}
        <span>FilePilot v0.1.0</span>
      </div>
    </div>
  );
}
