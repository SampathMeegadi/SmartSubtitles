
import React, { useState, useCallback, useRef, useEffect } from 'react';
import type { TranscriptionResult, HistoryItem } from './types';
import { processFile as processFileOnline } from './services/geminiService';
import { transcribeOffline, modelLoadingProgress } from './services/offlineService';
import FileUploader from './components/AudioUploader';
import ResultDisplay from './components/ResultDisplay';
import Loader from './components/Loader';
import AudioRecorder from './components/AudioRecorder';
import { UploadIcon, MicrophoneIcon, HistoryIcon, SettingsIcon, LinkIcon, LogoIcon } from './components/icons';
import GlobalDropzone from './components/GlobalDropzone';
import HistoryPanel from './components/HistoryPanel';
import SettingsPanel from './components/SettingsPanel';
import { useTheme } from './hooks/useTheme';
import { useLocalStorage } from './hooks/useLocalStorage';
import FeedbackModal from './components/FeedbackModal';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import UrlInput from './components/UrlInput';

type InputMode = 'upload' | 'record' | 'url';
type AppState = 'idle' | 'loading' | 'error' | 'result';
type ProcessingMode = 'online' | 'offline';


const PlatformInstructions: React.FC<{
  onGoToUpload: () => void;
  onReset: () => void;
}> = ({ onGoToUpload, onReset }) => {
  return (
    <div className="mt-8 max-w-xl mx-auto bg-blue-500/10 border border-blue-500/30 text-blue-800 dark:text-blue-200 px-4 py-5 rounded-lg text-center flex flex-col items-center gap-4 animate-fade-in">
      <div className="text-left w-full">
        <strong className="font-bold block text-lg mb-2">How to Process Platform Links</strong>
        <p className="text-sm">
          For technical and policy reasons, we can't process content directly from sites like YouTube or Vimeo.
        </p>
        <p className="text-sm mt-2">
          To get your transcription, please follow these two simple steps:
        </p>
        <ol className="list-decimal list-inside text-sm mt-3 space-y-3">
          <li className="space-y-2">
            <strong>Download the audio:</strong> Use a third-party service of your choice to download the audio from the platform link.
            <div className="p-3 bg-blue-500/10 rounded-md text-xs">
              Search online for a "YouTube to MP3" or "Vimeo downloader" to find a suitable tool.
            </div>
          </li>
          <li>
            <strong>Upload the file:</strong> Once downloaded, click below to switch to the upload tab and select your new audio file.
            <button
              onClick={onGoToUpload}
              className="mt-2 inline-flex items-center justify-center w-full px-4 py-2 bg-blue-500/20 hover:bg-blue-500/30 text-blue-800 dark:text-blue-200 rounded-lg font-semibold transition-colors"
            >
              I have the file, go to Upload
            </button>
          </li>
        </ol>
      </div>
      <button
        onClick={onReset}
        className="px-4 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-500/10 rounded-md transition-colors mt-2"
        aria-label="Start over"
      >
        Start Over
      </button>
    </div>
  );
};

const FetchErrorInstructions: React.FC<{
  errorMessage: string;
  onGoToUpload: () => void;
  onReset: () => void;
}> = ({ errorMessage, onGoToUpload, onReset }) => {
  return (
    <div className="mt-8 max-w-xl mx-auto bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 px-4 py-5 rounded-lg text-center flex flex-col items-center gap-4 animate-fade-in">
      <div className="text-left w-full">
        <strong className="font-bold block text-lg mb-2">Unable to Fetch File Directly</strong>
        <div className="text-sm bg-amber-500/10 p-3 rounded-md mb-3 space-y-1">
          <p><strong>Error Details:</strong></p>
          <p>{errorMessage}</p>
        </div>
        <p className="text-sm mt-2">
          This commonly happens due to the remote server's security settings (CORS policy), which prevent direct downloads from other websites.
        </p>
        <p className="text-sm mt-2">
          Please follow these two steps instead:
        </p>
        <ol className="list-decimal list-inside text-sm mt-3 space-y-3">
          <li>
            <strong>Download the file to your device:</strong> Open the URL in a new browser tab and save the file to your computer.
          </li>
          <li>
            <strong>Upload the downloaded file:</strong> Once saved, click below to switch to the upload tab and select your new file.
            <button
              onClick={onGoToUpload}
              className="mt-2 inline-flex items-center justify-center w-full px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-200 rounded-lg font-semibold transition-colors"
            >
              I have the file, go to Upload
            </button>
          </li>
        </ol>
      </div>
      <button
        onClick={onReset}
        className="px-4 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-500/10 rounded-md transition-colors mt-2"
        aria-label="Start over"
      >
        Start Over
      </button>
    </div>
  );
};

const isValidFileTypeByMime = (mimeType: string): boolean => {
    if (!mimeType) return false;
    const prefixes = ['audio/', 'video/', 'text/', 'image/'];
    if (prefixes.some(p => mimeType.startsWith(p))) {
        return true;
    }
    const exactMatches = [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ];
    return exactMatches.includes(mimeType);
};


const App: React.FC = () => {
  useTheme();
  const isOnline = useOnlineStatus();
  const [inputMode, setInputMode] = useState<InputMode>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [result, setResult] = useState<TranscriptionResult | null>(null);
  const [appState, setAppState] = useState<AppState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [processingMode, setProcessingMode] = useState<ProcessingMode>('online');
  const [offlineModelProgress, setOfflineModelProgress] = useState(0);
  const [isModelLoading, setIsModelLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [platformUrl, setPlatformUrl] = useState<string | null>(null);
  const [isFetchError, setIsFetchError] = useState(false);
  
  const [isDragging, setIsDragging] = useState(false);
  const [isWrongFileType, setIsWrongFileType] = useState(false);
  const dragCounter = useRef(0);
  
  const [history, setHistory] = useLocalStorage<HistoryItem[]>('transcriptionHistory', []);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOnline) {
      setProcessingMode('offline');
    }
  }, [isOnline]);
  
  const handleFileSelect = useCallback((file: File) => {
    if (!isValidFileTypeByMime(file.type)) {
        setError(`Invalid File Type: "${file.name}" is not supported. Please upload a valid audio, video, image, or document file.`);
        setAppState('error');
        setSelectedFile(null);
        return;
    }
    setSelectedFile(file);
    setResult(null);
    setError(null);
    setAppState('idle');
  }, []);

  const handleRecordingComplete = useCallback((file: File) => {
      handleFileSelect(file);
      // Automatically switch to upload mode so the user sees the file and the "Process" button
      setInputMode('upload');
  }, [handleFileSelect]);

  const handleClearFile = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedFile(null);
  }, []);

  const handleClearFileFromUploader = useCallback(() => {
    setSelectedFile(null);
  }, []);


  const isValidFileType = (item: DataTransferItem) => {
    return item.kind === 'file' && isValidFileTypeByMime(item.type);
  }

  const handleDragEnter = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (dragCounter.current === 1 && appState !== 'loading' && result === null && inputMode === 'upload') {
        const items = e.dataTransfer?.items;
        if (items && items.length > 0) {
            const hasInvalidFile = Array.from(items).some(item => !isValidFileType(item));
            const isSingleFile = items.length === 1;

            if (hasInvalidFile || !isSingleFile) {
                setIsWrongFileType(true);
            } else {
                setIsWrongFileType(false);
            }
        }
        setIsDragging(true);
    }
  }, [appState, result, inputMode]);

  const handleDragLeave = useCallback((e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter.current--;
      if (dragCounter.current === 0) {
          setIsDragging(false);
      }
  }, []);

  const handleDragOver = useCallback((e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
  }, []);

  const handleDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    
    setIsDragging(false);
    dragCounter.current = 0;

    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
        if (files.length > 1) {
            setError("Please upload a single file at a time.");
            setAppState('error');
            return;
        }
        const file = files[0];
        if (isValidFileTypeByMime(file.type)) {
            handleFileSelect(file);
        } else {
            setError(`Invalid File Type: "${file.name}" is not supported. Please upload a valid audio, video, image, or document file.`);
            setAppState('error');
        }
    }
  }, [handleFileSelect]);

  useEffect(() => {
    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);

    return () => {
        window.removeEventListener('dragenter', handleDragEnter);
        window.removeEventListener('dragleave', handleDragLeave);
        window.removeEventListener('dragover', handleDragOver);
        window.removeEventListener('drop', handleDrop);
    };
  }, [handleDragEnter, handleDragLeave, handleDragOver, handleDrop]);

  const addToHistory = (item: TranscriptionResult, fileName: string) => {
      const newHistoryItem: HistoryItem = {
          id: crypto.randomUUID(),
          fileName,
          timestamp: new Date().toISOString(),
          ...item
      };
      setHistory(prev => [newHistoryItem, ...prev].slice(0, 50)); // Keep latest 50
  };
  
  const viewHistoryItem = (item: HistoryItem) => {
      setResult(item);
      setAppState('result');
      setSelectedFile(null);
      setIsHistoryOpen(false);
  };
  
  const clearHistory = () => {
      if (window.confirm("Are you sure you want to clear all transcription history? This action cannot be undone.")) {
        setHistory([]);
      }
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
  };
  
  const handleTranscribe = async (fileToProcess?: File) => {
    const file = fileToProcess || selectedFile;
    if (!file) {
      setError("Please select, record, or provide a file first.");
      setAppState('error');
      return;
    }
    
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (!fileToProcess) {
      setAppState('loading');
      setError(null);
      setResult(null);
    }

    let currentStrategy = processingMode;
    const isAudioOrVideo = file.type.startsWith('audio/') || file.type.startsWith('video/');

    // Check if processing strategy is valid for file type
    if (currentStrategy === 'offline' && !isAudioOrVideo) {
         setError("Offline mode currently only supports audio and video files. Please switch to Online mode for documents and images.");
         setAppState('error');
         return;
    }

    try {
        let transcriptionResult: TranscriptionResult | null = null;

        // --- STAGE 1: Online Processing (SmartSubtitles AI) ---
        if (currentStrategy === 'online') {
            try {
                setLoadingMessage("Connecting to Cloud API...");
                transcriptionResult = await processFileOnline(file, controller.signal);
            } catch (onlineError) {
                // If user cancelled, stop everything
                if (onlineError instanceof DOMException && onlineError.name === 'AbortError') {
                    throw onlineError;
                }

                console.warn("Online API failed, checking for offline fallback capability:", onlineError);

                // FALLBACK LOGIC: 
                // If the file is Audio/Video, we automatically switch to Offline mode
                // irrespective of the error (Key missing, Network, Overload, Safety, etc).
                if (isAudioOrVideo) {
                    const errorMsg = onlineError instanceof Error ? onlineError.message : 'Unknown Error';
                    
                    let reason = "Cloud Service Unavailable";
                    if (errorMsg.includes('API Key') || errorMsg.includes('Authentication') || errorMsg.includes('API_KEY_MISSING')) {
                        reason = "Cloud API Key Not Found";
                    } else if (errorMsg.includes('Overloaded') || errorMsg.includes('503')) {
                        reason = "Cloud Service Busy";
                    } else if (errorMsg.includes('network') || errorMsg.includes('fetch')) {
                        reason = "Network Error";
                    }

                    setLoadingMessage(`${reason}. Switching to Offline Model...`);
                    // Brief delay so user sees the fallback message
                    await new Promise(resolve => setTimeout(resolve, 1500)); 
                    currentStrategy = 'offline'; 
                } else {
                    // If we can't use offline model (e.g. PDF/Doc/Image), throw the original error
                    throw onlineError;
                }
            }
        }

        // --- STAGE 2: Offline Processing (Whisper) ---
        // This block runs if mode is offline OR if we fell back from online
        if (currentStrategy === 'offline') {
             if (!isAudioOrVideo) {
                 const msg = processingMode === 'online' 
                    ? "Cloud processing failed, and offline fallback only supports audio/video files." 
                    : "Offline mode only supports audio and video files.";
                 throw new Error(msg);
            }
            
            setIsModelLoading(true);
            setLoadingMessage(offlineModelProgress < 100 ? "Initializing local model..." : "Transcribing locally...");
            
            const progressUnsubscribe = modelLoadingProgress.subscribe((update) => {
                setOfflineModelProgress(update.progress);
                if (update.message) {
                    setLoadingMessage(update.message);
                } else if (update.progress >= 100) {
                    setLoadingMessage("Transcribing audio locally...");
                } else {
                    setLoadingMessage(`Downloading model (${Math.round(update.progress)}%)...`);
                }
            });
            
            try {
                transcriptionResult = await transcribeOffline(file, controller.signal);
            } finally {
                progressUnsubscribe();
                setIsModelLoading(false);
            }
        }
        
        if (!transcriptionResult) {
            throw new Error("Transcription failed to produce a result.");
        }

      setResult(transcriptionResult);
      addToHistory(transcriptionResult, file.name);
      setAppState('result');
      if (fileToProcess) {
        setSelectedFile(fileToProcess);
      }
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            console.log('Transcription cancelled by user.');
            setAppState('idle');
            setError(null);
            setResult(null);
            setLoadingMessage(null);
            return;
        }
        
        let displayError = "An unexpected error occurred.";
        if (err instanceof Error) {
            displayError = err.message;
        }

        // Add friendly hints based on error type if not already present
        if ((displayError.includes("401") || displayError.includes("API Key")) && !displayError.includes("settings")) {
            displayError += " Please check your configuration.";
        } else if ((displayError.includes("network") || displayError.includes("offline") || displayError.includes("fetch")) && !displayError.includes("connection")) {
             displayError += " Please check your internet connection.";
        }

        setError(displayError);
        setAppState('error');
    } finally {
        if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
        }
        setIsModelLoading(false);
        setOfflineModelProgress(0);
        setLoadingMessage(null);
    }
  };

  const handleProcessUrl = async (url: string) => {
    if (!url.trim()) {
        setError("Please enter a valid URL.");
        setAppState('error');
        return;
    }
    
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setAppState('loading');
    setLoadingMessage('Fetching file from URL...');
    setError(null);
    setResult(null);
    setPlatformUrl(null);
    setIsFetchError(false);
    
    if (url.includes('youtube.com') || url.includes('youtu.be') || url.includes('vimeo.com')) {
        setPlatformUrl(url);
        setError("PLATFORM_ERROR: This is a special notice for platform links.");
        setAppState('error');
        setLoadingMessage(null);
        return;
    }

    try {
        const response = await fetch(url, { signal: controller.signal });

        if (!response.ok) {
            let errorMessage = `Failed to fetch the file. Server responded with status ${response.status} (${response.statusText}).`;
            if (response.status === 404) {
                errorMessage = "File not found at the provided URL. Please double-check the link and try again.";
            } else if (response.status === 403) {
                errorMessage = "Access to the file is forbidden. This server may require authentication or have other access restrictions.";
            } else if (response.status >= 500) {
                errorMessage = "The server hosting the file encountered an error. This is a temporary issue on their end. Please try again later.";
            }
            throw new Error(errorMessage);
        }

        const blob = await response.blob();
        
        if (!blob.type) {
            throw new Error("Could not determine the file's media type. The server did not provide a 'Content-Type' header. Please ensure the link points directly to a supported file.");
        }
        
        const supportedTypes = ['audio/', 'video/', 'image/', 'application/pdf', 'text/'];
        if (!supportedTypes.some(type => blob.type.startsWith(type))) {
            throw new Error(`Unsupported media type: '${blob.type}'. This application only supports direct links to audio, video, image, PDF, or text files.`);
        }
        
        const fileName = url.substring(url.lastIndexOf('/') + 1) || `file-from-url.${blob.type.split('/')[1] || 'bin'}`;
        const file = new File([blob], fileName, { type: blob.type });

        setLoadingMessage(null); // Reset message for transcription phase
        await handleTranscribe(file);

    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            console.log('URL fetch cancelled by user.');
            setAppState('idle');
            setError(null);
            setResult(null);
            setLoadingMessage(null);
            return;
        }
        if (err instanceof TypeError && err.message.toLowerCase().includes('failed to fetch')) {
            setError("Could not fetch the file. This is often due to a network error or a CORS policy restriction on the server. Please check your internet connection and ensure the URL is a direct, publicly accessible link.");
            setIsFetchError(true);
        } else if (err instanceof Error) {
            setError(err.message);
        } else {
            setError("An unexpected error occurred while fetching the file from the URL.");
        }
        setAppState('error');
        setLoadingMessage(null);
    }
  };
  
  const handleReset = () => {
    setSelectedFile(null);
    setResult(null);
    setError(null);
    setAppState('idle');
    setPlatformUrl(null);
    setIsFetchError(false);
  }

  const handleGoToUpload = () => {
    handleReset();
    setInputMode('upload');
  };
  
  const TabButton: React.FC<{
    mode: InputMode;
    label: string;
    icon: React.ReactNode;
  }> = ({ mode, label, icon }) => (
    <button
      onClick={() => {
        setInputMode(mode);
        setSelectedFile(null);
        setError(null);
      }}
      disabled={appState === 'loading'}
      className={`relative flex-1 flex items-center justify-center px-3 sm:px-4 py-3 font-semibold rounded-lg transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed text-sm
        ${
          inputMode === mode
            ? 'text-cyan-600 dark:text-cyan-400'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-500/10 dark:hover:bg-white/5'
        }`}
    >
      {icon}
      <span className="ml-2 hidden sm:inline">{label}</span>
      {inputMode === mode && (
        <span className="absolute -bottom-1.5 left-0 right-0 h-0.5 bg-cyan-500 rounded-full animate-fade-in" />
      )}
    </button>
  );

  // Offline mode checks both audio and video as the offline decoder handles both
  const isOfflineModeDisabled = processingMode === 'offline' && selectedFile && !(selectedFile.type.startsWith('audio/') || selectedFile.type.startsWith('video/'));
  
  return (
    <div className="min-h-screen flex flex-col items-center p-4 sm:p-6 lg:p-8 font-sans">
      {isDragging && <GlobalDropzone isWrongFileType={isWrongFileType} />}
      <HistoryPanel isOpen={isHistoryOpen} onClose={() => setIsHistoryOpen(false)} history={history} onView={viewHistoryItem} />
      <SettingsPanel
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        isOnline={isOnline}
        mode={processingMode}
        onToggleMode={() => setProcessingMode(p => (p === 'online' ? 'offline' : 'online'))}
        onClearHistory={clearHistory}
        onOpenFeedback={() => {
            setIsSettingsOpen(false);
            setIsFeedbackModalOpen(true);
        }}
      />
      <FeedbackModal isOpen={isFeedbackModalOpen} onClose={() => setIsFeedbackModalOpen(false)} />

      <div className="w-full max-w-5xl mx-auto">
        <div className="relative bg-white/60 dark:bg-slate-900/60 backdrop-blur-3xl border border-slate-500/10 dark:border-white/10 rounded-2xl lg:rounded-3xl shadow-2xl shadow-slate-500/10 p-4 sm:p-8">
            <div className="absolute top-4 right-4 flex items-center gap-1 sm:gap-2 z-10">
                <button 
                    onClick={() => setIsHistoryOpen(true)}
                    className="p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-cyan-500 dark:hover:text-cyan-400 hover:bg-slate-500/10 dark:hover:bg-white/10 transition-colors"
                    title="View History"
                >
                    <HistoryIcon className="w-5 h-5" />
                </button>
                <button 
                    onClick={() => setIsSettingsOpen(true)}
                    className="p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-cyan-500 dark:hover:text-cyan-400 hover:bg-slate-500/10 dark:hover:bg-white/10 transition-colors"
                    title="Settings"
                >
                    <SettingsIcon className="w-5 h-5" />
                </button>
            </div>
          <header className="text-center mb-8 sm:mb-10">
            <div className="inline-flex items-center gap-3">
              <LogoIcon className="w-8 h-8 sm:w-12 sm:h-12 text-cyan-500" />
              <h1 className="text-2xl sm:text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-cyan-500 to-purple-600 dark:from-cyan-400 dark:to-purple-500">
                SmartSubtitles
              </h1>
            </div>
            <p className="mt-3 sm:mt-4 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-3xl mx-auto">
              Upload an audio, video, image, or document file in any language. This tool, powered by SmartSubtitles Technology (with local offline fallback for audio/video), will detect the language, transcribe or extract content into its native script, and provide a phonetically accurate romanized version.
            </p>
          </header>

          <main className="w-full">
              {(appState === 'idle' && !result) && (
                <div className="space-y-6 flex flex-col items-center animate-fade-in">
                  <div className="flex gap-1 sm:gap-2 w-full max-w-md mx-auto p-1 bg-slate-500/5 dark:bg-white/5 rounded-xl border border-slate-500/10 dark:border-white/10">
                    <TabButton mode="upload" label="Upload File" icon={<UploadIcon className="w-5 h-5" />} />
                    <TabButton mode="record" label="Record Audio" icon={<MicrophoneIcon className="w-5 h-5" />} />
                    <TabButton mode="url" label="From URL" icon={<LinkIcon className="w-5 h-5" />} />
                  </div>
                  
                  <div className="w-full pt-4">
                    {inputMode === 'upload' && <FileUploader onFileSelect={handleFileSelect} onFileClear={handleClearFileFromUploader} disabled={false} isDragging={isDragging} fileName={selectedFile?.name || null} />}
                    {inputMode === 'record' && <AudioRecorder onRecordingComplete={handleRecordingComplete} disabled={false} />}
                    {inputMode === 'url' && <UrlInput onProcessUrl={handleProcessUrl} disabled={false} />}
                  </div>

                  {selectedFile && inputMode === 'upload' && (
                    <div className="w-full max-w-md mx-auto text-center space-y-4 pt-4 animate-fade-in">
                        {isOfflineModeDisabled && (
                             <p className="text-sm text-amber-600 dark:text-amber-400 bg-amber-500/10 p-2 rounded-md">
                                Offline mode only supports audio and video files. Switch to Online mode to process this file.
                             </p>
                        )}
                        <button
                            onClick={() => handleTranscribe()}
                            disabled={isOfflineModeDisabled}
                             className="group relative w-full sm:w-auto inline-flex items-center justify-center px-8 py-3 text-base sm:text-lg font-bold text-white transition-all duration-200 bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 dark:hover:bg-white focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-slate-50 dark:focus:ring-offset-slate-950 focus:ring-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                             <div className="absolute -inset-0.5 -z-10 bg-gradient-to-r from-cyan-500 to-purple-600 rounded-xl blur opacity-75 group-hover:opacity-100 transition duration-1000 group-hover:duration-200 animate-tilt"></div>
                            Process File
                        </button>
                    </div>
                  )}
                </div>
              )}
              
              {appState === 'loading' && (
                <div className="mt-8 flex flex-col items-center gap-6">
                  {isModelLoading ? (
                     <div className="text-center w-full max-w-md mx-auto">
                        <p className="text-slate-600 dark:text-slate-300 font-medium text-lg mb-2">
                           {loadingMessage || 'Initializing model...'}
                        </p>
                        <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-2.5 overflow-hidden">
                           <div className="bg-gradient-to-r from-cyan-500 to-purple-500 h-2.5 rounded-full transition-all duration-300" style={{ width: `${offlineModelProgress}%` }}></div>
                        </div>
                        <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
                            {offlineModelProgress < 100 ? `Downloading model... (${Math.round(offlineModelProgress)}%)` : 'Processing audio locally...'}
                        </p>
                     </div>
                  ) : (
                     <Loader fileName={selectedFile?.name} message={loadingMessage} />
                  )}
                  <button
                    onClick={handleCancel}
                    className="px-6 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 bg-slate-500/10 dark:bg-white/5 border border-slate-500/20 dark:border-white/10 rounded-lg hover:bg-red-500/10 dark:hover:bg-red-400/10 hover:border-red-500/30 dark:hover:border-red-400/30 hover:text-red-600 dark:hover:text-red-400 transition-all duration-200"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {appState === 'error' && (
                  isFetchError && error ? (
                      <FetchErrorInstructions
                          errorMessage={error}
                          onGoToUpload={handleGoToUpload}
                          onReset={handleReset}
                      />
                  ) : error?.startsWith('PLATFORM_ERROR:') && platformUrl ? (
                      <PlatformInstructions
                          onGoToUpload={handleGoToUpload}
                          onReset={handleReset}
                      />
                  ) : (
                      <div className="mt-8 max-w-xl mx-auto bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 px-4 py-3 rounded-lg relative text-center flex flex-col sm:flex-row items-center justify-between gap-4" role="alert">
                          <div className="text-left">
                            <strong className="font-bold">Error: </strong>
                            <span className="block sm:inline">{error}</span>
                          </div>
                          <button
                              onClick={handleReset}
                              className="px-4 py-1.5 text-sm bg-red-500/20 hover:bg-red-500/30 text-red-800 dark:text-red-200 rounded-md transition-colors flex-shrink-0"
                              aria-label="Try again"
                          >
                              Try Again
                          </button>
                      </div>
                  )
              )}

              {appState === 'result' && result && (
                  <div className="mt-2 space-y-6 animate-fade-in">
                      <ResultDisplay result={result} sourceFile={selectedFile} />
                      <div className="text-center">
                          <button
                            onClick={handleReset}
                            className="px-6 py-2 text-sm font-semibold text-cyan-600 dark:text-cyan-300 bg-slate-500/10 dark:bg-white/5 border border-slate-500/20 dark:border-white/10 rounded-lg hover:bg-slate-500/20 dark:hover:bg-white/10 hover:border-cyan-500 dark:hover:border-cyan-400 hover:text-cyan-700 dark:hover:text-cyan-200 transition-all duration-300"
                          >
                            Process Another File
                          </button>
                      </div>
                  </div>
              )}
          </main>
        </div>
        <footer className="text-center mt-8 text-slate-500 text-sm">
            <p>Powered by SmartSubtitles Technology & Transformers.js</p>
        </footer>
      </div>
    </div>
  );
};

export default App;

