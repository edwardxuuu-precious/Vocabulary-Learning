import json


PRONUNCIATIONS = {
    'am': (('am',), ('em', 'm', 'an', 'and', 'ham', 'um', "i'm", 'i am', 'sam')),
    'are': (('are', 'r'), ('art', 'or', 'our', 'ah', 'am')),
    'ate': (('ate', 'eight'), ('eat', 'it', 'at', 'aid', 'hate')),
    'black': (('black',), ('back', 'lack', 'block', 'blank', 'slack', 'clack', 'buck', 'break')),
    'be': (('be', 'bee', 'b'), ('pea', 'see', 'bay', 'fee', 'me', 'he', 'key')),
}


def margin(alternatives, targets):
    if not alternatives or alternatives[0]['text'] not in targets:
        return None
    best = alternatives[0]['confidence']
    competing = [row['confidence'] for row in alternatives if row['text'] not in targets]
    return best - max(competing) if competing else 5.0


class WordComparison:
    def __init__(self, folder):
        from vosk import KaldiRecognizer, Model, SetLogLevel
        SetLogLevel(-1)
        self.model = Model(folder)
        self.recognizer = KaldiRecognizer

    def alternatives(self, pcm, grammar=None, words=False):
        recognizer = (self.recognizer(self.model, 16000, grammar) if grammar
                      else self.recognizer(self.model, 16000))
        recognizer.SetMaxAlternatives(6)
        if words:
            recognizer.SetWords(True)
        recognizer.AcceptWaveform(pcm)
        return json.loads(recognizer.FinalResult()).get('alternatives', [])

    def compare(self, term, pcm):
        targets, competitors = PRONUNCIATIONS[term]
        grammar = json.dumps([*targets, *competitors, '[unk]'])
        open_reading = self.alternatives(pcm)
        contrast_reading = self.alternatives(pcm, grammar)
        result = {'openMargin': margin(open_reading, targets), 'contrastMargin': margin(contrast_reading, targets)}
        if open_reading:
            result['openText'] = open_reading[0]['text']
        if open_reading and contrast_reading:
            alternative = open_reading[0]['text']
            if alternative in competitors and contrast_reading[0]['text'] == alternative:
                result['alternative'] = {'word': alternative, 'openMargin': margin(open_reading, (alternative,)),
                                         'contrastMargin': margin(contrast_reading, (alternative,))}
        return result

    def black_in_phrase(self, pcm):
        targets, competitors = PRONUNCIATIONS['black']
        expected = 'read black again'
        phrases = [f'read {word} again' for word in (*targets, *competitors)]
        open_reading = self.alternatives(pcm, words=True)
        contrast_reading = self.alternatives(pcm, json.dumps([*phrases, '[unk]']))
        if ((margin(open_reading, (expected,)) or 0) < .35
                or (margin(contrast_reading, (expected,)) or 0) < .75):
            return None
        words = open_reading[0].get('result', [])
        if [part.get('word') for part in words] != ['read', 'black', 'again']:
            return None
        start = int(words[1]['start'] * 16000)
        end = int(words[1]['end'] * 16000)
        if not (0 <= start < end <= len(pcm) // 2 and 1600 <= end - start <= 24_000):
            return None
        # Use the located word and a little room for its consonant release.
        return bytes(3840) + pcm[2 * max(0, start - 120):2 * (end + 200)] + bytes(19200)
