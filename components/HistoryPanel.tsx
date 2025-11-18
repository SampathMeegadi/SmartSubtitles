import React from 'react';
import type { HistoryItem } from '../types';
import { CloseIcon } from './icons';

interface HistoryPanelProps {
  isOpen: boolean;
  onClose: () => void;
  history: HistoryItem[];
  onView: (item: HistoryItem) => void;
}

const HistoryPanel: React.FC<HistoryPanelProps> = ({ isOpen, onClose, history, onView }) => {
  const formatDate = (isoString: string) => {
    return new Date(isoString).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  };

  return (
    <>
      <div 
        className={`fixed inset-0 bg-black/60 z-40 transition-opacity duration-300 ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
      />
      <aside className={`fixed top-0 right-0 h-full w-full sm:max-w-md bg-slate-100 dark:bg-slate-900 shadow-2xl z-50 transform transition-transform duration-300 ease-in-out ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}>
        <div className="flex flex-col h-full">
          <header className="flex items-center justify-between p-4 border-b border-slate-300 dark:border-slate-800">
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-200">History</h2>
            <button 
              onClick={onClose}
              className="p-2 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
              aria-label="Close history panel"
            >
              <CloseIcon className="w-6 h-6 text-slate-600 dark:text-slate-400" />
            </button>
          </header>

          <div className="flex-grow overflow-y-auto p-4 space-y-3">
            {history.length === 0 ? (
              <div className="text-center text-slate-500 dark:text-slate-400 py-10">
                <p>No history yet.</p>
                <p className="text-sm">Your processed files will appear here.</p>
              </div>
            ) : (
              history.map(item => (
                <div 
                  key={item.id} 
                  onClick={() => onView(item)}
                  className="p-4 rounded-lg bg-white dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 cursor-pointer hover:bg-slate-200/50 dark:hover:bg-slate-800 hover:border-cyan-500 dark:hover:border-cyan-500 transition-all"
                >
                  <p className="font-semibold text-cyan-600 dark:text-cyan-400 truncate">{item.fileName}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-400">{item.detected_language}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-500 mt-1">{formatDate(item.timestamp)}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </aside>
    </>
  );
};

export default HistoryPanel;