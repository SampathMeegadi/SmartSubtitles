export interface DialogueLine {
  speaker: string;
  native: string;
  roman: string;
}

export interface TranscriptionResult {
  detected_language: string;
  confidence_score: number;
  speaker_count: number;
  dialogue: DialogueLine[];
}

export interface HistoryItem extends TranscriptionResult {
    id: string;
    fileName: string;
    timestamp: string;
}