import {gameRegistry} from '../../shared/game-registry.ts';

// Independent of the journey functions. Removing or renaming an inspection
// must not turn a missing state into a passing report.
const pages=[
  'startup reconnect home packs album word selection swap library library-open growth growthwords challenge challenge-open learn review',
  'gate parent testmode records rounds detail results settings preferences activity pause resume waiting',
  'study-data portrait biography animation-status animation-open earned medal medal-info target calendar abilities word-evidence',
  'test-history test-evidence parent-test challenge-history check-list onsite round-word judgments voice-log',
  'observations observation-form effort effort-data probes probe-data proposals materials providers backup restore sound-check',
  'import pack pack-details edit-pack delete-pack review-switch approved-images zoom edit-word lesson-plan missing-audio pending-art',
  'choose-review books game-hall locked-games game help art-review vocabulary pending recordings-data',
  'challenge-intro oral-question challenge-break answers answers-open answers-oral old-choices sentence-summary recognizers scope',
  'legacy-rounds adjust adjust-confirm previous-hub daily-choice review-rules samples legacy-record screen-rest rest-pin',
  'sample-save sample-help sample-custom sample-reward sample-sentence sample-reading sample-choose board-help'
];
export const requiredCases=[
  ...['unclear','different','matched','close','unavailable','timeout'].map(key=>'practice-'+key),
  ...pages.flatMap(line=>line.split(' ')),
  ...'retry questions recognition recordings complete failed processing meaning manual'.split(' ').map(key=>'result-'+key),
  ...'listen recognize sound read spell spell-filled judge memory recall practice-look practice-read practice-en-zh practice-zh-en'.split(' ').map(key=>'lesson-'+key),
  ...['hint','read-word','choose-picture','choose-meaning','choose-sentence'].map(key=>'question-'+key),
  ...gameRegistry.map(game=>'board-'+game.kind)
];
