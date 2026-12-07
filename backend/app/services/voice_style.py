"""One (gender, emotion) description -> each TTS provider's own way of expressing it."""

from dataclasses import dataclass

# Prebuilt voices per gender. `voice_index` picks among them so two male speakers sound different.
GEMINI_VOICES = {"female": ["Kore", "Aoede", "Leda", "Zephyr"], "male": ["Puck", "Charon", "Fenrir", "Orus"]}
OPENAI_VOICES = {"female": ["nova", "shimmer", "coral", "sage"], "male": ["onyx", "echo", "ash", "verse"]}
ELEVENLABS_VOICES = {  # ElevenLabs premade voices (override with ELEVENLABS_VOICE_FEMALE/MALE)
    "female": ["21m00Tcm4TlvDq8ikWAM", "EXAVITQu4vr4xnSDxMaL"],
    "male": ["pNInz6obpgDQGcFmaJgB", "ErXwobaYiN019PkySvjV"],
}

# Natural-language acting directions (Gemini style prompt, OpenAI instructions, Parler description)
_ACTING = {
    "neutral": "in a natural, conversational tone",
    "happy": "cheerfully, with a warm smile in the voice",
    "sad": "sadly, slowly and softly, with a heavy, slightly breaking voice",
    "angry": "angrily, with a tense, forceful and sharp voice",
    "excited": "excitedly, fast and energetic, with rising pitch",
    "fearful": "fearfully, with a shaky, hurried, breathy voice",
    "surprised": "with surprise, a sudden lift in pitch",
    "calm": "calmly and gently, slow and relaxed",
    "loving": "lovingly, warm, soft and tender",
    "disgusted": "with disgust, a flat, contemptuous tone",
}
# Edge can't act; approximate with prosody (rate %, pitch Hz, volume %)
_EDGE_PROSODY = {
    "neutral": (0, 0, 0), "happy": (8, 8, 5), "sad": (-15, -8, -10), "angry": (5, 4, 15),
    "excited": (12, 12, 8), "fearful": (12, 12, -5), "surprised": (5, 15, 5), "calm": (-8, -3, -5),
    "loving": (-6, 2, -5), "disgusted": (-5, -6, 0),
}
# ElevenLabs v3 audio tags
_ELEVEN_TAG = {"happy": "[cheerfully]", "sad": "[sad]", "angry": "[angry]", "excited": "[excited]",
               "fearful": "[nervous]", "surprised": "[surprised]", "calm": "[calm]", "loving": "[warmly]",
               "disgusted": "[disgusted]"}


@dataclass(frozen=True)
class VoiceSpec:
    gender: str = "unknown"  # male | female | unknown
    emotion: str = "neutral"
    voice_index: int = 0  # n-th speaker of this gender

    @property
    def g(self) -> str:
        return self.gender if self.gender in ("male", "female") else "female"

    @property
    def emotional(self) -> bool:
        return self.emotion not in ("neutral", "calm")

    def pick(self, table: dict[str, list[str]]) -> str:
        options = table[self.g]
        return options[self.voice_index % len(options)]

    def acting(self) -> str:
        return _ACTING.get(self.emotion, _ACTING["neutral"])

    def gemini_style(self) -> str:
        return f"Say {self.acting()}"

    def openai_instructions(self) -> str:
        return f"Speak {self.acting()}. Keep the pronunciation natural for the language of the text."

    def parler_description(self) -> str:
        who = {"male": "A male speaker", "female": "A female speaker"}.get(self.gender, "A speaker")
        return (f"{who} speaks {self.acting()}. The recording is very clear, close-sounding, "
                "with no background noise.")

    def eleven_text(self, text: str) -> str:
        tag = _ELEVEN_TAG.get(self.emotion)
        return f"{tag} {text}" if tag else text

    def edge_prosody(self) -> dict[str, str]:
        rate, pitch, volume = _EDGE_PROSODY.get(self.emotion, (0, 0, 0))
        return {"rate": f"{rate:+d}%", "pitch": f"{pitch:+d}Hz", "volume": f"{volume:+d}%"}
