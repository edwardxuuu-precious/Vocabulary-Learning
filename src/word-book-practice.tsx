import { ActionButton, BackButton, BookCard, PageHeading } from './ui-layout';
import type { AppState, LearningStartRequest } from '../shared/contracts';
import { packPracticeOptions } from '../shared/pack-practice';
import { sessionTaskProgress } from './learning-session';

export function WordBookPractice({state, busy, onStart, onBack, onSelect,onLearn}: {
  state:AppState; busy:boolean; onStart:(request:LearningStartRequest)=>void; onBack:()=>void; onSelect:()=>void;onLearn?:(packId:string)=>void;
}) {
  const books = packPracticeOptions(state);
  return <main className="learning-hub word-picker book-practice page-enter">
    <nav className="hub-nav" aria-label="词表练习导航"><BackButton onClick={onBack}>回复习</BackButton></nav>
    <PageHeading title="按词书复习" description="只复习这本书里已经学过的词。" actions={<ActionButton tone="secondary" disabled={busy} onClick={onSelect}>自己选词</ActionButton>}/>
    <ul className="stage-books book-practice-grid">{books.map(({pack,words,total,ready,unlearned,scopeChanged,resume,request},index)=>
      <BookCard key={pack.id} title={pack.title} wordCount={total} character={index%2?'optimus':'bumblebee'}
        action={busy?'准备中…':resume?'继续复习':'开始复习'} disabled={busy||scopeChanged}
        accessibleName={resume?'继续整本复习：'+pack.title:'整本复习：'+pack.title+'，'+words.length+'词'}
        unavailable={resume||words.length?undefined:'还没有学过的词'} onChoose={()=>onStart(request)}>
      <div className="book-practice-card">
      <div className="book-practice-heading"><strong>已学 {words.length} 词</strong><span>未学 {unlearned} 词</span></div>
      <div className="book-practice-pictures" aria-hidden="true">{(resume?resume.wordIds.map(id=>state.words.find(word=>word.id===id)).filter((word):word is AppState['words'][number]=>!!word):words).slice(0,3).map(word=><span key={word.id}><img src={word.imageUrl} alt=""/></span>)}</div>
      {resume?<div className="book-practice-status"><strong>进度已保存</strong><p>本轮 {resume.wordIds.length} 词 · {sessionTaskProgress(resume)?`总进度 ${sessionTaskProgress(resume)!.completed}/${sessionTaskProgress(resume)!.total} 步`:`已练完 ${resume.completedWordIds.length} 词`}</p></div>
        :null}
      {ready<total&&<p className="book-practice-pending">{total-ready} 个词还需家长准备。</p>}
      {scopeChanged&&<p className="book-practice-pending">本轮词义或素材已变化，原进度保留，请家长确认。</p>}
      {!!unlearned&&onLearn&&<ActionButton tone="secondary" forward disabled={busy} onClick={()=>onLearn(pack.id)}>学习这本书的新词</ActionButton>}
      </div></BookCard>)}</ul>
    {!books.length&&<section className="book-practice-empty"><h2>先请家长准备一本词表</h2><p>交给孩子学习后，就能在这里整本练习。</p></section>}
  </main>;
}
