import type {AssessmentSession,Word} from './contracts.ts';


type PictureWord=Pick<Word,'term'|'meaning'|'imageUrl'|'partOfSpeech'|'learningVersion'|'pictureTest'>;

export function needsUsageContext(word:Pick<Word,'term'|'partOfSpeech'>) {
  return ['conjunction','preposition','determiner','pronoun'].includes(word.partOfSpeech??'')
    || /^(?:am|is|are|be|was|were|been|being)$/i.test(word.term.trim());
}

/** A meaning illustration may be suitable for teaching without identifying an answer on its own. */
export function quizPicture(word:PictureWord) {
  const approved=word.pictureTest;
  if (approved && approved.imageUrl===word.imageUrl && approved.learningVersion===(word.learningVersion??0)) return approved.use==='quiz';
  // A single scene for a conjunction or copula generally illustrates the whole sentence.
  return !(word.partOfSpeech==='conjunction' || /^(?:am|is|are|be|was|were|been|being)$/i.test(word.term.trim()));
}

/** Freeze an unavailable response only for a reached system item, in the original order. */
export function deferStudyPictures(session:AssessmentSession,words:Word[],now:Date){
  if(!session.oralScoring||session.submittedAt)return;
  for(const item of session.items){
    if(item.response)continue;
    const word=words.find(w=>w.id===item.word.id);
    if(item.dimension!=='look'||item.choices.length||!word||quizPicture(word))break;
    item.response={version:1,kind:'unavailable',answeredAt:now.toISOString()};
  }
}
