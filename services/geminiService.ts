import type { TranscriptionResult } from '../types';

const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            const result = reader.result as string;
            // remove "data:*/*;base64," prefix
            resolve(result.split(',')[1]);
        };
        reader.onerror = (error) => reject(error);
    });
};

const delayWithAbort = (ms: number, signal: AbortSignal): Promise<void> => {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            return reject(new DOMException('Aborted by user.', 'AbortError'));
        }
        const timeoutId = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
            clearTimeout(timeoutId);
            reject(new DOMException('Aborted by user.', 'AbortError'));
        }, { once: true });
    });
};


export const processFile = async (file: File, signal: AbortSignal): Promise<TranscriptionResult> => {
    // Dynamically import the Google GenAI library only when this function is called.
    const { GoogleGenAI, Type } = await import('@google/genai');
    
    if (!process.env.API_KEY) {
        throw new Error("API_KEY_MISSING: No API Key found in environment.");
    }
    
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

    const systemInstruction = `You are an expert multilingual file processor with deep knowledge of transcription, OCR (Optical Character Recognition), speaker diarization, and phonetic romanization. Your task is to analyze the uploaded file (audio, video, image, or document), extract the text/speech, and convert it to romanized text.

<CORE_RULES>
- Analyze the input content.
- IF AUDIO/VIDEO: Identify unique speakers (diarization) and transcribe speech turn-by-turn. Assign labels like "Speaker 1", "Speaker 2".
- IF IMAGE/DOCUMENT: Extract all visible text. Preserve structure where possible. Assign the speaker label as "Text", "Page Text", or specific headers if visible (e.g., "Title", "Paragraph").
- Transcribe/Extract the content line-by-line.
- Automatically identify the language.
- Provide the transcribed text in its original script.
- For each line, provide a phonetically accurate romanization using only English alphabet letters (a-z).
- The romanized output must be pronounceable exactly as spoken/written.
- Maintain word boundaries and spacing in both native and romanized text.
- Do not translate; only transliterate the sounds/characters.
- Pay meticulous attention to accuracy. Do not guess, summarize, or paraphrase.
</CORE_RULES>`;

    const responseSchema = {
        type: Type.OBJECT,
        properties: {
            detected_language: { type: Type.STRING, description: "The language detected in the file." },
            confidence_score: { type: Type.NUMBER, description: "A confidence score from 0.0 to 1.0 for the transcription/extraction accuracy." },
            speaker_count: { type: Type.NUMBER, description: "The total number of unique speakers or text sections detected." },
            dialogue: {
                type: Type.ARRAY,
                description: "A turn-by-turn breakdown of the conversation or text.",
                items: {
                    type: Type.OBJECT,
                    properties: {
                        speaker: { type: Type.STRING, description: "Identifier for the speaker or text section (e.g., 'Speaker 1', 'Page Text')." },
                        native: { type: Type.STRING, description: "The transcribed text in its native script." },
                        roman: { type: Type.STRING, description: "The phonetically romanized version of the text." },
                    },
                    required: ['speaker', 'native', 'roman'],
                },
            },
        },
        required: ['detected_language', 'confidence_score', 'speaker_count', 'dialogue'],
    };

    let fileBase64: string;
    try {
        fileBase64 = await fileToBase64(file);
    } catch (e) {
        throw new Error("Failed to read file. The file may be locked or corrupted.");
    }
    
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const filePart = {
        inlineData: {
            mimeType: file.type,
            data: fileBase64,
        },
    };

    const prompt = `Analyze this file and return a JSON object based on the provided schema. The output must be a line-by-line script/text extraction.

<ROMANIZATION_EXAMPLES>
- Telugu "నువ్వు ఏం చేస్తున్నావ్" → "nuvvu em chesthunnav"
- Hindi "तुम क्या कर रहे हो" → "tum kya कर rahe हो"
- Tamil "எப்படி இருக்கீங்க" → "eppadi irukkenga"
</ROMANIZATION_EXAMPLES>

Now, process the provided file and provide the analysis.`;

    const cancellationPromise = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted by user.', 'AbortError'));
        }, { once: true });
    });

    const MAX_RETRIES = 3;
    let lastError: Error = new Error("An unknown error occurred during processing.");
    const baseDelay = 2000;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
            const response = await Promise.race([
                ai.models.generateContent({
                    model: 'gemini-2.5-flash',
                    contents: { parts: [filePart, { text: prompt }] },
                    config: {
                        systemInstruction: systemInstruction,
                        responseMimeType: 'application/json',
                        responseSchema: responseSchema,
                        temperature: 0.2,
                    }
                }),
                cancellationPromise
            ]);

            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

            const jsonText = response.text?.trim();
            if (!jsonText) {
                throw new Error("The AI model returned an empty response. This could be due to no speech/text being detected in the file or an internal model error.");
            }

            try {
                const parsedJson = JSON.parse(jsonText);
                return parsedJson as TranscriptionResult;
            } catch (parseError) {
                console.error("JSON Parse Error:", parseError, jsonText);
                throw new Error("Received invalid data from the API. Please try again.");
            }

        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') {
                throw error; 
            }

            lastError = error instanceof Error ? error : new Error(String(error));
            console.error(`Attempt ${attempt + 1} of ${MAX_RETRIES} failed:`, lastError.message);

            // Check for specific non-retriable errors
            if (lastError.message.includes('SAFETY') || lastError.message.includes('blocked')) {
                throw new Error("Content blocked by safety filters. Please try the Offline mode for this file (if Audio/Video).");
            }
            if (lastError.message.includes('413') || lastError.message.includes('Payload Too Large')) {
                throw new Error("File is too large for the API. Please use Offline mode or compress the file.");
            }
            if (lastError.message.includes('400') && lastError.message.includes('INVALID_ARGUMENT')) {
                 // Could be unsupported mime type or bad request
                 throw new Error("The API rejected the request. Ensure the file format is supported (Audio, Video, Image, PDF).");
            }
            if (lastError.message.includes('401') || lastError.message.includes('API key')) {
                throw new Error("Authentication failed: Invalid API Key. Please check your environment configuration.");
            }

            const isRetriable = lastError.message.includes('503') || lastError.message.includes('UNAVAILABLE') || lastError.message.includes('overloaded') || lastError.message.includes('429') || lastError.message.includes('fetch');

            if (isRetriable && attempt < MAX_RETRIES - 1) {
                const delayTime = baseDelay * Math.pow(2, attempt) + Math.random() * 1000; 
                console.log(`Model is overloaded/unavailable. Retrying in ${Math.round(delayTime / 1000)}s...`);
                await delayWithAbort(delayTime, signal);
            } else {
                break; 
            }
        }
    }
    
    console.error("Detailed error from Online API (final):", lastError);
    
    let friendlyMessage = `An API error occurred: ${lastError.message}`;
    if (lastError.message.includes('503') || lastError.message.includes('UNAVAILABLE') || lastError.message.includes('overloaded')) {
         friendlyMessage = `The Cloud service is currently overloaded. We're switching to Offline mode automatically (if compatible) or please try again later.`;
    } else if (lastError.message.includes('401') || lastError.message.includes('API key')) {
        friendlyMessage = "API Key authentication failed.";
    }
    
    throw new Error(friendlyMessage);
};