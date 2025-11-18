import React, { useState, useRef, useEffect, useCallback } from 'react';
import { MicrophoneIcon, StopIcon, PauseIcon } from './icons';

interface AudioRecorderProps {
  onRecordingComplete: (file: File) => void;
  disabled: boolean;
}

type RecordingStatus = 'idle' | 'recording' | 'paused';

const AudioRecorder: React.FC<AudioRecorderProps> = ({ onRecordingComplete, disabled }) => {
  const [status, setStatus] = useState<RecordingStatus>('idle');
  const [permission, setPermission] = useState<boolean | null>(null);
  const [recordingTime, setRecordingTime] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  
  // Audio Visualizer Refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameRef = useRef<number>(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const startTimer = () => {
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    timerIntervalRef.current = window.setInterval(() => {
      setRecordingTime(prevTime => prevTime + 1);
    }, 1000);
  };

  const stopTimer = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  };
  
  const startVisualizer = (stream: MediaStream) => {
      if (!canvasRef.current) return;
      
      // Initialize Audio Context
      if (!audioContextRef.current) {
          audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      
      const audioCtx = audioContextRef.current;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      
      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);
      
      analyserRef.current = analyser;
      sourceRef.current = source;
      
      const canvas = canvasRef.current;
      const canvasCtx = canvas.getContext('2d');
      if (!canvasCtx) return;

      const draw = () => {
          if (!canvasRef.current) return;
          
          animationFrameRef.current = requestAnimationFrame(draw);
          analyser.getByteFrequencyData(dataArray);
          
          canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
          
          const barWidth = (canvas.width / bufferLength) * 2.5;
          let barHeight;
          let x = 0;
          
          // Center the visualization vertically
          const centerY = canvas.height / 2;

          for(let i = 0; i < bufferLength; i++) {
              barHeight = dataArray[i] / 2; // Scale down height
              
              // Gradient color
              const gradient = canvasCtx.createLinearGradient(0, centerY - barHeight, 0, centerY + barHeight);
              gradient.addColorStop(0, '#06b6d4'); // cyan-500
              gradient.addColorStop(1, '#8b5cf6'); // violet-500
              
              canvasCtx.fillStyle = gradient;
              
              // Draw mirrored bars
              canvasCtx.fillRect(x, centerY - barHeight / 2, barWidth, barHeight);
              
              x += barWidth + 1;
          }
      };
      
      draw();
  };
  
  const stopVisualizer = () => {
      if (animationFrameRef.current) {
          cancelAnimationFrame(animationFrameRef.current);
      }
      sourceRef.current?.disconnect();
      // We don't close AudioContext here to allow reuse or avoid complex lifecycle mgmt in this component
  };

  const getSupportedMimeType = () => {
    const types = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg',
      '' // Let browser choose default
    ];
    for (const type of types) {
      if (type === '' || MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return '';
  };

  const handleStopRecording = useCallback(() => {
    if (mediaRecorderRef.current && (status === 'recording' || status === 'paused')) {
      mediaRecorderRef.current.stop();
      stopVisualizer();
    }
  }, [status]);

  const handleStartRecording = async () => {
    if (status === 'recording') return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setPermission(true);

      const mimeType = getSupportedMimeType();
      const options = mimeType ? { mimeType } : undefined;
      
      const mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
            audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        // Determine extension based on actual mimeType used
        const actualMimeType = mediaRecorder.mimeType || 'audio/webm';
        let extension = 'webm';
        if (actualMimeType.includes('mp4')) extension = 'mp4';
        else if (actualMimeType.includes('ogg')) extension = 'ogg';
        else if (actualMimeType.includes('wav')) extension = 'wav';

        const audioBlob = new Blob(audioChunksRef.current, { type: actualMimeType });
        const audioFile = new File([audioBlob], `recording-${Date.now()}.${extension}`, { type: actualMimeType });
        
        onRecordingComplete(audioFile);
        
        // Cleanup
        streamRef.current?.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        setStatus('idle');
        stopTimer();
        stopVisualizer();
        setRecordingTime(0);
      };

      mediaRecorder.start();
      setStatus('recording');
      startTimer();
      startVisualizer(stream);
      setRecordingTime(0);

    } catch (err) {
      console.error('Error accessing microphone:', err);
      setPermission(false);
    }
  };

  const handlePauseRecording = () => {
    if (mediaRecorderRef.current && status === 'recording') {
      mediaRecorderRef.current.pause();
      setStatus('paused');
      stopTimer();
      if (animationFrameRef.current) {
          cancelAnimationFrame(animationFrameRef.current);
      }
    }
  };

  const handleResumeRecording = () => {
    if (mediaRecorderRef.current && status === 'paused') {
      mediaRecorderRef.current.resume();
      setStatus('recording');
      startTimer();
      if (streamRef.current) {
          startVisualizer(streamRef.current);
      }
    }
  };

  useEffect(() => {
    return () => {
      // Emergency cleanup if component unmounts
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
      }
      stopTimer();
      stopVisualizer();
      audioContextRef.current?.close();
    };
  }, []);

  if (permission === false) {
    return (
      <div className="text-center p-6 bg-red-500/10 border-2 border-dashed border-red-500/50 rounded-xl max-w-lg mx-auto">
        <p className="font-semibold text-red-600 dark:text-red-400">Microphone Access Denied</p>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">Please enable microphone permissions in your browser settings to use this feature.</p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-lg mx-auto flex flex-col items-center justify-center space-y-4 min-h-[16rem]">
      {status !== 'idle' ? (
        <>
            {/* Visualizer Canvas */}
            <div className="w-full h-24 bg-slate-100 dark:bg-slate-800/50 rounded-xl overflow-hidden mb-2 flex items-center justify-center relative">
                <canvas 
                    ref={canvasRef} 
                    width={400} 
                    height={100}
                    className="w-full h-full object-cover"
                />
                {status === 'paused' && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/20 backdrop-blur-[1px]">
                         <p className="text-white text-xs font-bold uppercase tracking-widest bg-slate-900/50 px-3 py-1 rounded-full">Paused</p>
                    </div>
                )}
            </div>

            <div className={`text-4xl font-mono font-bold tabular-nums transition-colors duration-300 ${status === 'paused' ? 'text-slate-400 dark:text-slate-500' : 'text-cyan-600 dark:text-cyan-400'}`}>
                {formatTime(recordingTime)}
            </div>
            
            <div className="flex items-center gap-6 sm:gap-8 mt-2">
                {/* Pause/Resume Button */}
                <button
                    onClick={status === 'recording' ? handlePauseRecording : handleResumeRecording}
                    disabled={disabled}
                    className="relative flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 bg-cyan-600 rounded-full text-white shadow-lg shadow-cyan-500/30 hover:bg-cyan-700 transition-all duration-300 transform hover:scale-105"
                    title={status === 'recording' ? "Pause Recording" : "Resume Recording"}
                >
                    {status === 'recording' ? (
                        <PauseIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                    ) : (
                        <MicrophoneIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                    )}
                </button>

                {/* Stop/Finish Button */}
                <button
                    onClick={handleStopRecording}
                    disabled={disabled}
                    className="relative flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 bg-red-600 rounded-full text-white shadow-lg shadow-red-500/30 hover:bg-red-700 transition-all duration-300 transform hover:scale-105"
                    title="Finish Recording"
                >
                    <StopIcon className="w-8 h-8 sm:w-10 sm:h-10" />
                </button>
            </div>
        </>
      ) : (
        <>
            <button
                onClick={handleStartRecording}
                disabled={disabled}
                className="relative flex items-center justify-center w-20 h-20 sm:w-24 sm:h-24 bg-cyan-600 rounded-full text-white shadow-lg shadow-cyan-500/30 hover:bg-cyan-700 transition-all duration-300 disabled:bg-cyan-800 disabled:cursor-not-allowed transform hover:scale-105"
                aria-label="Start recording"
            >
                <MicrophoneIcon className="w-10 h-10 sm:w-12 sm:h-12" />
            </button>
            <p className="text-slate-500 dark:text-slate-400">Click to start recording</p>
        </>
      )}
    </div>
  );
};

export default AudioRecorder;