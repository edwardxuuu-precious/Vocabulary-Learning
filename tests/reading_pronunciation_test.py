import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / "scripts/nova-voice/compare-pronunciation.py"
spec = importlib.util.spec_from_file_location("reading_pronunciation", path)
phonetics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(phonetics)


class ReadingPronunciationTest(unittest.TestCase):
    def test_near_final_rhymes_and_whole_word_homophones_stay_distinct(self):
        for target, rival in [("kˈeɪm", "kˈeɪn"), ("ˈɔːl", "ˈoʊ"), ("fˈiːl", "fˈiː"),
                              ("bˈæɡ", "bˈæk"), ("ʃˈɪp", "ʃˈiːp"), ("θˈɪn", "θˈɪŋ")]:
            with self.subTest(target=target, rival=rival):
                self.assertTrue(phonetics.near_sound(target, rival))
                self.assertFalse(phonetics.same_sound(target, rival))
        self.assertTrue(phonetics.same_sound("nˈaɪt", "naɪt"))

    def test_distant_words_extra_syllables_and_moved_stress_cannot_corroborate(self):
        for target, rival in [("kˈeɪm", "ɡˈeɪn"), ("ˈɔːl", "ˈaɪ"), ("ˈæm", "ˈænd"),
                              ("kˈeɪm", "kˈeɪnə"), ("sˈɪŋə", "sɪŋˈə"), ("bˈʌt", "bˈæt"),
                              ("nˈaɪt", "lˈaɪt"), ("ˈæt", "ˈɪt"), ("", "ə")]:
            with self.subTest(target=target, rival=rival):
                self.assertFalse(phonetics.near_sound(target, rival))


if __name__ == "__main__":
    unittest.main()
