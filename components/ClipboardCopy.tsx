import React, { useState } from 'react';
import { CopyIcon, CheckIcon } from './icons';

interface ClipboardCopyProps {
  textToCopy: string;
}

const ClipboardCopy: React.FC<ClipboardCopyProps> = ({ textToCopy }) => {
  const [isCopied, setIsCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(textToCopy).then(() => {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    });
  };

  return (
    <button
      onClick={handleCopy}
      className="absolute top-3 right-3 p-2 rounded-full bg-slate-300/50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-400 hover:bg-slate-400/50 dark:hover:bg-slate-700/50 transition-all duration-200"
      aria-label="Copy to clipboard"
      title="Copy to clipboard"
    >
      {isCopied ? (
        <CheckIcon className="w-5 h-5 text-green-500" />
      ) : (
        <CopyIcon className="w-5 h-5" />
      )}
    </button>
  );
};

export default ClipboardCopy;