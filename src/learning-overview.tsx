import {PagedList} from './ui-details';
import { entryRecommendation } from '../shared/entry-recommendation';
import { newWordFlowCoverage } from '../shared/new-word-flow';
import { currentActivity } from '../shared/game-plan';
import { learningDecisionReason } from '../shared/learning-policy';
import { useState } from 'react';
import type { AppState } from '../shared/contracts';
import { wordLearningOverview, type summarizeSkill } from '../shared/learning';
import { sessionTaskProgress } from './learning-session';

function SkillObservation({ result }: { result: ReturnType<typeof summarizeSkill> }) {
  if (!result.attempts) return <span className="observation-empty">尚未练习</span>;
  if (!result.independent) return <><strong>练习过</strong><small>暂无独立答对记录</small></>;
  return <><strong>{result.independentDays > 1 ? '跨天独立答对' : '独立答对'}</strong><small>{result.independent} 次 · {result.independentDays} 天</small></>;
}

const dueDate = (time: number) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);

export function LearningOverview({ state }: { state: AppState }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'due' | 'practiced'>('all');
  const planData={...state,settings:{...state.settings,learningStrategy:state.settings.learningStrategy??'memory-loop' as const}};
  const rows = wordLearningOverview(planData,new Date(state.learningNow??Date.now()));
  const learn=entryRecommendation(planData,'learn',new Date(state.learningNow??Date.now())),review=entryRecommendation(planData,'review',new Date(state.learningNow??Date.now()));
  const coverage=state.activeSession?newWordFlowCoverage(state.activeSession):[];
  const activity=state.activeSession&&currentActivity(state.activeSession);
  const currentTasks = state.activeSession ? sessionTaskProgress(state.activeSession) : null;
  const shown = rows.filter(row => (filter === 'all' || (filter === 'due' ? row.due : row.total > 0)) && `${row.word.term} ${row.word.meaning}`.toLowerCase().includes(query.trim().toLowerCase()));
  const showSpelling = state.settings.spellingEnabled || state.attempts.some(attempt => attempt.skill === 'spell');
  return <section className="parent-panel learning-overview" aria-labelledby="learning-overview-title">
    <div className="panel-heading"><div><h2 id="learning-overview-title">每个单词，练到哪一步了</h2> </div></div>
    <div className="learning-statistics">
      <div><span>练习过的词</span><strong>{rows.filter(row => row.total > 0).length}</strong></div>
      <div><span>有独立答对记录</span><strong>{rows.filter(row => row.recognize.independent || row.listen.independent || row.recall.independent || row.spell.independent).length}</strong></div>
      <div><span>到期待复习</span><strong>{rows.filter(row => row.due).length}</strong></div>
    </div>
    <details className="review-plan-summary ui-fold">
      <summary>每日安排 · 每轮约 {state.settings.sessionMinutes} 分钟</summary>
      <dl className="ui-key-values">
        {state.activeSession&&activity&&<div><dt>当前任务</dt><dd>{learningDecisionReason(state.activeSession,activity)}</dd></div>}
        {currentTasks&&<div><dt>本轮进度</dt><dd>{currentTasks.completed} / {currentTasks.total} 个小任务</dd></div>}
        <div><dt>新轮次</dt><dd>{state.settings.learningStrategy==='classic'?'原有顺序':'分段回忆'}，已开始的轮次保留原计划。</dd></div>
        <div><dt>学习</dt><dd>{learn.resume?`继续上次 ${learn.resume.wordIds.length} 词`:learn.description}</dd></div>
        <div><dt>复习</dt><dd>{review.resume?`继续上次 ${review.resume.wordIds.length} 词`:review.description}
          {review.deferredReviewCount>0&&<> · 另有 {review.deferredReviewCount} 个到期词留到以后</>}</dd></div>
      </dl>
    </details>
    {!!coverage.length&&<details className="review-plan-summary ui-fold">
      <summary>本轮新词安排 · {coverage.length} 词</summary>
      <p>检查认识、理解、独立回忆和练习目标，仅反映教学安排。</p>
      <PagedList items={coverage} label="本轮安排分页">{page=><dl className="ui-key-values">{page.map(row=>{
        const missing=[!row.hasIntroduction&&'认识',!row.hasUnderstanding&&'理解',!row.hiddenRecall&&'回忆',!row.allGoalsPreserved&&'目标'].filter(Boolean);
        return <div key={row.wordId}><dt lang="en">{state.words.find(word=>word.id===row.wordId)?.term}</dt>
          <dd>{missing.length?`需检查 ${missing.join('、')}`:'环节齐全'} · 回忆前间隔 {row.interveningTasks} 个任务</dd></div>;
      })}</dl>}</PagedList>
    </details>}
    <details className="review-plan-summary ui-fold"><summary>练习成绩和复习规则</summary>
      <dl className="ui-key-values">
        <div><dt>独立答对</dt><dd>本次没用提示。跟读、跳过和仅录音不计入独立答对。</dd></div>
        <div><dt>口头测评</dt><dd>需有正式测试判定。待核验的录音单独列出。</dd></div>
        <div><dt>到期复习</dt><dd>每天最多 {state.settings.dailyReviewWords} 词，优先补练答错、提示或跳过的项目，其次按到期时间安排。</dd></div>
        <div><dt>学习范围</dt><dd>只安排已启用、图片已审核的词，受本轮任务量限制。</dd></div>
      </dl>
    </details>
    <div className="learning-filters"><label htmlFor="learning-search">查找单词<input id="learning-search" type="search" placeholder="英文或中文" value={query} onChange={event => setQuery(event.target.value)} /></label><div role="group" aria-label="筛选学习记录">{([{ id: 'all', label: '全部单词' }, { id: 'practiced', label: '练习过' }, { id: 'due', label: '待复习' }] as const).map(item => <button key={item.id} className={filter === item.id ? 'active' : ''} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}</div></div>
    <p className="learning-table-hint">左右滑动表格，查看完整学习记录。</p>
    <PagedList key={filter+query} label="练习记录分页" items={shown}>{page=><div className="learning-table-wrap" role="region" aria-label="逐词学习记录" tabIndex={0}><table className="learning-table"><thead><tr><th scope="col">单词</th><th scope="col">认 · 英文认义</th><th scope="col">听 · 听音辨义</th><th scope="col">读 · 独立朗读</th><th scope="col">看图回忆</th>{showSpelling && <th scope="col">拼写</th>}<th scope="col">练习记录</th><th scope="col">复习安排</th></tr></thead><tbody>{page.map(row => <tr key={row.word.id}>
      <th scope="row"><strong>{row.word.term}</strong><small>{row.word.meaning}</small>{row.historicalTotal > 0 && <small>旧义项历史 {row.historicalTotal} 次</small>}{!row.available && <small>未启用或图片待准备</small>}</th>
      <td><SkillObservation result={{...row.recognize,attempts:row.goals.recognize.attempts}} />{row.goals.recognize.verified>0&&<small>认词测试已通过</small>}</td><td><SkillObservation result={row.listen} /></td><td>{row.goals.read.recorded?<><strong>已录 {row.goals.read.recorded} 次</strong><small>{row.goals.read.verified?'朗读测试已核验通过':'待核验，不自动判对'}</small></>:<span className="observation-empty">尚未录音</span>}{row.goals.read.skipped>0&&<small>跳过 {row.goals.read.skipped} 次，待补练</small>}</td><td>{row.recallEvidence.recorded?<><strong>已录 {row.recallEvidence.recorded} 次</strong><small>未听示范 {row.recallEvidence.unprompted} 次 · 帮助后 {row.recallEvidence.helped} 次</small><small>{row.recallEvidence.verified?'回忆测试已核验通过':'未判对，需正式核验'}</small></>:<SkillObservation result={row.recall} />}{row.recallEvidence.skipped>0&&<small>跳过 {row.recallEvidence.skipped} 次</small>}</td>{showSpelling && <td><SkillObservation result={row.spell} /></td>}
      <td><strong>{row.total} 次尝试</strong><small>有提示答对 {row.hintedCorrect} 次</small><small>跟练 / 体验 {row.practiceOnly} 次</small></td>
      <td>{!row.available ? <span className="observation-empty">暂不进入学习</span> : row.nextDue === undefined ? '开始练习后安排' : <><strong className={row.due ? 'review-due' : ''}>{row.due ? '待复习' : '下次复习'}</strong><small>{dueDate(row.nextDue)}</small></>}</td>
    </tr>)}</tbody></table></div>}</PagedList>
    {!shown.length && <p className="empty-text">{rows.length ? '没有符合条件的单词。' : '还没有词表，请先在词书工坊导入。'}</p>}
  </section>;
}
