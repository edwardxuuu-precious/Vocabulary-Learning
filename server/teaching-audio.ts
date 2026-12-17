// Only the isolated English demonstration is spoken with this pronunciation.
// Keep "our" in the curriculum, assessment targets, transcripts and sentences.
// The existing voice says a very short "our" that is hard to distinguish from
// "are". Its reviewed "hour" clip gives the full diphthong and a distinct key.
export function spokenText(text:string,voice?:{locale:string;teachingWord?:boolean}){
  return voice?.teachingWord===true&&voice.locale==='en-US'&&/^our$/i.test(text.trim())?'hour':text;
}
