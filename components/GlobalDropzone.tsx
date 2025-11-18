import React from 'react';
import { UploadIcon } from './icons';

interface GlobalDropzoneProps {
  isWrongFileType: boolean;
}

const GlobalDropzone: React.FC<GlobalDropzoneProps> = ({ isWrongFileType }) => {
  const baseClasses = "fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-900/90 backdrop-blur-sm transition-opacity duration-300 animate-fade-in";
  const borderColor = isWrongFileType ? 'border-red-500' : 'border-cyan-500';
  const textColor = isWrongFileType ? 'text-red-400' : 'text-cyan-400';
  const text = isWrongFileType ? "Invalid file type. Please drop an audio, video, image, or document file." : "Drop your file anywhere";

  return (
    <div className={`${baseClasses}`}>
        <div className={`w-3/4 max-w-2xl h-64 border-4 border-dashed ${borderColor} rounded-2xl flex flex-col items-center justify-center pointer-events-none`}>
            <UploadIcon className={`w-20 h-20 mb-4 ${textColor}`} />
            <p className={`text-2xl font-bold ${textColor}`}>{text}</p>
        </div>
    </div>
  );
};

export default GlobalDropzone;