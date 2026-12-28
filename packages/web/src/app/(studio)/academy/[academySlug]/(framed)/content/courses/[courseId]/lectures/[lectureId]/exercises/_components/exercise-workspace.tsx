'use client';

import type { CourseOutline, ExerciseSolutionEntry } from "@cove/shared";

import { Code2, ListChecks } from 'lucide-react';
import * as React from 'react';
import { ExerciseImageProvider } from '@/components/studio/lesson-image-providers';
import { LessonVideoAuthoringProvider } from '@/components/video/lesson-video-authoring';
import { manualApi } from '@/lib/manual-api';
import { ChoiceSelector } from '@/components/studio/choice-selector';
import { useSearchParams } from 'next/navigation';
import { ReferencePdfPicker } from '@/components/pdf/reference-pdf-picker';
import { useTranslation } from 'react-i18next';
import { AiLibraryPanel } from './ai-library-panel';
import { QuizEditor } from './quiz-editor';
import type { ExerciseAuthoringContext } from '@cove/shared';

import { useExerciseAuthoring } from '../_hooks/use-exercise-authoring';
import { exerciseCompleteness, withLanguage } from '../_lib/exercise-draft';
import { SubmissionPolicyEditor } from './submission-policy-editor';
import { AnswersEditor } from './answers-editor';
import { BasicInformation } from './basic-information';
import { ExerciseActions } from './exercise-actions';
import { ExerciseHeader } from './exercise-header';
import { HintsEditor } from './hints-editor';
import { PreviewModal } from './preview-modal';
import { StarterCodeEditor } from './starter-code-editor';
import { ProjectEditor } from './project-editor';
import { isCompiledLanguage, isProjectLanguage, starterBundleFor, type CompiledLanguage, type ExerciseProject } from '@cove/shared';
import { projectTemplate } from '@/lib/workspace/file-bundle';
import { compiledStarterTemplates, sourceFileName } from '@/lib/workspace/exercise-language';
import { SolutionCodeEditor } from './solution-code-editor';

export function ExerciseWorkspace({
  academyId,
  courseId,
  lectureId,
  initialContext,
  canEdit,
  canManageReferences,
  initialOutline,
  initialSolutions,
}: {
  academyId: string;
  courseId: string;
  lectureId: string;
  initialContext: ExerciseAuthoringContext;
  canEdit: boolean;
  canManageReferences: boolean;
  initialOutline?: CourseOutline;
  initialSolutions: ExerciseSolutionEntry[];
}) {
  const { t: tq } = useTranslation('quiz');
  const { t: tf } = useTranslation('exercise-files');
  const { t } = useTranslation(['content', 'pdf-practice']);
  const arduinoTest = initialContext.course.language === 'ARDUINO' && initialContext.lecture.kind === 'TEST';
  const requireReferencePdf = useSearchParams().get('referencePdf') === 'required'
    && !initialContext.material && !arduinoTest && canManageReferences;
  const authoring = useExerciseAuthoring({
    target: { academyId, courseId, lectureId },
    initialContext,
    canEdit,
    initialSolutions,
    requireReferencePdf,
  });
  const { draft, editable, update } = authoring;
  const showReferencePicker = !draft.quiz && !arduinoTest && (canManageReferences || draft.referencePdfMaterialId);
  const programmingLabel = draft.language === 'ARDUINO' ? tf('arduino.title') : tq('programming');
  // Pictures uploaded in this session show from memory until the problem is saved.
  const [localImages] = React.useState(() => new Map<string, string>());
  React.useEffect(() => () => { for (const url of localImages.values()) URL.revokeObjectURL(url); }, [localImages]);
  const uploadImage = React.useCallback(async (file: File) => {
    const asset = await manualApi.upload({ academyId, courseId }, file);
    const src = `cove-asset:${asset.assetId}`;
    localImages.set(src, URL.createObjectURL(file));
    return src;
  }, [academyId, courseId, localImages]);

  const assessmentEditors = (<>
        {editable ? (
          <SolutionCodeEditor
            error={authoring.errorFor('solution')}
            starterBundle={draft.sourceProject ? draft.starterCode : null}
            language={draft.language}
            onChange={(solutions) => update('solutions', solutions)}
            value={draft.solutions}
          />
        ) : null}
        <HintsEditor
          editable={editable}
          hints={draft.hints}
          update={(hints) => update('hints', hints)}
        />
  </>);

  return (
    <ExerciseImageProvider academyId={academyId} materialId={authoring.savedMaterialId ?? undefined} preview local={localImages}>
    <LessonVideoAuthoringProvider target={{ academyId, courseId, lectureId }}>
    <div className="mx-auto max-w-6xl space-y-5">
      <ExerciseHeader authoring={authoring} context={initialContext} />

      <main className="min-w-0 space-y-5">
        <div className="max-w-sm space-y-2">
          <p className="text-sm font-semibold text-sub">{tq('type')}</p>
          {!editable || initialContext.material || requireReferencePdf ? <div className="flex min-h-11 items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold">
            {draft.quiz ? <ListChecks aria-hidden className="size-4 text-brand" /> : <Code2 aria-hidden className="size-4 text-brand" />}
            {draft.quiz ? tq('single_answer') : programmingLabel}
          </div> : <ChoiceSelector label={tq('type')} selectedId={draft.quiz ? 'quiz' : 'python'}
            list={[{ id: 'python', name: programmingLabel }, { id: 'quiz', name: tq('single_answer') }]}
            onSelect={(item) => update('quiz', item.id === 'quiz'
              ? { choices: Array.from({ length: 4 }, () => ({ id: crypto.randomUUID(), text: '' })), correctChoiceId: '', explanation: '' }
              : null)} />}
        </div>
        {showReferencePicker ? <ReferencePdfPicker
          target={{ academyId, courseId, lectureId }}
          initialOutline={initialOutline}
          value={draft.referencePdfMaterialId}
          disabled={!editable || !canManageReferences}
          onChange={id => update("referencePdfMaterialId", id)}
          onTitleAvailable={title => {
            if (!initialContext.material && !draft.title.trim()) update("title", title.slice(0, 200));
          }}
        /> : null}
        {requireReferencePdf && !draft.referencePdfMaterialId ? <p role="status" className="text-sm text-sub">
          {t(draft.language === 'ARDUINO' ? 'pdf-practice:arduino_required' : 'pdf-practice:required')}
        </p> : null}
        <BasicInformation
          authoring={authoring}
          draft={draft}
          editable={editable}
          onImageUpload={uploadImage}
          update={update}
          courseLanguage={initialContext.course.language}
          aiTeacher={initialContext.course.aiTeacherEnabled}
          onLanguageChange={(language) => {
            const next = withLanguage(draft, language);
            update('language', next.language);
            update('starterCode', next.starterCode);
            update('grading', next.grading);
          }}
        />
        {draft.quiz ? <QuizEditor value={draft.quiz} disabled={!editable} onChange={(quiz) => update('quiz', quiz)} /> : <>
        {isCompiledLanguage(draft.language) ? (
          <FileModeSwitch
            editable={editable}
            multiple={Boolean(draft.sourceProject)}
            onChange={(multiple) => {
              if (multiple) {
                const project = projectFromStarter(draft.starterCode, draft.language as CompiledLanguage);
                update('sourceProject', project);
                update('starterCode', starterBundleFor(project));
              } else {
                if (!window.confirm(tf(draft.language === 'JAVA' ? 'java_to_single' : 'to_single_confirm'))) return;
                const project = draft.sourceProject!;
                const main = project.files.find((file) => file.path === (draft.language === 'JAVA' ? 'Main.java' : project.sources[0])) ?? project.files[0];
                update('sourceProject', null);
                update('starterCode', main?.content ?? '');
              }
            }}
          />
        ) : null}
        {draft.sourceProject && isProjectLanguage(draft.language) ? (
          <ProjectEditor
            editable={editable}
            language={draft.language}
            project={draft.sourceProject}
            onChange={(project) => {
              update('sourceProject', project);
              update('starterCode', starterBundleFor(project));
            }}
          />
        ) : draft.language === 'ARDUINO' ? (
          <p role="alert" className="text-danger">{tf('arduino.missing')}</p>
        ) : (
          <StarterCodeEditor
            editable={editable}
            language={draft.language}
            onChange={(starterCode) => update('starterCode', starterCode)}
            value={draft.starterCode}
          />
        )}
        <SubmissionPolicyEditor exam={initialContext.lecture.kind === 'TEST'} draft={draft} editable={editable} onChange={policy => update('submissionPolicy', policy)} onAssessmentChange={value => update('manualAssessment', value)} />
        {(draft.submissionPolicy ?? 'AUTOMATIC') === 'AUTOMATIC' ? <div data-testid="grading-cases">        <AnswersEditor
          editable={editable}
          error={authoring.errorFor('test')}
          grading={draft.grading}
          gradingIssues={authoring.gradingIssues}
          testCases={draft.testCases}
          update={(testCases) => update('testCases', testCases)}
          updateGrading={(grading, testCases) => {
            update('grading', grading);
            update('testCases', testCases);
          }}
        />
</div> : null}
        <details className="rounded-xl border border-border bg-card p-5">
          {/* The answer is required whenever Submit grades automatically; only hints are always optional. */}
          <summary className="cursor-pointer text-sm font-semibold text-sub">{t(exerciseCompleteness(draft).find((row) => row.id === 'solution')?.optional ? 'pdf-practice:solutions_hints' : 'pdf-practice:solutions_hints_required')}</summary>
          <div className="mt-4 space-y-5">{assessmentEditors}</div>
        </details>
        {/* Its own section: nothing in it has to be filled in, so it stays out of the required box. */}
        {authoring.savedMaterialId && initialContext.course.aiTeacherEnabled ? (
          <AiLibraryPanel academyId={academyId} courseId={courseId} editable={editable} materialId={authoring.savedMaterialId} />
        ) : null}
        </>}
        <ExerciseActions authoring={authoring} />
      </main>

      {authoring.previewOpen ? (
        <PreviewModal draft={draft} onClose={authoring.closePreview} />
      ) : null}
    </div>
    </LessonVideoAuthoringProvider>
    </ExerciseImageProvider>
  );
}

/**
 * A problem's own code as a project's start: an untouched template becomes
 * Elice's three-file example, anything an author wrote becomes `main.c` (or
 * `main.cpp`), compiled and open.
 */
function projectFromStarter(starterCode: string, language: CompiledLanguage): ExerciseProject {
  if (!starterCode.trim() || starterCode === compiledStarterTemplates[language]) return projectTemplate(language);
  const path = sourceFileName(language);
  return {
    version: 1,
    files: [{ path, content: starterCode, readOnly: false, hidden: false, openByDefault: true }],
    sources: [path],
    includeLearnerSources: false,
    fileTree: 'CLOSED',
  };
}

function FileModeSwitch({ multiple, editable, onChange }: { multiple: boolean; editable: boolean; onChange: (multiple: boolean) => void }) {
  const { t } = useTranslation('exercise-files');
  return (
    <div role="radiogroup" aria-label={t('title')} className="inline-flex rounded-lg border border-border bg-card p-1 text-sm">
      {[false, true].map((value) => (
        <button
          key={String(value)}
          type="button"
          role="radio"
          aria-checked={multiple === value}
          disabled={!editable}
          onClick={() => multiple !== value && onChange(value)}
          className={`rounded-md px-3 py-1.5 font-semibold ${multiple === value ? 'bg-brand text-on-brand' : 'text-sub hover:text-text'}`}
        >
          {t(value ? 'multiple' : 'single')}
        </button>
      ))}
    </div>
  );
}
