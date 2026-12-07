export interface Segment {
  id: number;
  speaker: string;
  start: number; // seconds
  end: number;
  native: string;
  roman: string;
  translation?: string | null;
}

export type JobStatus = 'queued' | 'processing' | 'done' | 'failed';

export interface TranscriptionSummary {
  id: string;
  file_name: string;
  mime_type: string;
  source: 'upload' | 'url' | 'record' | 'offline';
  status: JobStatus;
  progress: number;
  message: string | null;
  engine: string;
  detected_language: string | null;
  created_at: string;
}

export interface Transcription extends TranscriptionSummary {
  error: string | null;
  translate_to: string | null;
  confidence: number | null;
  speaker_count: number | null;
  segments: Segment[];
  has_media: boolean;
}

export interface ProgressEvent {
  status: JobStatus;
  progress: number;
  message: string | null;
  error: string | null;
}

export type SubtitleKind = 'native' | 'roman' | 'translation' | 'dual';
