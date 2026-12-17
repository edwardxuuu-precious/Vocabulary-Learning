"""Offline transcription for frozen English and Chinese challenge answers."""
import base64
from collections import Counter
import io
import json
import os
from pathlib import Path
import re
import sys
import unicodedata
import wave

import numpy as np


def key(text):
    text = unicodedata.normalize("NFKC", text).lower()
    words = re.findall(r"[a-z0-9]+(?:'[a-z]+)?|[\u4e00-\u9fff]", text)
    normalized = ("" if any(re.search(r"[\u4e00-\u9fff]", word) for word in words) else " ").join(words)
    return {"eight": "ate", "8": "ate", "bee": "be", "butt": "but", "r": "are"}.get(normalized, normalized)


def sense_voice(directory):
    return {"directory": directory}


def load_sense(directory, language):
    if not (directory / "model.int8.onnx").is_file() or not (directory / "tokens.txt").is_file():
        return None
    try:
        import sherpa_onnx
    except ImportError:
        return None
    try:
        return sherpa_onnx.OfflineRecognizer.from_sense_voice(
            str(directory / "model.int8.onnx"), str(directory / "tokens.txt"),
            language=language, num_threads=2, use_itn=False)
    except (RuntimeError, OSError):
        return None


def vosk_model(directory):
    if not (directory / "am" / "final.mdl").is_file():
        return None
    try:
        from vosk import Model, SetLogLevel
        SetLogLevel(-1)
        return Model(str(directory))
    except (ImportError, RuntimeError, OSError):
        return None


def vosk_reading(vosk, pcm):
    from vosk import KaldiRecognizer
    engine = KaldiRecognizer(vosk, 16000)
    engine.SetWords(True)
    parts = []
    for start in range(0, len(pcm), 8000):
        if engine.AcceptWaveform(pcm[start:start + 8000]):
            parts.append(json.loads(engine.Result()))
    parts.append(json.loads(engine.FinalResult()))
    words = [word for part in parts for word in part.get("result", ())]
    text = " ".join(word["word"] for word in words)
    score = min((word.get("conf", 0) for word in words), default=0)
    return text, bool(words) and score >= 0.75, score


def decode_vosk(vosk, pcm):
    return vosk_reading(vosk, pcm)[:2]


def decode_sense(sense, language, audio):
    if language not in sense and "directory" in sense:
        sense[language] = load_sense(sense["directory"], language)
    if not sense.get(language):
        return ""
    engine = sense[language]
    stream = engine.create_stream()
    stream.accept_waveform(16000, audio)
    engine.decode_stream(stream)
    return stream.result.text.strip()


def speech_window(audio):
    from faster_whisper.vad import VadOptions, get_speech_timestamps
    if np.max(np.abs(audio), initial=0) < .003:
        return None
    speech = get_speech_timestamps(audio, VadOptions(threshold=.31, min_speech_duration_ms=70,
                                                     min_silence_duration_ms=200, speech_pad_ms=180))
    if not speech:
        # A soft start or short word may benefit from input normalization before VAD.
        peak = float(np.quantile(np.abs(audio), .995))
        gain = min(5, .18 / max(peak, .005))
        audio = np.clip(audio * max(1, gain), -1, 1)
        speech = get_speech_timestamps(audio, VadOptions(threshold=.28, min_speech_duration_ms=70,
                                                         min_silence_duration_ms=200, speech_pad_ms=180))
    if not speech:
        frames = audio[:len(audio)//320*320].reshape(-1, 320)
        if len(frames) < 3:
            return None
        rms = np.sqrt(np.mean(frames ** 2, axis=1))
        louder = rms > max(.005, 3 * float(np.quantile(rms, .25)))
        if not np.any(louder[2:] & louder[1:-1] & louder[:-2]):
            return None
        positions = np.flatnonzero(louder)
        start = max(0, int(positions[0] - 8) * 320)
        end = min(len(audio), int(positions[-1] + 10) * 320)
    else:
        start, end = speech[0]["start"], speech[-1]["end"]
    region = audio[start:end]
    peak = float(np.quantile(np.abs(region), .995))
    region = np.clip(region * max(1, min(5, .22 / max(peak, .005))), -1, 1)
    return np.pad(region, (3200, 4800))


def weak_split_reading(model, window, text, options):
    # Whisper sometimes writes a child's isolated word as two guessed syllables.
    match = re.fullmatch(r"([a-z]+)[-‐‑]([a-z]+)[.!?,]*", text.strip(), re.IGNORECASE | re.ASCII)
    if not match:
        return False
    try:
        aligned, _ = model.transcribe(window, word_timestamps=True, **options)
        words = [word for segment in aligned for word in (segment.words or ()) if key(word.word)]
    except (RuntimeError, ValueError):
        return False
    if [key(word.word) for word in words] != [part.lower() for part in match.groups()]:
        return False
    probabilities = [word.probability for word in words]
    return all(p < .75 for p in probabilities) and any(p < .5 for p in probabilities)


def initial_readings(sense, vosk, window, language):
    text = decode_sense(sense, language, window)
    rows = [{"engine": "sense", "text": text[:2000], "usable": True}] if key(text) else []
    if vosk and language == "en":
        pcm = (np.clip(window, -1, .9999) * 32768).astype("<i2").tobytes()
        text, reliable, score = vosk_reading(vosk, pcm)
        if key(text):
            rows.append({"engine": "vosk", "text": text[:2000], "usable": reliable, "confidence": score})
    return rows


def decode_window(model, sense, vosk, window, language, initial=None):
    options = dict(language=language, task="transcribe", beam_size=5, temperature=0,
                   vad_filter=False, condition_on_previous_text=False)
    segments, _ = model.transcribe(window, **options)
    segments = list(segments)
    whisper = " ".join(row.text.strip() for row in segments).strip()
    reliable = bool(key(whisper)) and all(row.avg_logprob >= -.8 and row.no_speech_prob <= .55 for row in segments)
    if reliable and language == "en" and len(window) <= 4 * 16000 and weak_split_reading(model, window, whisper, options):
        reliable = False
    observations = [{"engine": "whisper", "text": whisper[:2000], "usable": reliable}] if key(whisper) else []
    observations.extend(initial if initial is not None else initial_readings(sense, vosk, window, language))
    evidence = [{"engine": row["engine"], "text": row["text"]} for row in observations if row["usable"]]
    return {"text": evidence[0]["text"] if evidence else "",
            "certainty": "uncertain", "evidence": evidence, "observations": observations}


def consensus(outcome):
    counts = Counter(key(row["text"]) for row in outcome["evidence"])
    if not counts:
        return "", 0
    return counts.most_common(1)[0]


def select_short_window(original, prepared):
    # Compare complete sets of unprompted recognizers, never one vote per preprocessing pass.
    raw_word, raw_count = consensus(original)
    cut_word, cut_count = consensus(prepared)
    conflict = raw_count == cut_count and raw_count >= 2 and raw_word != cut_word
    use_original = (raw_count, len(original["evidence"])) >= (cut_count, len(prepared["evidence"]))
    primary, other = (original, prepared) if use_original else (prepared, original)
    primary_name, other_name = ("original", "prepared") if use_original else ("prepared", "original")
    rows = {row["engine"]: dict(row, window=primary_name) for row in primary["observations"]}
    for row in other["observations"]:
        engine = row["engine"]
        if engine in rows:
            if "confidence" in row:
                rows[engine]["otherConfidence"] = row["confidence"]
            if key(rows[engine]["text"]) != key(row["text"]):
                rows[engine]["otherText"] = row["text"]
                rows[engine]["otherUsable"] = row["usable"]
            elif row["usable"] and not rows[engine]["usable"]:
                rows[engine]["otherUsable"] = True
        else:
            rows[engine] = dict(row, window=other_name, usable=False, otherUsable=row["usable"])
    return dict(primary, observations=list(rows.values()), windowConflict=conflict)


def initial_outcome(rows):
    evidence = [{"engine": row["engine"], "text": row["text"]} for row in rows if row["usable"]]
    return {"observations": rows, "evidence": evidence, "text": evidence[0]["text"] if evidence else "",
            "certainty": "uncertain"}


def single_word(text):
    word = text.strip(" \t\r\n.!?,").lower()
    return word if re.fullmatch(r"[a-z]+", word) else ""


def stable_boundary_word(raw, prepared):
    # A weak ending may lower Vosk's confidence after trimming. Require its actual word on both inputs.
    def word_on(rows, vosk_floor):
        readings = {row["engine"]: row for row in rows}
        sense, vosk = readings.get("sense", {}), readings.get("vosk", {})
        word = single_word(sense.get("text", ""))
        if sense.get("usable") and vosk.get("confidence", 0) >= vosk_floor and single_word(vosk.get("text", "")) == word:
            return word
        return ""
    word = word_on(raw, .85)
    return word if word and word == word_on(prepared, .70) else ""


def slower_practice_audio(samples):
    return np.interp(np.arange(0, len(samples), .9), np.arange(len(samples)), samples).astype("float32")


def practice_word(model, audio, prepared):
    # The fast pair has already listened. No expected text or constrained
    # vocabulary goes into this independent check, and it returns one vote.
    def listen(samples):
        return decode_window(model, None, None, samples, "en", initial=[])

    # Preserve a reliable result from the original speech detector. Browser
    # capture can shift the start of an otherwise identical short word.
    normalized = listen(prepared)
    if normalized["evidence"]:
        return normalized
    # Recover soft vowels or consonants that normalization may have cut.
    padded = np.pad(audio, (1600, 1600))
    natural = listen(padded)
    if natural["evidence"] or len(audio) > 2 * 16000:
        return natural

    # Only revisit an identical, low-confidence single word. A slower reading
    # may clarify a quick syllable, but may never supply a different word.
    def candidate(result):
        rows = result.get("observations", [])
        return single_word(rows[0]["text"]) if len(rows) == 1 else ""

    word = candidate(natural)
    if word and candidate(normalized) == word:
        check = listen(slower_practice_audio(padded))
        if check["evidence"] and candidate(check) == word:
            return check
    return natural


def recognize_evidence(model, sense, vosk, audio, language, original_readings=None, turn_mode=None,
                       boundary_readings=None, prepared_whisper=None):
    window = speech_window(audio)
    if window is None:
        empty = initial_outcome([])
        if turn_mode == "boundary":
            raw = initial_readings(sense, vosk, audio, language)
            empty["quietLeadIn"] = all(re.fullmatch(r"m+|hm+|um+|uh+|erm|y[ae]+h", single_word(row["text"])) for row in raw)
            empty["observations"] = [dict(row, usable=False) for row in raw]
        return empty
    if turn_mode == "practice-word" and language == "en":
        return practice_word(model, audio, window)
    if turn_mode == "scout" and language == "en":
        raw = original_readings if original_readings is not None else initial_readings(sense, vosk, audio, language)
        cut = initial_readings(sense, vosk, window, language)
        return dict(select_short_window(initial_outcome(raw), initial_outcome(cut)),
                    boundaryReadings={"original": raw, "prepared": cut})
    if turn_mode == "scored" and boundary_readings is not None and language == "en":
        prepared = decode_window(model, sense, vosk, window, language, boundary_readings["prepared"])
        if len(audio) > 4 * 16000:
            return prepared
        original = decode_window(model, sense, vosk, audio, language, boundary_readings["original"])
        return select_short_window(original, prepared)
    if turn_mode in ("boundary", "short-turn", "complete-turn") and language == "en" and len(audio) <= 64000:
        if boundary_readings is not None:
            raw, cut = boundary_readings["original"], boundary_readings["prepared"]
        else:
            raw = original_readings if original_readings is not None else initial_readings(sense, vosk, audio, language)
            cut = initial_readings(sense, vosk, window, language)
        word = stable_boundary_word(raw, cut)
        if word and turn_mode == "boundary":
            return dict(select_short_window(initial_outcome(raw), initial_outcome(cut)),
                        boundaryReadings={"original": raw, "prepared": cut})
        if turn_mode == "complete-turn" and prepared_whisper is not None:
            prepared = initial_outcome([prepared_whisper, *cut])
        else:
            prepared = decode_window(model, sense, vosk, window, language, cut)
        whisper = next((r for r in prepared["observations"] if r["engine"] == "whisper"), {})
        if word and turn_mode == "short-turn" and whisper.get("usable") and single_word(whisper["text"]) == word:
            result = select_short_window(initial_outcome(raw), initial_outcome(cut))
            result["observations"].insert(0, dict(whisper, window="prepared"))
            result["evidence"].insert(0, {"engine": "whisper", "text": whisper["text"]})
            return dict(result, unanimousTurn=True)
        return select_short_window(decode_window(model, sense, vosk, audio, language, raw), prepared)
    prepared = decode_window(model, sense, vosk, window, language)
    if language == "zh":
        # A second mode of the same model provides context only. It cannot cast a second vote.
        try:
            automatic = decode_sense(sense, "auto", audio)
        except (ValueError, RuntimeError):
            automatic = ""
        row = next((row for row in prepared["observations"] if row["engine"] == "sense"), None)
        if automatic and row:
            row["autoLanguageText"] = automatic[:240]
        return prepared
    if len(audio) > 4 * 16000:
        return prepared
    # Preserve weak consonants, vowels and their relative levels on short English answers.
    try:
        original = decode_window(model, sense, vosk, audio, language, original_readings)
    except (ValueError, RuntimeError):
        return prepared
    return select_short_window(original, prepared)


def stable_pair(original, prepared):
    """Only independent, reliable readings reproduced on both waveforms qualify."""
    def reliable(rows):
        return {row["engine"]: key(row["text"]) for row in rows if row["usable"]
                and (row["engine"] != "vosk" or row.get("confidence", 0) >= .85)}

    raw_words = reliable(original)
    if set(raw_words) != {"sense", "vosk"} or raw_words != reliable(prepared):
        return None

    return select_short_window(initial_outcome(original), initial_outcome(prepared))


def recognize(model, sense, vosk, message, first_pass=False):
    with wave.open(io.BytesIO(base64.b64decode(message["audio"], validate=True))) as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError("Unexpected WAV format")
        pcm = wav.readframes(wav.getnframes())
    audio = np.frombuffer(pcm, dtype="<i2").astype("float32") / 32768
    language = message["language"]
    if message.get("stablePair"):
        window = speech_window(audio)
        prepared = initial_readings(sense, vosk, window, language) if window is not None else []
        if language == "en" and len(audio) <= 64000:
            pair = stable_pair(message.get("originalReadings") or [], prepared)
            if pair is not None:
                return pair
        return {"text": "", "certainty": "uncertain", "evidence": [], "observations": []}
    if first_pass and not (message.get("turnCheck") or {}).get("mode") == "scout":
        if language == "en" and (message.get("turnCheck") or {}).get("mode") == "practice-slow":
            audio = slower_practice_audio(audio)
        rows = initial_readings(sense, vosk, audio, language)
        return {"text": "", "certainty": "uncertain", "observations": rows, "evidence": []}
    if message.get("evidenceMode"):
        turn = message.get("turnCheck") or {}
        return recognize_evidence(model, sense, vosk, audio, language, message.get("originalReadings"),
                                  turn.get("mode"), turn.get("readings"), turn.get("preparedWhisper"))
    segments, _ = model.transcribe(
        audio, language=language, task="transcribe", beam_size=5,
        temperature=0, vad_filter=True,
        vad_parameters={"threshold": 0.38, "min_speech_duration_ms": 80, "speech_pad_ms": 300},
        condition_on_previous_text=False,
    )
    segments = list(segments)
    whisper_text = " ".join(row.text.strip() for row in segments).strip()
    strong_whisper = bool(key(whisper_text)) and all(row.avg_logprob >= -0.65 and row.no_speech_prob <= 0.55 for row in segments)
    sense_text = decode_sense(sense, language, audio)
    vosk_text, vosk_reliable = decode_vosk(vosk, pcm) if vosk and language == "en" else ("", False)
    if not vosk_reliable:
        vosk_text = ""
    earlier = message.get("existingText", "")
    candidates = [text for text in (whisper_text, sense_text, vosk_text, earlier) if key(text)]
    counts = Counter(map(key, candidates))
    supported = counts.most_common(2)
    if supported and supported[0][1] >= 2 and (len(supported) == 1 or supported[0][1] > supported[1][1]):
        text = next(value for value in candidates if key(value) == supported[0][0])
        return {"text": text[:2000], "certainty": "clear"}
    if strong_whisper and not (key(sense_text) or key(vosk_text) or key(earlier)):
        return {"text": whisper_text[:2000], "certainty": "clear"}
    text = whisper_text if strong_whisper else sense_text or vosk_text or whisper_text
    return {"text": text[:2000], "certainty": "uncertain"}


def main():
    model_path = Path(sys.argv[1])
    first_pass = "--first-pass" in sys.argv[2:]
    model = None
    if not first_pass:
        from faster_whisper import WhisperModel
        model = WhisperModel(str(model_path), device="cpu", compute_type="int8",
                             cpu_threads=min(4, os.cpu_count() or 1), local_files_only=True)
    sense = sense_voice(model_path.parent / "sense-voice")
    vosk = vosk_model(model_path.parent.parent / "vosk-model-small-en-us-0.15")
    if first_pass:
        sense["en"] = load_sense(sense["directory"], "en")
    for line in sys.stdin:
        try:
            message = json.loads(line)
            result = recognize(model, sense, vosk, message, first_pass)
        except Exception:
            result = {"error": True}
        print(json.dumps(result, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
