export type Emotion =
  | 'neutral' | 'happy' | 'sad' | 'angry' | 'excited' | 'fearful' | 'surprised' | 'calm' | 'loving' | 'disgusted';
export type Gender = 'male' | 'female' | 'unknown';

export interface Segment {
  id: number;
  speaker: string;
  start: number; // seconds
  end: number;
  native: string;
  roman: string;
  translation?: string | null;
  /** speech = words; lyrics = sung (shown ♪ … ♪, never re-voiced); event = [laughter], [music] … */
  type?: 'speech' | 'lyrics' | 'event';
  emotion?: Emotion;
  event?: string | null;
}

export interface Speaker {
  label: string;
  gender: Gender;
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
  speakers: Speaker[];
  source_url: string | null;
  clone_consent: boolean;
  has_media: boolean;
}

export interface ProgressEvent {
  status: JobStatus;
  progress: number;
  message: string | null;
  error: string | null;
}

export type SubtitleKind = 'native' | 'roman' | 'translation' | 'dual';
