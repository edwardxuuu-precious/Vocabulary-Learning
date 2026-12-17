import { ActionButton } from './ui-layout';
import {PagedList} from './ui-details';
import type {AssessmentItem} from '../shared/contracts';
import {isMeaningChoice,isSentenceChoice} from '../shared/assessment-meaning';

export function TextChoices({item,disabled,picking,onChoose,onUnavailable}:{
  item:AssessmentItem;disabled:boolean;picking?:string;onChoose:(id:string)=>void;onUnavailable:()=>void;
}){
  const english=isSentenceChoice(item);
  if(item.choices.length<2)return <div className="quest-unavailable"><p>还没有足够的{english?'英文':'中文'}选项。</p>
    <ActionButton tone="secondary" disabled={disabled} onClick={onUnavailable}>继续下一题</ActionButton></div>;
  return <div className="quest-meaning-options" role="group" aria-label={english?'英文单词':'中文意思'}>
    {item.choices.map(choice=><button type="button" key={choice.id} disabled={disabled}
      className={picking===choice.id?'is-picking':''} lang={english?'en':'zh-CN'} onClick={()=>onChoose(choice.id)}>{english?choice.term:choice.meaning}</button>)}
  </div>;
}

export function MeaningSelectionResult({items}:{items:AssessmentItem[]}){
  const questions=items.filter(isMeaningChoice);
  if(!questions.length)return null;
  return <details className="quest-system-details">
    <summary>选中文意思 · 答对 {questions.filter(item=>item.result==='correct').length} / {questions.length} 题</summary>
    <PagedList items={questions} label="选中文结果分页">{rows=><dl className="ui-key-values">{rows.map(item=>
      <div key={item.id}><dt lang="en">{item.word.term}</dt><dd data-result={item.result}>
        {item.selectedId?item.choices.find(choice=>choice.id===item.selectedId)?.meaning:item.result==='skipped'?'已跳过':'题目暂不可用'}
        {item.result==='incorrect'&&<strong>正确意思 · {item.word.meaning}</strong>}
        {item.result==='correct'&&<strong>答对了</strong>}
      </dd></div>)}</dl>}</PagedList>
  </details>;
}

export function SentenceChoiceResults({items,submitted}:{items:AssessmentItem[];submitted:boolean}){
  const questions=items.filter(isSentenceChoice);
  if(!questions.length)return null;
  return <details className="quest-system-details">
    <summary>{submitted?`选词补句 · 答对 ${questions.filter(item=>item.result==='correct').length} / ${questions.length} 题`:'查看已选的英文词'}</summary>
    <PagedList items={questions} label="补句结果分页">{rows=><div className="sentence-results">{rows.map(item=>{
      const selected=item.choices.find(choice=>choice.id===item.selectedId);
      return <section key={item.id}><strong lang="en">{item.cue?.sentence}</strong>
        <div className="ui-facts"><span>{selected?selected.term:item.response?.kind==='skipped'?'已跳过':'选项不足'}</span>
          {submitted&&item.result==='incorrect'&&<span>正确答案 <strong lang="en">{item.word.term}</strong></span>}
          {submitted&&item.result==='correct'&&<span>答对了</span>}
          {item.response?.pictureHinted&&<span>看过图片提示</span>}
        </div></section>;
    })}</div>}</PagedList>
  </details>;
}
