import type { UploadClash, UploadItem } from "@nido/core/content-contract";
import { useId, useState } from "react";
import { Checkbox, Label } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { NameTakenContent, NameTakenDialog, type NameTakenChoice } from "../NameTakenDialog";
import { clashWords, forOthersLabel } from "./upload-sentences";

/** A taken name the clash dialog asks about, with how many `others` are still to be asked after it. */
export type ClashQuestion = {
  clash: UploadClash;
  kind: UploadItem["kind"];
  /** The destination is already formatted as a folder path or the Nest’s display name. */
  folder: string;
  others: number;
};

/** A choice for one taken name. */
export type ClashChoice = "merge" | "replace" | "keep-both" | "skip";

/** The answer: a choice, and whether it's for the others too; or Cancel, which stops the upload. */
export type ClashAnswer = { choice: ClashChoice; forOthers: boolean } | "cancel";

/** Merge and Keep both lose nothing; Replace sends the item there to trash. */
const CHOICES: Record<ClashChoice, NameTakenChoice<ClashChoice>> = {
  merge: { id: "merge", label: "Merge", tint: "safe" },
  "keep-both": { id: "keep-both", label: "Keep both", tint: "safe" },
  replace: { id: "replace", label: "Replace", tint: "replace" },
  skip: { id: "skip", label: "Skip" },
};

/**
 * Asks what to do with an uploaded item whose name is taken. Merge is offered only when a folder
 * meets a folder. Cancel has first focus, so a stray Enter replaces nothing. It stops the whole
 * upload before anything is sent, and Escape is Cancel. "Apply to all N when possible" makes the choice for the
 * taken names still waiting too.
 */
export function UploadClashDialog({
  question,
  onAnswer,
}: {
  question: ClashQuestion | null;
  onAnswer(answer: ClashAnswer): void;
}) {
  return (
    <NameTakenDialog open={question !== null} onCancel={() => onAnswer("cancel")}>
      {question ? (
        // A new question starts with the box clear.
        <ClashContent
          key={`${question.clash.name}:${question.others}`}
          question={question}
          onAnswer={onAnswer}
        />
      ) : null}
    </NameTakenDialog>
  );
}

function ClashContent({
  question,
  onAnswer,
}: {
  question: ClashQuestion;
  onAnswer(answer: ClashAnswer): void;
}) {
  const boxId = useId();
  const [forOthers, setForOthers] = useState(false);
  const words = clashWords(question.clash, question.kind, question.folder);
  // Left to right, or row by row on phones.
  const choices: ClashChoice[] = words.merge
    ? ["merge", "keep-both", "replace", "skip"]
    : ["keep-both", "replace", "skip"];
  const box =
    question.others > 0 ? (
      <div className="flex items-center gap-2">
        <Checkbox
          id={boxId}
          checked={forOthers}
          onCheckedChange={(state) => setForOthers(state === true)}
        />
        <Label htmlFor={boxId} className="font-normal">
          {forOthersLabel(question.others)}
        </Label>
      </div>
    ) : null;

  return (
    <NameTakenContent
      title={words.title}
      line={<InlineCodeText message={words.line} />}
      choices={choices.map((choice) => CHOICES[choice])}
      option={box}
      onChoose={(choice) => onAnswer({ choice, forOthers })}
      onCancel={() => onAnswer("cancel")}
    />
  );
}
