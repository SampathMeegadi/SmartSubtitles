
import type { TranscriptionResult, DialogueLine } from '../types';

export interface ProgressUpdate {
    progress: number;
    message?: string;
}

class Progress {
    private listeners: ((update: ProgressUpdate) => void)[] = [];
    
    subscribe(callback: (update: ProgressUpdate) => void): () => void {
        this.listeners.push(callback);
        return () => {
            this.listeners = this.listeners.filter(l => l !== callback);
        };
    }

    emit(progress: number, message?: string) {
        this.listeners.forEach(l => l({ progress, message }));
    }
}

export const modelLoadingProgress = new Progress();

// Robust Fallback Chain
// Strategy: 
// 1. Try Turbo/Distilled Models (Best Speed/Accuracy Balance)
// 2. Try Standard Models (High Reliability)
// 3. Try Multilingual variants if English-specific fails
// 4. Try ONNX Community mirrors if Xenova is down
const MODEL_FALLBACK_CHAIN = [
    // TIER 1: High Efficiency (The "Goldilocks" zone)
    'Xenova/whisper-large-v3-turbo',
    'Xenova/distil-whisper-large-v3',
    'Xenova/distil-whisper-medium.en',
    'Xenova/distil-whisper-small.en',

    // TIER 2: Standard English (Reliable)
    'Xenova/whisper-tiny.en',
    'Xenova/whisper-base.en',
    'Xenova/whisper-small.en',
    'Xenova/whisper-medium.en',
    'Xenova/whisper-large-v2',

    // TIER 3: Standard Multilingual (If language detection needed)
    'Xenova/whisper-tiny',
    'Xenova/whisper-base',
    'Xenova/whisper-small',
    'Xenova/whisper-medium',
    
    // TIER 4: ONNX Community Mirrors (Redundancy)
    'onnx-community/whisper-large-v3-turbo',
    'onnx-community/distil-whisper-large-v3',
    'onnx-community/whisper-tiny.en',
    'onnx-community/whisper-base.en',
    'onnx-community/whisper-small.en',
    'onnx-community/whisper-medium.en',
    
    // TIER 5: Legacy / Heavy
    'Xenova/whisper-large-v3',
    'Xenova/whisper-large',
];

class OfflineTranscriptionService {
    private transcriber: any | null = null;
    private loading: boolean = false;
    private activeModel: string | null = null;

    private async loadPipeline(modelName: string) {
        const { pipeline, env } = await import('@xenova/transformers');
        
        // Configure environment to prefer cached models but fetch if needed
        env.allowLocalModels = false; 
        env.useBrowserCache = true;
        
        return await pipeline('automatic-speech-recognition', modelName, {
            progress_callback: (progress: { status: string, progress: number, file: string }) => {
                const p = typeof progress === 'number' ? progress : (progress.progress || 0);
                const safeModelName = modelName.split('/').pop() || modelName;
                const msg = p < 100 
                    ? `Downloading ${safeModelName}... (${Math.round(p)}%)` 
                    : `Model ${safeModelName} ready`;
                modelLoadingProgress.emit(p, msg);
            },
        });
    }

    private async getTranscriber(targetModel: string) {
        if (this.transcriber && this.activeModel === targetModel) {
            return this.transcriber;
        }

        // Wait if another model is currently loading
        while(this.loading) {
            await new Promise(resolve => setTimeout(resolve, 200));
            if (this.transcriber && this.activeModel === targetModel) return this.transcriber;
        }

        this.loading = true;
        this.transcriber = null; // Help GC

        try {
            console.log(`Initializing offline model: ${targetModel}`);
            this.activeModel = targetModel;
            this.transcriber = await this.loadPipeline(targetModel);
            return this.transcriber;
        } catch (error) {
            console.error(`Failed to load ${targetModel}`, error);
            this.activeModel = null;
            throw error;
        } finally {
            this.loading = false;
        }
    }

    private async processAudio(file: File): Promise<Float32Array> {
        const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
        
        try {
            const fileBuffer = await file.arrayBuffer();
            const decodedBuffer = await audioContext.decodeAudioData(fileBuffer);

            if (decodedBuffer.sampleRate !== 16000) {
                const length = Math.ceil(decodedBuffer.duration * 16000);
                const offlineContext = new OfflineAudioContext(1, length, 16000);
                const source = offlineContext.createBufferSource();
                source.buffer = decodedBuffer;
                source.connect(offlineContext.destination);
                source.start(0);
                const resampled = await offlineContext.startRendering();
                return resampled.getChannelData(0);
            }

            return decodedBuffer.getChannelData(0);
        } catch (error) {
            console.error("Error decoding audio file for offline processing:", error);
            throw new Error("Could not decode audio. The file format may be unsupported by your browser. Please convert to MP3/WAV and try again.");
        } finally {
            await audioContext.close();
        }
    }

    private formatTimestamp(seconds: number): string {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }

    async transcribe(file: File, signal: AbortSignal): Promise<TranscriptionResult> {
        // Decode audio once
        let audioData: Float32Array;
        try {
            modelLoadingProgress.emit(0, "Preprocessing audio...");
            audioData = await this.processAudio(file);
        } catch (e) {
            throw e;
        }
        
        let lastError: Error = new Error("No models available");
        const totalModels = MODEL_FALLBACK_CHAIN.length;

        for (let i = 0; i < totalModels; i++) {
            const modelName = MODEL_FALLBACK_CHAIN[i];
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

            const safeModelName = modelName.split('/').pop() || modelName;

            try {
                // Attempt to load and run
                const transcriber = await this.getTranscriber(modelName);

                modelLoadingProgress.emit(100, `Transcribing with ${safeModelName}...`);
                
                const output = await transcriber(audioData, {
                    task: 'transcribe',
                    return_timestamps: true,
                    chunk_length_s: 30,
                });

                if (!output) throw new Error("Empty output from model");

                return this.processOutput(output, modelName);

            } catch (error) {
                if (error instanceof DOMException && error.name === 'AbortError') {
                    throw error;
                }

                console.warn(`Model ${safeModelName} failed (${i + 1}/${totalModels}):`, error);
                lastError = error instanceof Error ? error : new Error(String(error));

                // If not the last model, inform user of the switch
                if (i < totalModels - 1) {
                    const nextModelName = MODEL_FALLBACK_CHAIN[i + 1].split('/').pop();
                    modelLoadingProgress.emit(0, `Model ${safeModelName} failed. Switching to fallback (${nextModelName})...`);
                    await new Promise(resolve => setTimeout(resolve, 1000)); // Visible delay for user awareness
                }
            }
        }

        // Final Failure
        let friendlyMessage = `All ${totalModels} offline models failed. Last error: ${lastError.message}`;
        if (lastError.message.includes("memory")) {
            friendlyMessage = "Your browser ran out of memory while trying to process this file. Please try a shorter file or close other tabs.";
        }
        throw new Error(friendlyMessage);
    }

    private processOutput(output: any, modelName: string): TranscriptionResult {
        const text = typeof output.text === 'string' ? output.text : '';
        let dialogue: DialogueLine[] = [];
            
        if (output.chunks && Array.isArray(output.chunks) && output.chunks.length > 0) {
            dialogue = output.chunks.map((chunk: { text: string, timestamp: [number, number] | null }) => {
                let speakerLabel = 'Speaker 1';
                
                if (chunk.timestamp && Array.isArray(chunk.timestamp)) {
                    const start = this.formatTimestamp(chunk.timestamp[0]);
                    const end = this.formatTimestamp(chunk.timestamp[1]);
                    speakerLabel = `Speaker 1 (${start}-${end})`;
                }

                return {
                    speaker: speakerLabel, 
                    native: chunk.text.trim(),
                    roman: 'Unavailable in offline mode' 
                };
            });
        } else {
            if (!text.trim()) {
                throw new Error("No speech detected in the audio file.");
            }
            dialogue = [{
                speaker: 'Speaker 1',
                native: text.trim(),
                roman: 'Unavailable in offline mode'
            }];
        }

        // Approximate confidence based on model size
        let confidence = 0.6;
        if (modelName.includes('large')) confidence = 0.95;
        else if (modelName.includes('medium')) confidence = 0.90;
        else if (modelName.includes('small')) confidence = 0.85;
        else if (modelName.includes('base')) confidence = 0.75;

        return {
            detected_language: output.language || 'auto-detected',
            confidence_score: confidence,
            speaker_count: 1,
            dialogue: dialogue,
        };
    }
}

const offlineService = new OfflineTranscriptionService();

export const transcribeOffline = (file: File, signal: AbortSignal) => offlineService.transcribe(file, signal);
