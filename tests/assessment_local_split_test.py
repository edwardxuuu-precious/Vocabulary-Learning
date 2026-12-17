"""Run with the assessment worker's local Python runtime."""
import importlib.util
import base64
import io
import wave
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


path = Path(__file__).resolve().parents[1] / 'server/integrations/assessment-local.py'
spec = importlib.util.spec_from_file_location('assessment_local', path)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class SplitReadingTest(unittest.TestCase):
    def test_only_an_explicit_practice_repeat_slows_the_unprompted_pair(self):
        audio = worker.np.arange(8000, dtype="<i2")
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as stream:
            stream.setparams((1, 2, 16000, 0, "NONE", ""))
            stream.writeframes(audio.tobytes())
        message = {"language": "en", "audio": base64.b64encode(buffer.getvalue()).decode("ascii")}
        with patch.object(worker, "initial_readings", return_value=[]) as listen:
            worker.recognize(None, {}, None, message, first_pass=True)
            original = listen.call_args.args[2]
            self.assertEqual(len(original), len(audio))
            worker.recognize(None, {}, None, dict(message, turnCheck={"mode": "practice-slow"}), first_pass=True)
            self.assertEqual(len(listen.call_args.args[2]), 8889)
            self.assertEqual(listen.call_count, 2)
            worker.recognize(None, {}, None, message, first_pass=True)
            worker.np.testing.assert_array_equal(listen.call_args.args[2], original)

    def test_practice_word_preserves_a_reliable_prepared_reading_without_rerunning_the_first_pair(self):
        model, sense, vosk, prepared = object(), {}, object(), object()
        audio = worker.np.array([.08, -.01, .4], dtype="float32")
        with patch.object(worker, "speech_window", return_value=prepared), \
                patch.object(worker, "decode_window") as decode:
            decode.return_value = {"evidence": [{"engine": "whisper", "text": "cloud"}]}
            answer = worker.recognize_evidence(model, sense, vosk, audio, "en", turn_mode="practice-word")
            decode.assert_called_once()
            self.assertIs(decode.call_args.args[3], prepared)
            self.assertEqual(decode.call_args.kwargs, {"initial": []})
            self.assertIs(answer, decode.return_value)

    def test_weak_prepared_word_retries_at_natural_level_and_returns_only_one_engine(self):
        prepared = object()
        audio = worker.np.array([.08, -.01, .4], dtype="float32")
        usable = {"evidence": [{"engine": "whisper", "text": "word"}]}
        with patch.object(worker, "speech_window", return_value=prepared), \
                patch.object(worker, "decode_window", side_effect=[{"evidence": []}, usable]) as decode:
            answer = worker.recognize_evidence(None, {}, None, audio, "en", turn_mode="practice-word")
            self.assertEqual(decode.call_count, 2)
            worker.np.testing.assert_array_equal(decode.call_args.args[3], worker.np.pad(audio, 1600))
            self.assertIs(answer, usable)

    def test_slower_check_can_only_confirm_the_same_independently_repeated_word(self):
        def reading(text, usable=False):
            return worker.initial_outcome([{"engine": "whisper", "text": text, "usable": usable}])

        audio = worker.np.zeros(16000, dtype="float32")
        first, second = reading("Window!"), reading("window")
        for extra in [reading("Window.", True), reading("widow", True), reading("window")]:
            with self.subTest(extra=extra), patch.object(worker, "decode_window",
                                                        side_effect=[first, second, extra]) as decode:
                result = worker.practice_word(None, audio, audio)
                self.assertEqual(decode.call_count, 3)
                self.assertGreater(len(decode.call_args.args[3]), len(audio) + 3200)
                self.assertEqual(decode.call_args.kwargs, {"initial": []})
                self.assertIs(result, extra if extra["text"] == "Window." else second)

    def test_practice_never_searches_for_a_word_in_conflicting_long_or_empty_audio(self):
        def weak(text):
            return worker.initial_outcome([{"engine": "whisper", "text": text, "usable": False}])

        for prepared, raw, length in [("ship", "sheep", 8000), ("a cat", "a cat", 8000),
                                      ("", "", 8000), ("repeat", "repeat", 32001)]:
            with self.subTest(raw=raw), patch.object(worker, "decode_window",
                                                      side_effect=[weak(prepared), weak(raw)]) as decode:
                result = worker.practice_word(None, worker.np.zeros(length), object())
                self.assertEqual(decode.call_count, 2)
                self.assertFalse(result["evidence"])

    def test_short_turn_requires_independent_whole_words_and_keeps_the_actual_whisper_window(self):
        raw = [{"engine": "sense", "text": "book", "usable": True},
               {"engine": "vosk", "text": "book", "usable": True, "confidence": .98}]
        cut = [raw[0], dict(raw[1], confidence=.74, usable=False)]
        for other in ([cut[0]], [cut[0], dict(cut[1], text="look")], [cut[0], dict(cut[1], confidence=.5)]):
            self.assertFalse(worker.stable_boundary_word(raw, other))
        audio, window = worker.np.zeros(16000), worker.np.zeros(13000)
        with patch.object(worker, "speech_window", return_value=window), \
             patch.object(worker, "initial_readings", side_effect=[raw, cut]), \
             patch.object(worker, "decode_window") as decode:
            probe = worker.recognize_evidence(None, {}, None, audio, "en", turn_mode="boundary")
            decode.assert_not_called()
            for text, usable, expected_calls in (("Book!", True, 1), ("look", True, 2), ("book", False, 2)):
                with self.subTest(text=text, usable=usable):
                    decode.reset_mock()
                    decode.side_effect = lambda model, sense, vosk, wave, lang, initial: worker.initial_outcome([
                        {"engine": "whisper", "text": text, "usable": usable}, *initial])
                    out = worker.recognize_evidence(None, {}, None, audio, "en", turn_mode="short-turn",
                                                    boundary_readings=probe["boundaryReadings"])
                    self.assertEqual(decode.call_count, expected_calls)
                    self.assertEqual(bool(out.get("unanimousTurn")), expected_calls == 1)
                    if expected_calls == 1:
                        self.assertEqual({r["engine"] for r in out["evidence"]}, {"sense", "vosk", "whisper"})
                        self.assertEqual(out["observations"][0]["window"], "prepared")
                        decode.reset_mock()
                        full = worker.recognize_evidence(None, {}, None, audio, "en", turn_mode="complete-turn",
                                                         boundary_readings=probe["boundaryReadings"],
                                                         prepared_whisper=out["observations"][0])
                        self.assertIs(decode.call_args.args[3], audio)
                        self.assertEqual(decode.call_count, 1)
                        self.assertNotIn("unanimousTurn", full)

    def test_speech_detector_alone_cannot_discard_a_possible_negation(self):
        with patch.object(worker, "speech_window", return_value=None), \
             patch.object(worker, "initial_readings", side_effect=lambda *args: self.prefix), \
             patch.object(worker, "decode_window") as decode:
            for words, quiet in (([], True), (["um"], True), (["not"], False), (["my"], False)):
                self.prefix = [{"engine": "sense", "text": text, "usable": True} for text in words]
                out = worker.recognize_evidence(None, {}, None, worker.np.zeros(16000), "en", turn_mode="boundary")
                self.assertEqual(out["quietLeadIn"], quiet)
                self.assertEqual(out["evidence"], [])
                self.assertFalse(any(row["usable"] for row in out["observations"]))
            decode.assert_not_called()

    def test_stable_pair_requires_two_independent_usable_readings_on_both_windows(self):
        sense = {"engine": "sense", "text": "oh", "usable": True}
        vosk = {"engine": "vosk", "text": "all", "confidence": .90, "usable": True}
        raw = [sense, vosk]
        self.assertEqual(len(worker.stable_pair(raw, raw)["evidence"]), 2)
        for cut in ([sense], [sense, sense], [sense, dict(vosk, text="and")],
                    [sense, dict(vosk, confidence=.7)], [sense, dict(vosk, usable=False)]):
            self.assertIsNone(worker.stable_pair(raw, cut))

    def test_only_the_unmodified_original_window_reuses_its_first_reading(self):
        audio = worker.np.zeros(16000)
        prepared = audio.copy()
        first = [{'engine': 'sense', 'text': 'but', 'usable': True}]
        reply = {'evidence': [], 'observations': []}
        with patch.object(worker, 'speech_window', return_value=prepared), \
             patch.object(worker, 'decode_window', return_value=reply) as decode:
            worker.recognize_evidence(None, {}, None, audio, 'en', first)
        cut, raw = decode.call_args_list
        self.assertIs(cut.args[3], prepared)
        self.assertEqual(len(cut.args), 5)
        self.assertIs(raw.args[3], audio)
        self.assertIs(raw.args[5], first)

    def test_auto_language_is_diagnostic_and_its_failure_preserves_primary_chinese_evidence(self):
        for automatic in ('brown', RuntimeError('optional recognizer unavailable')):
            with self.subTest(automatic=automatic):
                evidence = [{'engine': 'sense', 'text': '棕色'}]
                result = {'evidence': evidence, 'observations': [dict(evidence[0], usable=True)]}
                with patch.object(worker, 'speech_window', return_value=object()), \
                     patch.object(worker, 'decode_window', return_value=result), \
                     patch.object(worker, 'decode_sense', side_effect=automatic if isinstance(automatic, Exception) else None,
                                  return_value=automatic):
                    out = worker.recognize_evidence(None, {}, None, None, 'zh')
                self.assertEqual(out['evidence'], [{'engine':'sense','text':'棕色'}])
                self.assertEqual(out['observations'][0].get('autoLanguageText'), automatic if isinstance(automatic, str) else None)

    def check_parts(self, text, pairs):
        words = [SimpleNamespace(word=part, probability=p) for part, p in pairs]
        model = Mock()
        model.transcribe.return_value = ([SimpleNamespace(words=words)], None)
        return worker.weak_split_reading(model, None, text, {})

    def test_low_confidence_parts_do_not_form_a_clear_competing_word(self):
        self.assertTrue(self.check_parts('Boo-wah!', [(' Boo', .1964), ('-wah!', .6056)]))

    def test_clearly_heard_parts_and_changed_alignments_keep_their_vote(self):
        self.assertFalse(self.check_parts('blue-green', [('blue', .9), ('-green', .4)]))
        self.assertFalse(self.check_parts('Boo-wah!', [(' Boo', .2), ('-way!', .4)]))
        self.assertFalse(self.check_parts('Boo-wah!', []))

    def test_a_different_standalone_word_is_not_reclassified(self):
        model = Mock()
        self.assertFalse(worker.weak_split_reading(model, None, 'black', {}))
        model.transcribe.assert_not_called()


if __name__ == '__main__':
    unittest.main()
