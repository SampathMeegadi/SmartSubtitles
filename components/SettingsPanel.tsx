import React from 'react';
import { CloseIcon, SettingsIcon, FeedbackIcon } from './icons';
import ThemeToggle from './ThemeToggle';
import OfflineToggle from './OfflineToggle';

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  isOnline: boolean;
  mode: 'online' | 'offline';
  onToggleMode: () => void;
  onClearHistory: () => void;
  onOpenFeedback: () => void;
}

const SettingsPanel: React.FC<SettingsPanelProps> = ({
  isOpen,
  onClose,
  isOnline,
  mode,
  onToggleMode,
  onClearHistory,
  onOpenFeedback,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 transition-opacity duration-300 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md bg-slate-100/80 dark:bg-slate-900/80 backdrop-blur-lg border border-slate-300 dark:border-slate-700 rounded-2xl shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <header className="flex items-center justify-between p-4 border-b border-slate-300/80 dark:border-slate-700/80">
          <div className="flex items-center gap-3">
            <SettingsIcon className="w-6 h-6 text-slate-700 dark:text-slate-300" />
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-200">Settings</h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close settings"
          >
            <CloseIcon className="w-6 h-6" />
          </button>
        </header>

        <div className="p-4 sm:p-6 space-y-6">
          {/* Appearance Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Appearance</h3>
            <div className="flex items-center justify-between p-3 bg-slate-200/50 dark:bg-slate-800/50 rounded-lg">
              <label className="font-medium text-slate-700 dark:text-slate-300">Theme</label>
              <ThemeToggle />
            </div>
          </div>

          {/* Processing Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Processing</h3>
            <div className="p-3 bg-slate-200/50 dark:bg-slate-800/50 rounded-lg">
                <div className="flex items-center justify-between">
                    <label className="font-medium text-slate-700 dark:text-slate-300">Mode</label>
                    <OfflineToggle isOnline={isOnline} mode={mode} onToggle={onToggleMode} />
                </div>
                {!isOnline && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 text-center">You are currently offline. Only offline processing is available.</p>
                )}
            </div>
          </div>
          
           {/* Data Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Data</h3>
            <div className="flex items-center justify-between p-3 bg-slate-200/50 dark:bg-slate-800/50 rounded-lg">
              <label className="font-medium text-slate-700 dark:text-slate-300">Transcription History</label>
              <button
                onClick={onClearHistory}
                className="px-3 py-1.5 text-sm font-semibold text-red-600 bg-red-500/10 border border-red-500/20 rounded-md hover:bg-red-500/20 transition-colors"
              >
                Clear History
              </button>
            </div>
          </div>

           {/* Support Section */}
           <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Support</h3>
             <button
                onClick={onOpenFeedback}
                className="w-full flex items-center justify-between p-3 bg-slate-200/50 dark:bg-slate-800/50 rounded-lg hover:bg-slate-300/50 dark:hover:bg-slate-700/50 transition-colors"
              >
              <span className="font-medium text-slate-700 dark:text-slate-300">Submit Feedback</span>
              <FeedbackIcon className="w-5 h-5 text-slate-500 dark:text-slate-400" />
            </button>
          </div>

        </div>
      </div>
    </div>
  );
};

export default SettingsPanel;
