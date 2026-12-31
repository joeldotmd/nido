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
  /** The number of additional items whose names are already in use. */
  others?: number;
};

/**
 * When the name is taken, offer Keep both, Replace, and Cancel. Show the checkbox only if more
 * names conflict. Pass the choice and checkbox state to `onAnswer`. Cancel passes `null` for the
 * choice.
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
        // Reset the checkbox for each new question.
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
