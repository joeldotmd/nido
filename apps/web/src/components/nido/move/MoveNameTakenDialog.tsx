import type { ItemSummary } from "@nido/core/content-contract";
import { useState } from "react";
import type { MoveIfTaken } from "@/api/move-queries";
import { ForOthersBox } from "../ForOthersBox";
import { InlineCodeText } from "../InlineCodeText";
import { nameTakenQuestion } from "../name-taken-text";
import {
  KEEP_BOTH_OR_REPLACE,
  NAME_TAKEN_TITLE,
  NameTakenContent,
  NameTakenDialog,
} from "../NameTakenDialog";
import { applyToAllText } from "../several/several-sentences";
import { useWorkspace } from "../workspace-context";

/**
 * A move waiting for its answer: `item` was to go to `to`, where the name is taken. `returnFocus`
 * is where the Move dialog gave focus back, which gets it again once the question closes.
 */
export type MoveNameTaken = {
  key: number;
  item: ItemSummary;
  to: string;
  returnFocus?: HTMLElement | null;
  /** In a group move, how many more items have a taken name. */
  others?: number;
};

/**
 * Asks what to do when a move's new place has an item with the same name: Keep both, Replace or
 * Cancel. `onAnswer` gets the choice, or null for Cancel, and whether it’s for the other taken
 * names too. The box for that shows only if there are any.
 */
export function MoveNameTakenDialog({
  question,
  onAnswer,
}: {
  question: MoveNameTaken | null;
  onAnswer(choice: MoveIfTaken | null, forOthers: boolean): void;
}) {
  return (
    <NameTakenDialog open={question !== null} onCancel={() => onAnswer(null, false)}>
      {question ? (
        // A new question starts with the box clear.
        <QuestionContent key={question.key} question={question} onAnswer={onAnswer} />
      ) : null}
    </NameTakenDialog>
  );
}

function QuestionContent({
  question,
  onAnswer,
}: {
  question: MoveNameTaken;
  onAnswer(choice: MoveIfTaken | null, forOthers: boolean): void;
}) {
  const { nest } = useWorkspace();
  const [forOthers, setForOthers] = useState(false);
  const { others = 0 } = question;
  return (
    <NameTakenContent
      title={NAME_TAKEN_TITLE}
      line={<InlineCodeText message={nameTakenQuestion(question.to, nest.displayName)} />}
      choices={KEEP_BOTH_OR_REPLACE}
      option={
        others > 0 ? (
          <ForOthersBox
            label={applyToAllText(others)}
            checked={forOthers}
            onChange={setForOthers}
          />
        ) : null
      }
      returnFocus={question.returnFocus}
      onChoose={(choice: MoveIfTaken) => onAnswer(choice, forOthers)}
      onCancel={() => onAnswer(null, false)}
    />
  );
}
