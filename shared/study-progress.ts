import type {LearningActivity,LearningSession,LearningStep,LearningTask} from './contracts.ts';
export const studyActivityCovered=(session:LearningSession,activity:LearningActivity)=>!!session.studyPlan?.covered.some(row=>row.activityId===activity.id);
export const studyStepCovered=(session:LearningSession,wordId:string,step:LearningStep)=>!!session.activities?.some(activity=>activity.wordId===wordId&&activity.step===step&&studyActivityCovered(session,activity));
export const resolvedStudyStep=(session:LearningSession,wordId:string,step:LearningStep)=>!!session.completedSteps?.[wordId]?.includes(step)||studyStepCovered(session,wordId,step);
export function orderedStudySteps(session:LearningSession,task:LearningTask):LearningStep[] {
  if (!session.activities) return task.steps;
  return session.activities.filter(activity=>activity.wordId===task.wordId).map(activity=>activity.step);
}
export function nextStudyStep(session:LearningSession,wordId:string) {
  const task=session.tasks?.find(task=>task.wordId===wordId);
  return task && orderedStudySteps(session,task).find(step=>!resolvedStudyStep(session,wordId,step));
}
