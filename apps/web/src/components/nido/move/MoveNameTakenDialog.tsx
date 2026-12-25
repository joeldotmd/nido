import type { ItemSummary } from "@nido/core/content-contract";
import { restoreNameTakenText } from "@nido/core/trash-text";
import type { MoveIfTaken } from "@/api/move-queries";
import { InlineCodeText } from "../InlineCodeText";
import {
  KEEP_BOTH_OR_REPLACE,
  NameTakenContent,
  NameTakenDialog,
  nameTakenTitle,
} from "../NameTakenDialog";

/**
 * A move waiting for its answer: `item` was to go to `to`, where the name is taken. `returnFocus`
 * is where the Move dialog gave focus back, which gets it again once the question closes.
 */
export type MoveNameTaken = {
  key: number;
  item: ItemSummary;
  to: string;
  returnFocus?: HTMLElement | null;
};

/**
 * Asks what to do when a move's new place has an item with the same name: Keep both, Replace or
 * Cancel. `onAnswer` gets the choice, or null for Cancel.
 */
export function MoveNameTakenDialog({
  question,
  onAnswer,
}: {
  question: MoveNameTaken | null;
  onAnswer(choice: MoveIfTaken | null): void;
}) {
  return (
    <NameTakenDialog open={question !== null} onCancel={() => onAnswer(null)}>
      {question ? (
        <NameTakenContent
          key={question.key}
          title={nameTakenTitle(question.item)}
          line={<InlineCodeText message={restoreNameTakenText(question.to)} />}
          choices={KEEP_BOTH_OR_REPLACE}
          returnFocus={question.returnFocus}
          onChoose={(choice: MoveIfTaken) => onAnswer(choice)}
          onCancel={() => onAnswer(null)}
        />
      ) : null}
    </NameTakenDialog>
  );
}
