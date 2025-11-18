import React from 'react';
import { LogoIcon } from './icons';

interface ApiKeySelectorProps {
  onKeySelected: () => void;
}

const ApiKeySelector: React.FC<ApiKeySelectorProps> = ({ onKeySelected }) => {
  const handleSelectKey = async () => {
    try {
      // @ts-ignore
      await window.aistudio.openSelectKey();
      // Optimistically assume key selection was successful to avoid race conditions
      onKeySelected();
    } catch (error) {
      console.error("Error opening API key selection dialog:", error);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center text-center p-8 animate-fade-in">
      <LogoIcon className="w-16 h-16 text-cyan-500 mb-4" />
      <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-slate-200">Welcome to SmartSubtitles</h1>
      <p className="mt-2 text-base text-slate-600 dark:text-slate-400 max-w-md">
        To use the advanced online processing features powered by SmartSubtitles Technology, you need to select an API key.
      </p>
      <div className="mt-6 w-full max-w-xs">
        <button
          onClick={handleSelectKey}
          className="group relative w-full inline-flex items-center justify-center px-8 py-3 text-lg font-bold text-white transition-all duration-200 bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 dark:hover:bg-white focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-slate-50 dark:focus:ring-offset-slate-950 focus:ring-cyan-500"
        >
          <div className="absolute -inset-0.5 -z-10 bg-gradient-to-r from-cyan-500 to-purple-600 rounded-xl blur opacity-75 group-hover:opacity-100 transition duration-1000 group-hover:duration-200 animate-tilt"></div>
          Select API Key to Get Started
        </button>
      </div>
      <p className="mt-4 text-xs text-slate-500">
        Your key is stored securely and is only used to communicate with the SmartSubtitles Technology platform.
      </p>
    </div>
  );
};

export default ApiKeySelector;