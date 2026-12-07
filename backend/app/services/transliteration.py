"""Rule-based romanization for Indic scripts — no AI, works fully offline.

Used (1) as a fallback when the model omits `roman`, (2) for ENGINE=local, and
(3) by the /romanize endpoint. Output is plain a–z, the same style as the AI output.
"""

import re
import unicodedata

from indic_transliteration import sanscript

# Unicode block start -> indic_transliteration scheme
_SCRIPT_BLOCKS: list[tuple[int, int, str, str]] = [
    (0x0900, 0x097F, sanscript.DEVANAGARI, "Hindi/Marathi/Sanskrit"),
    (0x0980, 0x09FF, sanscript.BENGALI, "Bengali"),
    (0x0A00, 0x0A7F, sanscript.GURMUKHI, "Punjabi"),
    (0x0A80, 0x0AFF, sanscript.GUJARATI, "Gujarati"),
    (0x0B00, 0x0B7F, sanscript.ORIYA, "Odia"),
    (0x0B80, 0x0BFF, sanscript.TAMIL, "Tamil"),
    (0x0C00, 0x0C7F, sanscript.TELUGU, "Telugu"),
    (0x0C80, 0x0CFF, sanscript.KANNADA, "Kannada"),
    (0x0D00, 0x0D7F, sanscript.MALAYALAM, "Malayalam"),
]


def detect_script(text: str) -> tuple[str, str] | None:
    """Return (scheme, language label) of the dominant Indic script, or None."""
    counts: dict[int, int] = {}
    for ch in text:
        cp = ord(ch)
        for i, (lo, hi, _, _) in enumerate(_SCRIPT_BLOCKS):
            if lo <= cp <= hi:
                counts[i] = counts.get(i, 0) + 1
                break
    if not counts:
        return None
    best = max(counts, key=counts.get)
    return _SCRIPT_BLOCKS[best][2], _SCRIPT_BLOCKS[best][3]


# IAST -> casual "chat" romanization that Indian users actually type
_IAST_TO_CASUAL = [
    ("ch", "chh"), ("c", "ch"),  # IAST c = च (ch), ch = छ (chh); order matters
    ("ś", "sh"), ("ṣ", "sh"), ("ṛ", "ri"), ("ṝ", "ri"),
    ("ṅ", "n"), ("ñ", "n"), ("m̐", "n"), ("ḥ", "h"),
    ("ā", "aa"), ("ī", "ee"), ("ū", "oo"),
]


def _ascii_fold(text: str) -> str:
    # remaining diacritics: "ṭ ḍ ṇ ḷ" -> "t d n l"
    folded = unicodedata.normalize("NFKD", text)
    folded = "".join(c for c in folded if not unicodedata.combining(c))
    return re.sub(r"[^\x00-\x7F]", "", folded)


def _casual(iast: str, long_vowels: bool) -> str:
    out = unicodedata.normalize("NFC", iast.lower())
    for a, b in _IAST_TO_CASUAL:
        if not long_vowels:
            b = {"aa": "a", "ee": "i", "oo": "u"}.get(b, b)  # Hindi chat style: "kya", "hun", not "kyaa"
        out = out.replace(a, b)
    # anusvara sounds like the following consonant's nasal: "intiki", but "em" / "sambandh"
    out = re.sub(r"ṃ(?=[pbm]|\W|$)", "m", out).replace("ṃ", "n")
    out = out.replace("~", "n")
    return _ascii_fold(out)


# ---------------- Tamil: small, regular script — a dedicated rule set beats the generic scheme
_TA_VOWELS = {"அ": "a", "ஆ": "aa", "இ": "i", "ஈ": "ee", "உ": "u", "ஊ": "oo", "எ": "e", "ஏ": "ae",
              "ஐ": "ai", "ஒ": "o", "ஓ": "o", "ஔ": "au"}
_TA_SIGNS = {"ா": "aa", "ி": "i", "ீ": "ee", "ு": "u", "ூ": "oo", "ெ": "e", "ே": "ae", "ை": "ai",
             "ொ": "o", "ோ": "o", "ௌ": "au"}
_TA_CONS = {"க": "k", "ங": "ng", "ச": "ch", "ஞ": "nj", "ட": "t", "ண": "n", "த": "th", "ந": "n",
            "ப": "p", "ம": "m", "ய": "y", "ர": "r", "ல": "l", "வ": "v", "ழ": "zh", "ள": "l",
            "ற": "r", "ன": "n", "ஜ": "j", "ஷ": "sh", "ஸ": "s", "ஹ": "h"}
_TA_VOICED = {"k": "g", "t": "d", "th": "dh", "p": "b", "ch": "s"}
_PULLI = "்"


def _romanize_tamil(text: str) -> str:
    """Tamil stops are voiced between vowels / after nasals and unvoiced when doubled or initial."""
    out: list[str] = []
    i, n = 0, len(text)
    prev_kind = "space"  # space | vowel | nasal | stop
    while i < n:
        ch = text[i]
        if ch in _TA_VOWELS:
            out.append(_TA_VOWELS[ch]); prev_kind = "vowel"; i += 1; continue
        if ch == "ஃ":
            out.append("h"); i += 1; continue
        if ch not in _TA_CONS:
            out.append(ch); prev_kind = "space" if not ch.isalnum() else prev_kind; i += 1; continue
        cons = _TA_CONS[ch]
        nxt = text[i + 1] if i + 1 < n else ""
        doubled_from_prev = prev_kind == "stop" and out and out[-1] == cons
        if cons in _TA_VOICED and not doubled_from_prev and prev_kind in ("vowel", "nasal"):
            if not (nxt == _PULLI):  # a stop closing a cluster stays unvoiced (ப் in எப்படி)
                cons = _TA_VOICED[cons]
        if nxt == _PULLI:
            out.append(cons); prev_kind = "nasal" if cons in ("ng", "n", "nj", "m") else "stop"; i += 2; continue
        if nxt in _TA_SIGNS:
            out.append(cons + _TA_SIGNS[nxt]); i += 2
        else:
            out.append(cons + "a"); i += 1
        prev_kind = "vowel"
    s = "".join(out)
    return re.sub(r"ngg", "ng", s)  # இருக்கீங்க -> irukkeenga


def romanize(text: str) -> str:
    """Best-effort phonetic romanization. Non-Indic text (Latin etc.) is returned ASCII-folded."""
    if not text.strip():
        return ""
    detected = detect_script(text)
    if not detected:
        return _ascii_fold(text)
    scheme, _ = detected
    if scheme == sanscript.TAMIL:
        out = _romanize_tamil(text)
    else:
        if scheme == sanscript.DEVANAGARI:
            # Hindi/Marathi drop the *inherent* final 'a' in speech (कर = "kar", not "kara").
            # Do it in Devanagari by adding a virama, so written vowels (क्या = "kya") are untouched.
            text = _DEVA_FINAL_CONSONANT.sub(r"\1" + "्", text)
            # word-final anusvara/chandrabindu is a nasal "n" in speech: मैं -> "main", हूँ -> "hoon"
            text = re.sub(r"[ंँ](?=[\s।,.!?;:]|$)", "न्", text)
        iast = sanscript.transliterate(text, scheme, sanscript.IAST)
        out = _casual(iast, long_vowels=scheme != sanscript.DEVANAGARI)
    return re.sub(r"\s+", " ", out.lower()).strip()


# a bare consonant (optionally with nukta) at the end of a multi-letter word
_DEVA_FINAL_CONSONANT = re.compile(r"(?<=[ऀ-ॿ])([क-हक़-य़]़?)(?=[\s।,.!?;:]|$)")
