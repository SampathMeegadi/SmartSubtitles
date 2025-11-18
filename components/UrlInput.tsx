import React, { useState } from 'react';
import { LinkIcon } from './icons';

interface UrlInputProps {
  onProcessUrl: (url: string) => void;
  disabled: boolean;
}

const UrlInput: React.FC<UrlInputProps> = ({ onProcessUrl, disabled }) => {
  const [url, setUrl] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onProcessUrl(url);
  };

  return (
    <div className="w-full max-w-lg mx-auto flex flex-col items-center justify-center space-y-6 min-h-[14rem]">
      <form onSubmit={handleSubmit} className="w-full space-y-6 text-center">
        <div className="relative w-full">
          <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none">
            <LinkIcon className="w-5 h-5 text-slate-400" />
          </div>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/audio.mp3"
            disabled={disabled}
            required
            className="w-full pl-12 pr-4 py-3 text-base sm:text-lg text-slate-800 dark:text-slate-200 bg-slate-500/5 dark:bg-white/5 border border-slate-400/50 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500 transition shadow-inner shadow-black/5"
          />
        </div>
        <button
          type="submit"
          disabled={disabled || !url.trim()}
          className="group relative w-full sm:w-auto inline-flex items-center justify-center px-8 py-3 text-base sm:text-lg font-bold text-white transition-all duration-200 bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 dark:hover:bg-white focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-slate-50 dark:focus:ring-offset-slate-950 focus:ring-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="absolute -inset-0.5 -z-10 bg-gradient-to-r from-cyan-500 to-purple-600 rounded-xl blur opacity-75 group-hover:opacity-100 transition duration-1000 group-hover:duration-200 animate-tilt"></div>
          Process URL
        </button>
      </form>
    </div>
  );
};

export default UrlInput;