<script lang="ts">
  // The facilitator's question composer for the circle: set the question, or save an edit to
  // the current one. A carried-in question is shown read-only beside this form, never edited.
  import type { FlowView } from '@libcon/agent-peer';
  import { untrack } from 'svelte';

  import type { BoardCard } from './board';
  import { submitOnEnter } from './interaction/keyboard';
  import { build } from '@libcon/engine';
  import { useRoomActions } from '#lib/room-actions';

  interface Props {
    readonly view: FlowView;
    readonly questionId: string | undefined;
    readonly currentQuestion: BoardCard | undefined;
  }

  let { view, questionId, currentQuestion }: Props = $props();

  const actions = useRoomActions();
  let questionDraft = $state('');
  let questionTouched = $state(false);
  $effect(() => {
    if (questionTouched) return;
    if (currentQuestion === undefined) return;
    questionDraft = currentQuestion.text;
    questionTouched = true;
  });

  // A new step's question is a new draft: never carry the previous one into it.
  let previousStep = untrack(() => view.stepId);
  $effect(() => {
    if (view.stepId === previousStep) return;
    previousStep = view.stepId;
    questionDraft = currentQuestion?.text ?? '';
    questionTouched = currentQuestion !== undefined;
  });

  function saveQuestion(event: SubmitEvent): void {
    event.preventDefault();
    const text = questionDraft.trim();
    if (text === '' || questionId === undefined || !view.canFacilitate) return;
    if (currentQuestion?.noteId !== undefined) {
      if (currentQuestion.text !== text)
        actions.dispatch(build.editNote(questionId, currentQuestion.noteId, text));
    } else {
      actions.saveNote(questionId, text);
    }
  }
</script>

<form class="seat-question-form" onsubmit={saveQuestion}>
  <label class="spot-field">
    <span class="label-caps opacity-75">The question for the circle</span>
    <textarea
      class="textarea w-full text-base"
      data-testid="spotlight-question-input"
      data-note-composer={currentQuestion?.noteId === undefined ? questionId : undefined}
      data-note-edit={currentQuestion?.noteId === undefined ? undefined : ''}
      rows="2"
      maxlength="2000"
      placeholder="What do we want to understand about lived experience?"
      bind:value={questionDraft}
      oninput={() => (questionTouched = true)}
      onkeydown={submitOnEnter}></textarea>
  </label>
  <button type="submit" class="btn btn-primary btn-sm" data-testid="spotlight-question-save">
    {currentQuestion?.noteId === undefined ? 'Set question' : 'Save question'}
  </button>
</form>

<style>
  .seat-question-form {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    width: min(100%, 40rem);
    margin-inline: auto;
  }
  .spot-field {
    flex: 1;
    min-width: 0;
  }
  .spot-field .textarea {
    width: 100%;
    min-height: 3rem;
    max-height: 10rem;
    field-sizing: content;
    font-size: 1.125rem;
    resize: none;
  }
</style>
