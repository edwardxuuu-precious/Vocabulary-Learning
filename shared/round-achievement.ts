import {assessmentDimensions,sameAssessmentWord} from './assessment.ts';
import {isSentenceChoice} from './assessment-meaning.ts';
import {formalDimensionEvidence} from './formal-mastery.ts';
import {companionIds,type CompanionCharacter} from './companions.ts';
import {companionUnlockSummary,earnedCompanionCredits,type CompanionRewardLedger} from './companion-unlocks.ts';
import type {AppState,AssessmentData,AssessmentSession,Word,WordPack} from './contracts.ts';

export interface RoundAchievement {wordIds:string[];characters:CompanionCharacter[];animations:CompanionCharacter[]}
type RewardData=AssessmentData & {words:Word[];packs:WordPack[];companionRewards?:CompanionRewardLedger};

export function saveRoundAchievement(data:RewardData,session:AssessmentSession,now:Date) {
  if (!session.submittedAt || !session.oralScoring) return;
  const previous=data.companionRewards, oldTerms=new Set(previous?.learned.map(c=>c.term));
  const ledger=earnedCompanionCredits(data,now);
  const fresh=new Set(ledger.learned.filter(c=>!oldTerms.has(c.term)).map(c=>c.term));
  const wordIds:string[]=[];
  for (const item of session.items) {
    const term=item.word.term.toLowerCase().trim().replace(/\s+/g,' ');
    if (item.result==='correct'&&!isSentenceChoice(item)&&fresh.delete(term)) wordIds.push(item.word.id);
  }
  data.companionRewards=ledger;
  if (!wordIds.length) return;
  const before=companionUnlockSummary(previous),after=companionUnlockSummary(ledger);
  const receipt=session.achievement??={wordIds:[],characters:[],animations:[]};
  receipt.wordIds.push(...wordIds.filter(id=>!receipt.wordIds.includes(id)));
  receipt.characters.push(...after.unlockedIds.filter(id=>!before.unlockedIds.includes(id)&&!receipt.characters.includes(id)));
  receipt.animations.push(...after.animationUnlockedIds.filter(id=>!before.animationUnlockedIds.includes(id)&&!receipt.animations.includes(id)));
}

export function validRoundAchievement(session:AssessmentSession) {
  const value=session.achievement;
  if (value===undefined) return true;
  const subset=(list:unknown,allowed:readonly string[])=>Array.isArray(list)&&list.length<=allowed.length&&new Set(list).size===list.length&&list.every(id=>allowed.includes(id));
  return !!session.submittedAt&&!!session.oralScoring&&!!value&&typeof value==='object'
    &&Object.keys(value).every(k=>['wordIds','characters','animations'].includes(k))
    &&subset(value.wordIds,session.wordIds)&&value.wordIds.length>0
    &&value.wordIds.every(id=>session.items.some(i=>i.word.id===id&&i.result==='correct'&&!isSentenceChoice(i)))
    &&subset(value.characters,companionIds)&&subset(value.animations,companionIds);
}

export function nextRoundPractice(state:Pick<AppState,'words'|'packs'|'assessments'|'assessmentAttempts'>,session:AssessmentSession,now:Date) {
  for (const id of session.wordIds) {
    const word=state.words.find(w=>w.id===id&&!w.deletedAt);
    const snapshot=session.items.find(i=>i.word.id===id)?.word;
    if (!snapshot||!word||!sameAssessmentWord(word,snapshot)||!state.packs.some(p=>p.id===word.packId&&p.enabled)) continue;
    const missing=assessmentDimensions.filter(dim=>!formalDimensionEvidence(state,word,dim,now).passed);
    if (missing.length) return {term:word.term,missing};
  }
}
