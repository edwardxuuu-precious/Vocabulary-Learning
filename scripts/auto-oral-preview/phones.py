import base64
import itertools
import json
import sys
from pathlib import Path

import numpy as np
import torch
from transformers import Wav2Vec2ForCTC
from word_comparison import WordComparison


BLACK_CANDIDATES = (
    ("b l æ k", "b l a k"),
    ("b æ k", "b a k", "l æ k", "l a k", "æ k", "a k"),
    ("b l ɑ k", "b l ɒ k", "b l æ t", "b l a t", "b ʌ l æ t"),
    ("b l æ ŋ k", "b l a n k", "b l æ n k", "b ʌ l æ k", "b ə l æ k", "s l æ k", "k l æ k"),
)

def send(value):
    print(json.dumps(value, ensure_ascii=True), flush=True)


def read_speech(wav):
    samples = np.frombuffer(wav, dtype="<i2", offset=44).astype(np.float32) / 32768
    frames = samples[:len(samples) // 320 * 320].reshape(-1, 320)
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    speaking = np.flatnonzero(rms > 0.007)
    if not len(speaking):
        # A quiet word can be usable when it still stands out from the room noise.
        speaking = np.flatnonzero(rms > max(.003, 4 * float(np.median(rms))))
        if len(speaking) < 3:
            return None
    lo = max(0, (speaking[0] - 8) * 320)
    hi = min(len(samples), (speaking[-1] + 9) * 320)
    if hi - lo > 16_000 * 5:
        return None
    return samples[lo:hi], samples[lo:min(len(samples), (speaking[-1] + 43) * 320)]


def normalized(samples):
    return (samples - samples.mean()) / np.sqrt(samples.var() + 1e-7)


def decode_phones(posterior, vocabulary, frame_ms):
    predicted = posterior.argmax(axis=-1)
    phones = []
    for token, indices in itertools.groupby(range(len(predicted)), key=lambda index: predicted[index]):
        frames = list(indices)
        symbol = vocabulary.get(int(token))
        if not symbol or symbol.startswith(("<", "[")) or symbol == "|":
            continue
        strength = float(posterior[frames, token].max())
        phones.append({"symbol": symbol, "strength": strength, "durationMs": len(frames) * frame_ms})
    return phones


def detect_sounds(samples, model, vocabulary):
    with torch.inference_mode():
        posterior = model(torch.from_numpy(normalized(samples)[None, :])).logits[0].softmax(dim=-1).numpy()
    return decode_phones(posterior, vocabulary, int(np.prod(model.config.conv_stride)) / 16)


def path_score(log_probs, tokens):
    # Allow blank frames and repeated phones while scoring the full recording.
    path = [0, *itertools.chain.from_iterable((token, 0) for token in tokens)]
    score = np.full(len(path), -np.inf)
    score[0] = 0.0
    skips = np.array([index >= 2 and token != 0 and token != path[index - 2]
                      for index, token in enumerate(path)])
    for frame in log_probs:
        previous = np.r_[-np.inf, score[:-1]]
        previous_distinct = np.where(skips, np.r_[-np.inf, -np.inf, score[:-2]], -np.inf)
        score = np.logaddexp(np.logaddexp(score, previous), previous_distinct) + frame[path]
    return float(np.logaddexp(score[-1], score[-2]))


def load_black_review(folder):
    folder = folder / "english-phones"
    if not (folder / "model_int8.onnx").is_file() or not (folder / "vocab.json").is_file():
        return None
    try:
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        model = ort.InferenceSession(str(folder / "model_int8.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
        tokens = json.loads((folder / "vocab.json").read_text(encoding="utf-8"))
        candidates = [[tokens[phone] for phone in candidate.split()] for group in BLACK_CANDIDATES for candidate in group]
        return model, candidates, {number: symbol for symbol, number in tokens.items()}
    except Exception:
        print("Optional black review model unavailable", file=sys.stderr, flush=True)
        return None


def review_black(samples, model, candidates, dictionary):
    logits = model.run(["logits"], {"input_values": normalized(samples)[None, :]})[0][0]
    log_probs = logits - np.logaddexp.reduce(logits, axis=1, keepdims=True)
    scores = [path_score(log_probs, tokens) for tokens in candidates]
    target_count = len(BLACK_CANDIDATES[0])
    margin = max(scores[:target_count]) - max(scores[target_count:])
    if not np.isfinite(margin):
        return None
    return {"phones": decode_phones(np.exp(log_probs), dictionary, 20), "margin": margin}


def main():
    folder = Path(sys.argv[1])
    torch.set_num_threads(4)
    models = []
    for source in (folder / "wav2vec-espeak", folder / "charsiu"):
        vocabulary = {number: symbol for symbol, number in json.loads((source / "vocab.json").read_text(encoding="utf-8")).items()}
        model = Wav2Vec2ForCTC.from_pretrained(str(source), local_files_only=True, weights_only=True).eval()
        with torch.inference_mode():
            model(torch.zeros(1, 9600))
        models.append((model, vocabulary))
    black_review = load_black_review(folder)
    comparison = None
    if len(sys.argv) > 2:
        try:
            comparison = WordComparison(sys.argv[2])
        except Exception:
            print("Optional word comparison model unavailable", file=sys.stderr, flush=True)
    send({"ready": True, "wordComparison": comparison is not None})

    for line in sys.stdin:
        request = {}
        try:
            request = json.loads(line)
            wav = base64.b64decode(request["wav"], validate=True)
            if request.get("mode") == "words":
                evidence = comparison.compare(request["term"], wav[44:]) if comparison else None
                send({"id": request["id"], "comparison": evidence})
                continue
            speech = read_speech(wav)
            phrase_matched = False
            if request.get("mode") == "phrase":
                has_speech = bool(speech)
                word = comparison.black_in_phrase(wav[44:]) if has_speech and comparison else None
                phrase_matched = word is not None
                speech = read_speech(wav[:44] + word) if phrase_matched else None
            else:
                has_speech = bool(speech)
            predictions = [detect_sounds(samples, *model) for samples, model in zip(speech, models)] if speech else [[], []]
            result = {"id": request["id"], "phones": predictions, "hasSpeech": has_speech, "phraseMatched": phrase_matched}
            if black_review and speech and request.get("term") == "black":
                try:
                    review = review_black(speech[0], *black_review)
                    if review is not None:
                        result["blackReview"] = review
                except Exception:
                    # The two primary models can still return a judgment.
                    pass
            send(result)
        except (ValueError, KeyError, OSError, RuntimeError):
            send({"id": request.get("id"), "error": "phone-analysis-failed"})


if __name__ == "__main__":
    main()
