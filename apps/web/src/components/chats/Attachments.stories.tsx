import { AttachButton, BoxFiles, ChatView, MessageBox, type BoxFile } from "@nido/chats/screens";
import type { TimelineItem } from "@nido/chats/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";

const picture = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64"><path fill="#9ec3e6" d="M0 0h96v64H0z"/><circle cx="72" cy="16" r="8" fill="#f7e08a"/><path fill="#5d8f63" d="m0 48 28-22 22 18 20-14 26 20v14H0z"/><path fill="#3e6647" d="m0 56 32-12 24 10 40-8v18H0z"/></svg>',
)}`;

const file = (name: string, change: Partial<BoxFile> = {}): BoxFile => ({
  key: name,
  name,
  kind: "file",
  size: 48_200,
  progress: null,
  failure: null,
  ...change,
});
const sketch = file("sketch.png", { kind: "png", picture });
const report = file("report.pdf", { kind: "pdf", size: 3_355_443 });
const sales = file("sales.csv");

const attached = fn();

/** Use the X to remove a file from the message box. */
function BoxWithFiles({
  files: start,
  onRemove,
  text = "",
  canSend = true,
  ...rest
}: ComponentProps<typeof BoxFiles> & { text?: string; canSend?: boolean }) {
  const [files, setFiles] = useState(start);
  const remove = (key: string) => {
    onRemove(key);
    setFiles((before) => before.filter((each) => each.key !== key));
  };
  return (
    <div className="mx-auto w-full max-w-[768px] px-5 py-14 max-sm:px-4">
      <MessageBox
        text={text}
        onTextChange={() => {}}
        placeholder="Message Claude Agent"
        working={false}
        canSend={canSend}
        hasFiles={files.length > 0}
        leading={<AttachButton onFiles={attached} />}
        above={<BoxFiles {...rest} files={files} onRemove={remove} />}
        onSend={async () => {}}
        onStop={() => {}}
      />
    </div>
  );
}

const meta = {
  title: "Chats/Attachments",
  tags: ["autodocs"],
  component: BoxWithFiles,
  parameters: {
    docs: {
      description: {
        component:
          "Attachments appear in a row of squares above the text, from left to right. Each square shows a picture preview or a file icon and type. Hover over a square, focus it, or press and hold it to see the file name, type, and size. Click the X to remove the file.",
      },
    },
  },
  args: {
    files: [sketch, report, sales],
    tooMany: false,
    mostFiles: 10,
    mostBytes: 20 * 1_048_576,
    onRemove: fn(),
  },
} satisfies Meta<typeof BoxWithFiles>;

export default meta;
type Story = StoryObj<typeof meta>;

/** You can send files without text. */
export const FilesAndNoText: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Send" })).toBeEnabled();
    const square = canvas.getByRole("group", { name: "report.pdf, PDF, 3.2 MB" });
    await expect(square.offsetWidth).toBe(72);
    const remove = canvas.getByRole("button", { name: "Remove report.pdf" });
    await expect(remove.offsetWidth).toBe(40);
    await userEvent.click(remove);
    await expect(args.onRemove).toHaveBeenCalledWith("report.pdf");
    await expect(canvas.queryByRole("group", { name: /^report\.pdf/ })).toBeNull();
    // Keyboard focus moves on to the next file.
    await expect(canvas.getByRole("button", { name: "Remove sales.csv" })).toHaveFocus();
  },
};

/** The label shows the file extension in uppercase or "File" if there's no extension. */
export const TypeLabels: Story = {
  args: {
    files: [
      file("notes.tar.gz"),
      file("LICENSE"),
      file(".env"),
      file("scan.heic"),
      file("book.numbers-template"),
    ],
  },
  play: async ({ canvasElement }) => {
    const labels = within(canvasElement)
      .getAllByRole("group")
      .map((square) => square.textContent);
    await expect(labels).toEqual(["GZ", "File", "File", "HEIC", "NUMBERS-TEMPLATE"]);
  },
};

/** The bar shows upload progress. Send stays disabled until the upload finishes. */
export const Uploading: Story = {
  args: {
    files: [sketch, { ...report, progress: 0.6 }],
    text: "Compare these two",
    canSend: false,
  },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole("progressbar", { name: "Uploading report.pdf" });
    await expect(bar).toHaveAttribute("aria-valuenow", "60");
  },
};

/** Hovering over the X also opens the file's tooltip. */
export const HoverTheCorner: Story = {
  play: async ({ canvasElement }) => {
    const remove = within(canvasElement).getByRole("button", { name: "Remove report.pdf" });
    await userEvent.hover(remove);
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("report.pdfPDF, 3.2 MB");
  },
};

/** If a file can't be attached, its square has a red border and an error appears below the row. */
export const NotAttached: Story = {
  args: {
    files: [sketch, { ...report, failure: "too-large" }],
    text: "Compare these two",
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert").textContent).toBe(
      "report.pdf is larger than 20 MB.",
    );
  },
};

const ten = Array.from({ length: 10 }, (_, place) => ({
  ...[sketch, report, sales][place % 3]!,
  key: `file-${place}`,
}));

/** The row scrolls sideways inside the box. The box rejects the eleventh file. */
export const MoreThanFit: Story = {
  args: { files: ten, tooMany: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("list", { name: "Attached files" });
    await waitFor(() => expect(row.scrollWidth).toBeGreaterThan(row.clientWidth));
    await expect(canvasElement.scrollWidth).toBe(canvasElement.clientWidth);
    await expect(canvas.getByRole("alert").textContent).toBe("Only 10 files fit in one message.");
  },
};

/** Press and hold a square on a phone to see which file it is. */
export const PressAndHold: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement, args }) => {
    const square = within(canvasElement).getByRole("group", { name: /^report\.pdf/ });
    fireEvent.pointerDown(square, { pointerType: "touch" });
    const tooltip = await screen.findByRole("tooltip");
    fireEvent.pointerUp(square, { pointerType: "touch" });
    await expect(tooltip).toHaveTextContent("report.pdfPDF, 3.2 MB");
    await expect(args.onRemove).not.toHaveBeenCalled();
  },
};

const sent = (change: Partial<Extract<TimelineItem, { kind: "message" }>>): TimelineItem[] => [
  {
    id: "T:0",
    turnId: "T",
    kind: "message",
    text: "",
    sentAt: "2026-12-28T09:00:00.000Z",
    ...change,
  },
];
const inNest = ({ name, kind, size }: BoxFile) => ({ name, kind, size, path: `files/${name}` });
const openFile = fn();
const fileActions = {
  fileUrl: (path: string) => (path === "files/sketch.png" ? picture : "data:,"),
  openFile,
};

/** The same squares appear above the text in a sent message. Click a square to open the file. */
export const InTheChat: Story = {
  render: () => (
    <ChatView
      items={[
        ...sent({ text: "Compare these", files: [sketch, report, sales].map(inNest) }),
        { id: "T:1", turnId: "T", kind: "reply-text", text: "The report has one more step." },
      ]}
      agentName={() => "Claude Agent"}
      fileActions={fileActions}
    />
  ),
  play: async ({ canvasElement }) => {
    openFile.mockClear();
    const canvas = within(canvasElement);
    const squares = canvas.getAllByRole("button");
    await expect(squares.map((square) => square.getAttribute("aria-label"))).toEqual([
      "sketch.png, PNG, 47.1 KB",
      "report.pdf, PDF, 3.2 MB",
      "sales.csv, CSV, 47.1 KB",
    ]);
    const text = canvas.getByText("Compare these");
    await expect(squares[0]!.getBoundingClientRect().bottom).toBeLessThan(
      text.getBoundingClientRect().top,
    );
    await userEvent.click(squares[1]!);
    await expect(openFile).toHaveBeenCalledWith("files/report.pdf", expect.anything());
  },
};

/** Messages without text have no empty bubble below the squares. If a picture can't load, its square shows the file type. */
export const InTheChatWithoutText: Story = {
  render: () => (
    <ChatView
      items={sent({
        files: [
          inNest(sketch),
          { name: "gone.png", kind: "png", size: 900, path: "files/gone.png" },
        ],
      })}
      agentName={() => "Claude Agent"}
      fileActions={fileActions}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("[data-message-text]")).toBeNull();
    await expect(await within(canvasElement).findByText("PNG")).toBeVisible();
  },
};
