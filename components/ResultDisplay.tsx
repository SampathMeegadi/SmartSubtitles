import React, { useRef, useEffect, useState } from 'react';
import type { TranscriptionResult, DialogueLine } from '../types';
import { LanguageIcon, ConfidenceIcon, UserGroupIcon, DownloadIcon } from './icons';
import ClipboardCopy from './ClipboardCopy';

// A card to display a single statistic
const StatCard: React.FC<{
    icon: React.ReactNode;
    label: string;
    value: string | number;
    colorClass: string;
}> = ({ icon, label, value, colorClass }) => (
    <div className="flex-1 min-w-[150px] p-4 bg-slate-200/30 dark:bg-slate-800/50 rounded-xl flex items-center gap-4">
        <div className={`w-12 h-12 flex-shrink-0 flex items-center justify-center rounded-lg ${colorClass}`}>
            {icon}
        </div>
        <div>
            <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
            <p className="text-lg font-bold text-slate-800 dark:text-slate-200">{value}</p>
        </div>
    </div>
);

// Display for the dialogue
const DialogueDisplay: React.FC<{ dialogue: DialogueLine[] }> = ({ dialogue }) => {
    const scrollContainerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
        }
    }, [dialogue]);
    
    const dialogueToString = () => {
        return dialogue.map(line => `${line.speaker}: ${line.native} (${line.roman})`).join('\n');
    };

    const speakerColors = [
        'text-sky-600 dark:text-sky-400',
        'text-emerald-600 dark:text-emerald-400',
        'text-amber-600 dark:text-amber-400',
        'text-rose-600 dark:text-rose-400',
        'text-indigo-600 dark:text-indigo-400',
        'text-pink-600 dark:text-pink-400',
    ];
    const speakerBgColors = [
        'bg-sky-500/10',
        'bg-emerald-500/10',
        'bg-amber-500/10',
        'bg-rose-500/10',
        'bg-indigo-500/10',
        'bg-pink-500/10',
    ];

    const getSpeakerNumber = (speakerLabel: string): number => {
        const match = speakerLabel.match(/\d+/);
        return match ? parseInt(match[0], 10) : 0;
    };
    
    return (
        <div className="relative bg-white/50 dark:bg-slate-900/50 p-4 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-800">
            <ClipboardCopy textToCopy={dialogueToString()} />
            <h3 className="text-xl font-bold mb-4 text-slate-800 dark:text-slate-200">Transcription</h3>
            <div ref={scrollContainerRef} className="space-y-4 max-h-[50vh] overflow-y-auto pr-2 scroll-smooth">
                {dialogue.map((line, index) => {
                    const speakerNum = getSpeakerNumber(line.speaker);
                    const colorIndex = (speakerNum - 1) % speakerColors.length;
                    const colorClass = speakerColors[colorIndex] || speakerColors[0];
                    const bgColorClass = speakerBgColors[colorIndex] || speakerBgColors[0];

                    return (
                        <div key={index} className={`p-4 rounded-lg ${bgColorClass}`}>
                            <p className={`font-bold text-sm mb-2 ${colorClass}`}>{line.speaker}</p>
                            <p className="text-base text-slate-800 dark:text-slate-200 font-medium">{line.native}</p>
                            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 italic">{line.roman}</p>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

const AudioPlayer: React.FC<{ file: File }> = ({ file }) => {
    const [url, setUrl] = useState<string | null>(null);

    useEffect(() => {
        const objectUrl = URL.createObjectURL(file);
        setUrl(objectUrl);
        return () => {
            URL.revokeObjectURL(objectUrl);
        };
    }, [file]);

    if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) return null;

    return (
        <div className="bg-slate-100 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
            <p className="text-sm font-semibold text-slate-500 dark:text-slate-400 mb-2">Original Audio</p>
            {url && <audio controls src={url} className="w-full h-10" />}
        </div>
    );
};

const DownloadOptions: React.FC<{ result: TranscriptionResult; fileName: string }> = ({ result, fileName }) => {
    
    const downloadFile = (content: string, type: 'txt' | 'json') => {
        const blob = new Blob([content], { type: type === 'json' ? 'application/json' : 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const baseName = fileName.replace(/\.[^/.]+$/, "");
        a.href = url;
        a.download = `${baseName}_transcription.${type}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const handleDownloadTxt = () => {
        const textContent = result.dialogue.map(line => `${line.speaker}:\n${line.native}\n(${line.roman})\n`).join('\n');
        downloadFile(textContent, 'txt');
    };

    const handleDownloadJson = () => {
        downloadFile(JSON.stringify(result, null, 2), 'json');
    };

    return (
        <div className="flex gap-2 mt-4 justify-end">
             <button
                onClick={handleDownloadTxt}
                className="flex items-center gap-2 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
             >
                 <DownloadIcon className="w-4 h-4" />
                 Text
             </button>
             <button
                onClick={handleDownloadJson}
                className="flex items-center gap-2 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
             >
                 <DownloadIcon className="w-4 h-4" />
                 JSON
             </button>
        </div>
    );
}

// Main component
const ResultDisplay: React.FC<{ result: TranscriptionResult; sourceFile?: File | null }> = ({ result, sourceFile }) => {
  return (
    <div className="space-y-6">
        {/* Stats Section */}
        <div className="flex flex-wrap gap-4">
            <StatCard 
                icon={<LanguageIcon className="w-7 h-7" />} 
                label="Language" 
                value={result.detected_language} 
                colorClass="bg-blue-500/20 text-blue-600 dark:text-blue-300" 
            />
            <StatCard 
                icon={<UserGroupIcon className="w-7 h-7" />} 
                label="Speakers" 
                value={result.speaker_count} 
                colorClass="bg-purple-500/20 text-purple-600 dark:text-purple-300"
            />
             <StatCard 
                icon={<ConfidenceIcon className="w-7 h-7" />} 
                label="Confidence" 
                value={`${(result.confidence_score * 100).toFixed(0)}%`}
                colorClass="bg-green-500/20 text-green-600 dark:text-green-300"
            />
        </div>

        {/* Audio Player Section */}
        {sourceFile && (
            <AudioPlayer file={sourceFile} />
        )}

        {/* Dialogue Section */}
        {result.dialogue && result.dialogue.length > 0 && (
            <div>
                <DialogueDisplay dialogue={result.dialogue} />
                <DownloadOptions result={result} fileName={sourceFile?.name || 'transcript'} />
            </div>
        )}
    </div>
  );
};

export default ResultDisplay;