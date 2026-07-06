import { useEffect, useState, useRef } from 'react';
import { useModalStore } from '../../stores/modalStore';
import { AlertCircle, HelpCircle, Check, X } from 'lucide-react';

export function CustomModalContainer() {
  const { confirmConfig, promptConfig, closeConfirm, closePrompt } = useModalStore();
  const [promptValue, setPromptValue] = useState('');
  const promptInputRef = useRef<HTMLInputElement>(null);

  // Sync state and focus when prompt opens
  useEffect(() => {
    if (promptConfig) {
      setPromptValue(promptConfig.defaultValue || '');
      setTimeout(() => {
        promptInputRef.current?.focus();
        promptInputRef.current?.select();
      }, 50);
    }
  }, [promptConfig]);

  // Keyboard accessibility
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (confirmConfig) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeConfirm(false);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          closeConfirm(true);
        }
      } else if (promptConfig) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closePrompt(null);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          closePrompt(promptValue);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmConfig, promptConfig, promptValue, closeConfirm, closePrompt]);

  return (
    <>
      {/* Confirm Modal */}
      {confirmConfig && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-fade-in" onClick={() => closeConfirm(false)} />
          
          {/* Card */}
          <div className="relative w-full max-w-sm bg-surface-1 border border-border rounded-xl shadow-2xl p-5 text-left space-y-4 animate-scale-in">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-brand-500/10 text-brand-500 shrink-0">
                <HelpCircle size={20} />
              </div>
              <h3 className="text-sm font-bold text-text-primary uppercase tracking-wider">
                {confirmConfig.title}
              </h3>
            </div>
            
            <p className="text-xs text-text-secondary leading-relaxed">
              {confirmConfig.message}
            </p>
            
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <button
                onClick={() => closeConfirm(false)}
                className="px-3 py-1.5 rounded-lg border border-border text-[11px] font-semibold text-text-secondary hover:text-text-primary hover:bg-surface-hover cursor-pointer transition-all flex items-center gap-1"
              >
                <X size={12} />
                Cancel
              </button>
              <button
                onClick={() => closeConfirm(true)}
                className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-500 text-[11px] font-semibold text-white cursor-pointer shadow-lg shadow-brand-600/15 hover:shadow-brand-500/25 transition-all flex items-center gap-1"
              >
                <Check size={12} />
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt Modal */}
      {promptConfig && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-fade-in" onClick={() => closePrompt(null)} />
          
          {/* Card */}
          <div className="relative w-full max-w-sm bg-surface-1 border border-border rounded-xl shadow-2xl p-5 text-left space-y-4 animate-scale-in">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[#00b857]/10 text-[#00b857] shrink-0">
                <AlertCircle size={20} />
              </div>
              <h3 className="text-sm font-bold text-text-primary uppercase tracking-wider">
                {promptConfig.title}
              </h3>
            </div>
            
            <div className="space-y-1.5">
              <label className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">
                {promptConfig.message}
              </label>
              <input
                ref={promptInputRef}
                type="text"
                value={promptValue}
                onChange={(e) => setPromptValue(e.target.value)}
                placeholder={promptConfig.placeholder || 'Type here...'}
                className="w-full bg-surface-2 border border-border hover:border-brand-500/30 focus:border-brand-500 focus:outline-none rounded-lg px-3 py-2 text-xs text-text-primary transition-all"
              />
            </div>
            
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <button
                onClick={() => closePrompt(null)}
                className="px-3 py-1.5 rounded-lg border border-border text-[11px] font-semibold text-text-secondary hover:text-text-primary hover:bg-surface-hover cursor-pointer transition-all flex items-center gap-1"
              >
                <X size={12} />
                Cancel
              </button>
              <button
                onClick={() => closePrompt(promptValue)}
                className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-500 text-[11px] font-semibold text-white cursor-pointer shadow-lg shadow-brand-600/15 hover:shadow-brand-500/25 transition-all flex items-center gap-1"
              >
                <Check size={12} />
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
