import React, { useRef } from 'react';
import { UploadIcon, CloseIcon } from './icons';

interface FileUploaderProps {
  onFileSelect: (file: File) => void;
  onFileClear: () => void;
  disabled: boolean;
  isDragging: boolean;
  fileName: string | null;
}

const FileUploader: React.FC<FileUploaderProps> = ({ onFileSelect, onFileClear, disabled, isDragging, fileName }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onFileSelect(file);
    }
  };

  const handleClick = () => {
    fileInputRef.current?.click();
  };
  
  const baseClasses = "relative flex flex-col items-center justify-center w-full min-h-[12rem] sm:min-h-[14rem] border-2 border-dashed rounded-2xl transition-all duration-300 group shadow-lg shadow-black/5";
  const idleClasses = "bg-slate-500/5 dark:bg-white/5 border-slate-400/50 dark:border-white/10 hover:border-cyan-500/80 dark:hover:border-cyan-400/80 hover:bg-cyan-500/5 dark:hover:bg-cyan-400/5 cursor-pointer";
  const draggingClasses = "border-cyan-400 bg-cyan-500/10 dark:bg-cyan-900/30 scale-105 shadow-2xl shadow-cyan-500/20";
  const disabledClasses = "bg-slate-500/5 dark:bg-white/5 border-slate-400/30 dark:border-white/10 cursor-not-allowed opacity-60";
  const fileSelectedClasses = "bg-green-500/5 dark:bg-green-400/5 border-green-500/50 dark:border-green-400/20";

  const getContainerClasses = () => {
    if (disabled) return disabledClasses;
    if (isDragging) return draggingClasses;
    if (fileName) return fileSelectedClasses;
    return idleClasses;
  };

  return (
    <div className="w-full max-w-lg mx-auto">
      <div
        onClick={disabled || fileName ? undefined : handleClick}
        className={`${baseClasses} ${getContainerClasses()}`}
      >
        <div className="absolute top-0 left-0 w-full h-full rounded-2xl overflow-hidden transition-all duration-300 ${isDragging ? 'shadow-[inset_0_0_20px_0px] shadow-cyan-500/50' : ''}"></div>

        <div className="relative flex flex-col items-center justify-center text-center px-4 py-8">
            {fileName ? (
                 <>
                    <p className="font-semibold text-base sm:text-lg text-green-600 dark:text-green-400 break-all px-8">{fileName}</p>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Ready for processing</p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onFileClear();
                      }}
                      className="absolute top-3 right-3 p-1.5 rounded-full bg-slate-500/10 dark:bg-white/5 text-slate-500 dark:text-slate-400 hover:bg-red-500/10 dark:hover:bg-red-400/10 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                      aria-label="Remove file"
                    >
                      <CloseIcon className="w-5 h-5" />
                    </button>
                 </>
            ) : (
                <>
                    <div className={`w-16 h-16 mb-4 flex items-center justify-center rounded-full bg-slate-500/5 dark:bg-white/5 group-hover:bg-cyan-500/10 dark:group-hover:bg-cyan-400/10 border border-slate-400/20 dark:border-white/10 group-hover:border-cyan-500/30 dark:group-hover:border-cyan-400/30 transition-all duration-300 ${isDragging ? '-translate-y-2' : ''}`}>
                      <UploadIcon className={`w-8 h-8 transition-colors duration-300 ${disabled ? 'text-slate-500' : 'text-slate-500 dark:text-slate-400 group-hover:text-cyan-500 dark:group-hover:text-cyan-400'}`} />
                    </div>
                    <p className="mb-2 text-base sm:text-lg text-slate-700 dark:text-slate-300"><span className="font-semibold text-cyan-600 dark:text-cyan-400">Click to upload</span> or drag and drop</p>
                    <p className="text-sm text-slate-500 dark:text-slate-500">Audio, Video, Image, PDF, or Text files</p>
                </>
            )}
        </div>
        <input
          ref={fileInputRef}
          id="dropzone-file"
          type="file"
          className="hidden"
          onChange={handleFileChange}
          accept="audio/*,video/*,image/*,application/pdf,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={disabled}
        />
      </div>
    </div>
  );
};

export default FileUploader;