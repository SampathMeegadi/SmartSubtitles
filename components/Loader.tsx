import React from 'react';

interface LoaderProps {
  fileName?: string | null;
  message?: string;
}

const Loader: React.FC<LoaderProps> = ({ fileName, message }) => {
  return (
    <div className="flex flex-col items-center justify-center space-y-4 py-10">
      <div className="flex items-center justify-center space-x-2">
          <div className="w-4 h-4 rounded-full bg-cyan-500 animate-pulse [animation-delay:-0.3s]"></div>
          <div className="w-4 h-4 rounded-full bg-cyan-500 animate-pulse [animation-delay:-0.15s]"></div>
          <div className="w-4 h-4 rounded-full bg-cyan-500 animate-pulse"></div>
      </div>
      <div className="text-center mt-4">
        <p className="text-slate-600 dark:text-slate-300 font-medium text-lg">{message || 'Analyzing File...'}</p>
        {fileName && <p className="text-slate-500 dark:text-slate-400 text-sm mt-1 truncate max-w-xs">{fileName}</p>}
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 max-w-xs mx-auto">
          We're using advanced, high-accuracy models. This can take a moment, especially for large files. Thanks for your patience!
        </p>
      </div>
    </div>
  );
};

export default Loader;