import { useState, useEffect } from 'react';
import { X, Loader2, Image as ImageIcon } from 'lucide-react';
import * as api from '../../lib/tauri-api';

interface ImagePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectionId: string;
  filePath: string;
  fileName: string;
}

export function ImagePreviewModal({
  isOpen,
  onClose,
  connectionId,
  filePath,
  fileName,
}: ImagePreviewModalProps) {
  const [loading, setLoading] = useState(true);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setError(null);
    setSrc(null);

    api.readFileBinary(connectionId, filePath)
      .then((base64Data) => {
        const ext = fileName.split('.').pop()?.toLowerCase() || 'png';
        const mime = ext === 'svg' ? 'image/svg+xml' : `image/${ext}`;
        setSrc(`data:${mime};base64,${base64Data}`);
        setLoading(false);
      })
      .catch((err) => {
        setError(String(err));
        setLoading(false);
      });
  }, [isOpen, connectionId, filePath, fileName]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="flex flex-col max-w-4xl w-full max-h-[90vh] bg-surface-1 border border-border rounded-xl overflow-hidden shadow-2xl animate-scale-in">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-surface-2 border-b border-border shrink-0">
          <div className="min-w-0">
            <h3 className="text-xs font-bold text-text-primary flex items-center gap-2">
              <ImageIcon size={14} className="text-[#00b857]" />
              <span className="truncate">{fileName}</span>
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md hover:bg-surface-3 text-text-muted hover:text-text-primary transition-colors border-none bg-transparent cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 bg-[#00141d] flex items-center justify-center p-4 overflow-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 text-text-muted">
              <Loader2 size={24} className="animate-spin text-[#00b857]" />
              <span className="text-xs">Loading image...</span>
            </div>
          ) : error ? (
            <div className="text-center p-6">
              <span className="text-xs text-accent-red block font-semibold mb-1">Failed to load image</span>
              <span className="text-[10px] text-text-muted block max-w-sm">{error}</span>
            </div>
          ) : (
            <img
              src={src || ''}
              alt={fileName}
              className="max-w-full max-h-[70vh] object-contain rounded shadow-lg select-none"
            />
          )}
        </div>
      </div>
    </div>
  );
}
