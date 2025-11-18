import React from 'react';

interface OfflineToggleProps {
  isOnline: boolean;
  mode: 'online' | 'offline';
  onToggle: () => void;
}

const OfflineToggle: React.FC<OfflineToggleProps> = ({ isOnline, mode, onToggle }) => {
  const isChecked = mode === 'offline';

  return (
    <div className="flex items-center space-x-2" title={isOnline ? `Switch to ${isChecked ? 'Online' : 'Offline'} mode` : 'You are offline. Using offline mode.'}>
      <span className={`text-sm font-medium ${!isChecked ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-500 dark:text-slate-400'}`}>
        Online
      </span>
      <button
        onClick={onToggle}
        disabled={!isOnline}
        role="switch"
        aria-checked={isChecked}
        className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900 ${
          isChecked ? 'bg-slate-600' : 'bg-cyan-600'
        } ${!isOnline ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
            isChecked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
      <span className={`text-sm font-medium ${isChecked ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-500 dark:text-slate-400'}`}>
        Offline
      </span>
    </div>
  );
};

export default OfflineToggle;
