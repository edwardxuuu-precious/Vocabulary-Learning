"""Optional offline second opinion for isolated English word readings."""

import base64
from collections import defaultdict
import gzip
import itertools
import json
import math
from pathlib import Path
import re
import sys

import numpy as np
import torch
from transformers import Wav2Vec2Processor, WavLMForCTC

from phones import read_speech, send


VOWELS = dict(zip("AA AE AO AW AY EH EY IH IY OW OY UH UW".split(),
                  "ɑ æ ɔ ɑʊ ɑɪ ɛ eɪ ɪ i oʊ ɔɪ ʊ u".split()))
CONSONANTS = dict(zip("B CH D DH F G HH JH K L M N NG P R S SH T TH V W Y Z ZH".split(),
                      "b tʃ d ð f ɡ h dʒ k l m n ŋ p ɹ s ʃ t θ v w j z ʒ".split()))
RHOTIC_VOWELS = dict(zip("AA AO EH IH IY UH".split(), "ɑɹ ɔɹ ɛɹ ɪɹ ɪɹ ʊɹ".split()))
AFFRICATES = {"tʃ": (("t", "ʃ"), ("ʧ",)), "dʒ": (("d", "ʒ"), ("ʤ",))}
EQUIVALENT = {"ɫ": "l", "r": "ɹ", "g": "ɡ"}
IGNORED_MARKS = {"|", "ː", "̃", "͡"}
SUPPORT_MARGIN = math.log(3)


def dictionary_phones(arpabet):
    """Convert CMUdict symbols into comparable American English phone sequences."""
    phones = []
    i = 0
    while i < len(arpabet):
        symbol = arpabet[i]
        base = symbol.rstrip("012")
        next_phone = arpabet[i + 1] if i + 1 < len(arpabet) else ""
        after_next = arpabet[i + 2] if i + 2 < len(arpabet) else ""
        if base in RHOTIC_VOWELS and next_phone == "R" and not after_next[-1:].isdigit():
            phones.append(RHOTIC_VOWELS[base])
            i += 2
            continue
        if symbol == "AH0" and next_phone == "L" and not after_next[-1:].isdigit():
            phones.append("əl")
            i += 2
            continue
        if base == "ER":
            phones.append("ɜ" if symbol == "ER1" else "ɚ")
        elif base == "AH":
            phones.append("ə" if symbol == "AH0" else "ʌ")
        elif base == "T" and i and arpabet[i - 1][-1].isdigit() and next_phone.endswith("0"):
            phones.append("ɾ")
        else:
            phones.append(VOWELS[base] if base in VOWELS else CONSONANTS[base])
        i += 1
    return tuple(phones)


def spelled_letters(word, pronunciation, dictionary):
    if len(word) < 2 or not word.isalpha():
        return False
    offsets = {0}
    for letter in word:
        offsets = {offset + len(part) for offset in offsets for part in dictionary.get(letter, ())
                   if pronunciation[offset:offset + len(part)] == part}
        if not offsets:
            return False
    return len(pronunciation) in offsets


def load_dictionary(path):
    raw = defaultdict(list)
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line in source:
            fields = line.split("#", 1)[0].split()
            if fields:
                raw[re.sub(r"\(\d+\)$", "", fields[0])].append(tuple(fields[1:]))
    return {word: {dictionary_phones(value) for index, value in enumerate(readings)
                   if index == 0 or not spelled_letters(word, value, raw)} for word, readings in raw.items()}


def remove_one(sequence):
    return [sequence[:i] + sequence[i + 1:] for i in range(len(sequence))]


def candidates(readings, all_readings):
    """Return pronunciations with one phoneme inserted, removed, or changed."""
    near = set()
    for target in readings:
        deleted = remove_one(target)
        near.update(set(deleted) & all_readings)
        for other in all_readings:
            if len(other) == len(target) + 1 and target in remove_one(other):
                near.add(other)
            elif len(other) == len(target) and any(a == b for a, b in zip(deleted, remove_one(other))):
                near.add(other)
    return near - readings


def ctc_scores(log_probs, sequences):
    lengths = np.array([2 * len(p) + 1 for p in sequences])
    states = np.zeros((len(lengths), int(lengths.max())), dtype=int)
    for row, phonemes in enumerate(sequences):
        states[row, 1:lengths[row]:2] = phonemes
    skip = (states[:, 2:] != 0) & (states[:, 2:] != states[:, :-2])
    score = np.full(states.shape, -np.inf)
    score[:, 0] = 0.0
    previous = np.full_like(score, -np.inf)
    jump = np.full_like(score, -np.inf)
    for frame in log_probs:
        previous[:, 1:] = score[:, :-1]
        jump[:, 2:] = np.where(skip, score[:, :-2], -np.inf)
        score = np.logaddexp(np.logaddexp(score, previous), jump) + frame[states]
    rows = np.arange(len(lengths))
    return np.logaddexp(score[rows, lengths - 1], np.where(lengths > 1, score[rows, lengths - 2], -np.inf))


class ChildPhones:
    def __init__(self, runtime, words):
        model_dir = runtime / "model"
        self.processor = Wav2Vec2Processor.from_pretrained(str(model_dir), local_files_only=True)
        self.model = WavLMForCTC.from_pretrained(str(model_dir), local_files_only=True, use_safetensors=True).eval()
        vocabulary = json.loads((model_dir / "vocab.json").read_text("utf-8"))
        blank = self.model.config.pad_token_id
        groups = defaultdict(list, {"": [blank]})
        for symbol, channel in vocabulary.items():
            if channel != blank:
                groups["" if symbol in IGNORED_MARKS else EQUIVALENT.get(symbol, symbol)].append(channel)
        self.ids = {symbol: index for index, symbol in enumerate(groups)}
        self.channels = tuple(channels[0] for channels in groups.values())
        self.merged = tuple((i, group) for i, group in enumerate(groups.values()) if len(group) > 1)
        dictionary = load_dictionary(runtime / "cmudict.dict.gz")
        all_readings = set().union(*dictionary.values())
        self.words = {}
        for word in words:
            readings = dictionary[word]
            expected = self.encode(readings)
            near = self.encode(candidates(readings, all_readings)) - expected
            if not expected:
                raise ValueError(f"No supported dictionary pronunciation for {word}")
            self.words[word] = sorted(expected), near

    def encode(self, readings):
        codes = set()
        for phonemes in readings:
            for sequence in itertools.product(*(AFFRICATES.get(p, (tuple(p),)) for p in phonemes)):
                tokens = tuple(itertools.chain.from_iterable(sequence))
                if all(token in self.ids for token in tokens):
                    codes.add(tuple(self.ids[token] for token in tokens))
        return codes

    def logits(self, samples):
        inputs = self.processor(samples, sampling_rate=16000, return_tensors="pt")
        with torch.inference_mode():
            return self.model(**inputs).logits[0].numpy()

    def review(self, wav, term):
        speech = read_speech(wav)
        if not speech:
            return {"supported": False}
        raw = self.logits(speech[0])
        log_probs = raw[:, self.channels].copy()
        for index, channels in self.merged:
            log_probs[:, index] = np.logaddexp.reduce(raw[:, channels], axis=1)
        log_probs -= np.logaddexp.reduce(log_probs, axis=1, keepdims=True)
        greedy = tuple(i for i, _ in itertools.groupby(log_probs.argmax(axis=-1)) if i)
        expected, near = self.words[term]
        other = sorted((near | {greedy, ()}) - set(expected))
        scores = ctc_scores(log_probs, expected + other)
        margin = float(max(scores[:len(expected)]) - max(scores[len(expected):]))
        return {"supported": math.isfinite(margin) and margin >= SUPPORT_MARGIN,
                "heard": self.processor.decode(raw.argmax(axis=-1).tolist()).strip()[:64]}


def main():
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    phones = ChildPhones(Path(sys.argv[1]), sys.argv[2:])
    phones.logits(np.zeros(9600, dtype=np.float32))
    send({"ready": True})
    for line in sys.stdin:
        request = {}
        try:
            request = json.loads(line)
            wav = base64.b64decode(request["wav"], validate=True)
            send({"id": request["id"], "childReview": phones.review(wav, request["term"])})
        except (ValueError, KeyError, OSError, RuntimeError):
            send({"id": request.get("id"), "error": "child-review-unavailable"})


if __name__ == "__main__":
    main()
