"""Compare complete English pronunciations offline, after independent transcription."""
import os
import json
from pathlib import Path
import re
import sys


# Long vowels and diphthongs count as one nucleus. Stress on longer words is retained.
NUCLEUS = re.compile(r"(?:aɪ|eɪ|ɔɪ|aʊ|ɑʊ|əʊ|oʊ|ɪə|ɛə|ʊə|[aeiouɑɒæɛəɜɐɪɔʊʌɚɝyøœɨ̩])ː?")
CODA_GROUPS = ("mnŋ", "pb", "td", "kɡ", "fv", "sz", "ʃʒ", "θð")
VOWEL_GROUPS = ({"ɪ", "i", "iː"}, {"ʊ", "u", "uː"}, {"ɔː", "oʊ", "əʊ"})


def same_sound(left, right):
    if not left or not right:
        return False
    if left == right:
        return True
    # One pronunciation can omit the stress sign on an isolated monosyllable.
    # Keep stress, length and syllable differences in longer words.
    return (len(NUCLEUS.findall(left)) == len(NUCLEUS.findall(right)) == 1
            and re.sub("[ˈˌ]", "", left) == re.sub("[ˈˌ]", "", right))


def near_sound(target, heard):
    """Keep the onset, syllables and stress. Allow one local change in the final rhyme."""
    left, right = list(NUCLEUS.finditer(target)), list(NUCLEUS.finditer(heard))
    if not left or len(left) != len(right):
        return False
    first, second = left[-1], right[-1]
    before, other_before = target[:first.start()], heard[:second.start()]
    if len(left) == 1:
        before, other_before = [re.sub("[ˈˌ]", "", part) for part in (before, other_before)]
    if before != other_before:
        return False
    vowel, other_vowel = first.group(), second.group()
    tail, other_tail = target[first.end():], heard[second.end():]
    same_vowel = vowel == other_vowel
    close_vowel = any(vowel in group and other_vowel in group for group in VOWEL_GROUPS)
    if tail == "l" and not other_tail:
        # A vocalized final lateral can be transcribed as a rounded vowel ending.
        return same_vowel or {vowel, other_vowel} <= VOWEL_GROUPS[-1]
    if tail == other_tail:
        return not same_vowel and bool(before or tail) and close_vowel
    return (same_vowel and len(tail) == len(other_tail) and tail[:-1] == other_tail[:-1]
            and any(tail[-1] in group and other_tail[-1] in group for group in CODA_GROUPS))


if __name__ == "__main__":
    runtime, target, *candidates = sys.argv[1:]
    os.chdir(Path(runtime).resolve(strict=True))
    sys.path.insert(0, str(Path("python").resolve()))
    from piper.phonemize_espeak import EspeakPhonemizer
    dictionary = EspeakPhonemizer(os.path.join("python", "piper", "espeak-ng-data"))
    matches = {}
    for language, accent in [("en", "en-GB"), ("en-us", "en-US")]:
        first = "".join(dictionary.phonemize(language, target)[0])
        for word in candidates:
            if matches.get(word, {}).get("kind") == "same":
                continue
            second = "".join(dictionary.phonemize(language, word)[0])
            if same_sound(first, second):
                matches[word] = {"kind": "same", "accent": accent}
            elif word not in matches and near_sound(first, second):
                matches[word] = {"kind": "near", "accent": accent}
    print(json.dumps(matches))
