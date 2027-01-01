import { AttachButton, BoxFiles, ChatView, MessageBox, type BoxFile } from "@nido/chats/screens";
import type { TimelineItem } from "@nido/chats/contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";
import samplePdf from "@/demo/raw/sample.pdf?url";
import threePagesPdf from "@/demo/raw/three-pages.pdf?url";
import lockedPdf from "../../../.storybook/locked.pdf?url";
import { pdfFirstPage } from "./pdf-first-page";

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
          "Attachments appear in a row of squares above the text, from left to right. Pictures show a preview. PDFs show the top of the first page with “PDF” in the corner. Files without a preview show a file icon and the file type. Hover over a square, focus it, or press and hold it to see the file name, type, and size. If a file can't be attached, the tooltip explains why. On a phone, tap the red square to see the reason. Click the X to remove the file.",
      },
    },
  },
  args: {
    files: [sketch, report, sales],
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

/** If a file can't be attached, its square has a red border and icon. Its tooltip shows why. */
export const NotAttached: Story = {
  args: {
    files: [sketch, { ...report, failure: "too-large" }],
    text: "Compare these two",
  },
  play: async ({ canvasElement }) => {
    const square = within(canvasElement).getByRole("group", { name: /^report\.pdf/ });
    await userEvent.hover(square);
    const tooltip = await screen.findByRole("tooltip");
    await expect(tooltip.textContent).toBe("report.pdf is larger than 20 MB.");
    await userEvent.unhover(square);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    square.focus();
    await waitFor(() => expect(screen.getByRole("tooltip")).toBeVisible());
  },
};

/** On a phone, tap the red square to see why the file couldn't be attached. Tap elsewhere to close the tooltip or tap the X to remove the file. */
export const TapAFailedFile: Story = {
  args: { files: [sketch, { ...sales, failure: "upload-failed" }] },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const tap = async (element: Element) => {
      fireEvent.pointerDown(element, { pointerType: "touch" });
      fireEvent.pointerUp(element, { pointerType: "touch" });
      if (await fireEvent.touchEnd(element)) fireEvent.click(element, { detail: 1 });
    };
    await tap(canvas.getByRole("group", { name: /^sales\.csv/ }));
    await expect((await screen.findByRole("tooltip")).textContent).toBe(
      "sales.csv failed to upload.",
    );
    await tap(document.body);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    await tap(canvas.getByRole("button", { name: "Remove sales.csv" }));
    await expect(args.onRemove).toHaveBeenCalledWith("sales.csv");
  },
};

const ten = Array.from({ length: 10 }, (_, place) => ({
  ...[sketch, report, sales][place % 3]!,
  key: `file-${place}`,
}));

/** The row scrolls sideways inside the box. */
export const MoreThanFit: Story = {
  args: { files: ten },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("list", { name: "Attached files" });
    await waitFor(() => expect(row.scrollWidth).toBeGreaterThan(row.clientWidth));
    await expect(canvasElement.scrollWidth).toBe(canvasElement.clientWidth);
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
  pdfPicture: async (): Promise<string | null> => null,
  openFile,
};

/** Files appear above the text in a sent message. Click one to open it. */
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

/** A message with only files has no text bubble. If a picture fails to load, its icon and file name appear instead. */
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
    await expect(await within(canvasElement).findByText("gone.png")).toBeVisible();
  },
};

const pdfs: Record<string, string> = {
  "files/sample.pdf": samplePdf,
  "files/three-pages.pdf": threePagesPdf,
  "files/locked.pdf": lockedPdf,
  "files/broken.pdf": "data:application/pdf,broken",
};
const sentPdfs = sent({
  text: "Compare these",
  files: Object.keys(pdfs).map((path) => ({
    name: path.slice("files/".length),
    kind: "pdf",
    size: 48_200,
    path,
  })),
});

const firstPage = async (url: string, signal: AbortSignal) =>
  (await pdfFirstPage(url, signal))?.url ?? null;

/**
 * The one-page and three-page PDFs show their first page.
 * The password-protected and damaged PDFs show the file icon and name.
 */
export const PdfPages: Story = {
  render: () => (
    <ChatView
      items={sentPdfs}
      agentName={() => "Claude Agent"}
      fileActions={{
        ...fileActions,
        pdfPicture: (path, signal) => firstPage(new URL(pdfs[path]!, location.href).href, signal),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const squares = within(canvasElement).getAllByRole("button", { name: /\.pdf, PDF/ });
    await waitFor(() => expect(canvasElement.querySelector('[data-slot="skeleton"]')).toBeNull(), {
      timeout: 15_000,
    });
    await expect(squares.map((square) => square.querySelector("img") !== null)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    await expect(squares.map((square) => square.textContent)).toEqual([
      "PDF",
      "PDF",
      "locked.pdfPDF",
      "broken.pdfPDF",
    ]);
  },
};

const asked = fn();
const givenUp = fn();

/** The chat scrolls independently of the window. The message starts far below the visible area. */
function ScrolledChat() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(false)}>
        Close
      </button>
      <div data-testid="chat" className="h-40 overflow-y-auto">
        <div className="h-[1200px]" />
        {open ? (
          <ChatView
            items={sentPdfs}
            agentName={() => "Claude Agent"}
            fileActions={{
              ...fileActions,
              pdfPicture: (path, signal) => {
                asked(path);
                signal.addEventListener("abort", () => givenUp(path));
                return new Promise(() => {});
              },
            }}
          />
        ) : null}
      </div>
    </>
  );
}

/**
 * The chat requests the first page before the PDF square scrolls into view.
 * Closing the message cancels the request.
 */
export const PdfNearTheScreen: Story = {
  render: () => <ScrolledChat />,
  play: async ({ canvasElement }) => {
    asked.mockClear();
    givenUp.mockClear();
    const canvas = within(canvasElement);
    const chat = canvas.getByTestId("chat");
    const square = canvas.getAllByRole("button", { name: /\.pdf, PDF/ })[0]!;
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect(asked).not.toHaveBeenCalled();
    chat.scrollTop = 800;
    await waitFor(() => expect(asked).toHaveBeenCalledWith("files/sample.pdf"));
    // The square is still below the chat's visible area.
    await expect(square.getBoundingClientRect().top).toBeGreaterThan(
      chat.getBoundingClientRect().bottom,
    );
    await expect(givenUp).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(givenUp).toHaveBeenCalledWith("files/sample.pdf"));
  },
};

/** A gray placeholder fills the square until the PDF preview is ready. */
export const PdfBeingDrawn: Story = {
  args: { files: [sketch, { ...report, drawing: true }] },
};

/** The border makes it easy to spot a cropped edge. */
const framed = (width: number, height: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path fill="#9ec3e6" d="M0 0h${width}v${height}H0z"/><path fill="none" stroke="#3e6647" stroke-width="${Math.min(width, height) / 12}" d="M0 0h${width}v${height}H0z"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#f7e08a"/></svg>`,
  )}`;

type Sent = { name: string; width?: number; height?: number };

/** Omit the dimensions to simulate a message sent before Chats stored picture sizes. */
function SentPictures({ files }: { files: Sent[] }) {
  const urls = new Map(
    files.map(({ name, width = 300, height = 200 }) => [`files/${name}`, framed(width, height)]),
  );
  return (
    <ChatView
      items={sent({
        text: "Compare these",
        files: files.map(({ name, width, height }) => ({
          name,
          kind: name.endsWith(".png") ? "png" : name.endsWith(".pdf") ? "pdf" : "file",
          size: 48_200,
          path: `files/${name}`,
          ...(width && height && { dimensions: { width, height } }),
        })),
      })}
      agentName={() => "Claude Agent"}
      fileActions={{
        ...fileActions,
        fileUrl: (path) => urls.get(path)!,
        pdfPicture: async (path) => urls.get(path)!,
      }}
    />
  );
}

const tiles = (canvasElement: HTMLElement) =>
  within(canvasElement)
    .getAllByRole("button")
    .map((tile) => tile.getBoundingClientRect());
/** The number of files in each row. */
const rows = (boxes: DOMRect[]) => {
  const tops = boxes.map(({ top }) => Math.round(top));
  return [...new Set(tops)].map((top) => tops.filter((each) => each === top).length);
};

const tall = { name: "tall.png", width: 900, height: 1600 };
const wide = { name: "wide.png", width: 1600, height: 900 };

/** A single tall picture keeps its proportions at the maximum height of 280px. */
export const OneTallPicture: Story = {
  render: () => <SentPictures files={[tall]} />,
  play: async ({ canvasElement }) => {
    const [box] = tiles(canvasElement);
    await expect(box!.height).toBeCloseTo(280, 0);
    await expect(box!.width).toBeCloseTo(157.5, 0);
  },
};

/** A wide picture scales down to fit the phone screen without scrolling sideways. */
export const OneWidePictureOnAPhone: Story = {
  globals: { viewport: { value: "phone" } },
  render: () => <SentPictures files={[wide]} />,
  play: async ({ canvasElement }) => {
    const [box] = tiles(canvasElement);
    await expect(box!.height).toBeLessThan(280);
    await expect(box!.width / box!.height).toBeCloseTo(16 / 9, 1);
    await expect(canvasElement.scrollWidth).toBe(canvasElement.clientWidth);
  },
};

/** Sent alone, this picture keeps its original size of 160×100px. */
export const OneSmallPicture: Story = {
  render: () => <SentPictures files={[{ name: "small.png", width: 160, height: 100 }]} />,
  play: async ({ canvasElement }) => {
    const [box] = tiles(canvasElement);
    await expect(box!.width).toBeCloseTo(160, 0);
    await expect(box!.height).toBeCloseTo(100, 0);
  },
};

/** All three documents fit in one row on a phone. Each 72px square shows the file type. */
export const OnlyDocuments: Story = {
  globals: { viewport: { value: "phone" } },
  render: () => (
    <SentPictures files={[{ name: "sales.csv" }, { name: "budget.xlsx" }, { name: "plan.docx" }]} />
  ),
  play: async ({ canvasElement }) => {
    const boxes = tiles(canvasElement);
    await expect(rows(boxes)).toEqual([3]);
    for (const { width, height } of boxes) await expect([width, height]).toEqual([72, 72]);
    const squares = within(canvasElement).getAllByRole("button");
    await expect(squares.map((square) => square.textContent)).toEqual(["CSV", "XLSX", "DOCX"]);
  },
};

/** The document matches the picture’s height and shows an icon and the filename. */
export const DocumentNextToAPicture: Story = {
  render: () => <SentPictures files={[wide, { name: "sales.csv" }]} />,
  play: async ({ canvasElement }) => {
    const [picture, document] = tiles(canvasElement);
    await expect(document!.height).toBeCloseTo(picture!.height, 0);
    await expect(document!.height).toBeGreaterThan(100);
    await expect(within(canvasElement).getByText("sales.csv")).toBeVisible();
  },
};

const mixed = [
  tall,
  wide,
  { name: "square.png", width: 1000, height: 1000 },
  { name: "report.pdf", width: 595, height: 842 },
  { name: "sales.csv" },
];

/** All five files fit in one row at the same height, in the order they were added. */
export const SeveralFiles: Story = {
  render: () => <SentPictures files={mixed} />,
  play: async ({ canvasElement }) => {
    const boxes = tiles(canvasElement);
    await expect(rows(boxes)).toEqual([5]);
    for (const { height } of boxes) await expect(height).toBeCloseTo(boxes[0]!.height, 0);
    await expect(boxes[0]!.height).toBeGreaterThanOrEqual(109);
    await expect(boxes[1]!.width / boxes[1]!.height).toBeCloseTo(16 / 9, 1);
  },
};

/** Both rows line up with the right edge of the message. */
export const SeveralFilesOnAPhone: Story = {
  globals: { viewport: { value: "phone" } },
  render: () => <SentPictures files={mixed} />,
  play: async ({ canvasElement }) => {
    const boxes = tiles(canvasElement);
    await expect(rows(boxes)).toEqual([2, 3]);
    for (const { height } of boxes) {
      await expect(height).toBeGreaterThanOrEqual(104);
      await expect(height).toBeLessThanOrEqual(141);
    }
    await expect(boxes[1]!.right).toBeCloseTo(boxes[4]!.right, 0);
  },
};

/** The whole receipt fits in a 1:3 frame and the whole panorama fits in a 3:1 frame. */
export const VeryLongPictures: Story = {
  render: () => (
    <SentPictures
      files={[
        { name: "receipt.png", width: 300, height: 3000 },
        { name: "panorama.png", width: 4000, height: 500 },
      ]}
    />
  ),
  play: async ({ canvasElement }) => {
    const [receipt, panorama] = tiles(canvasElement);
    await expect(receipt!.height / receipt!.width).toBeCloseTo(3, 1);
    await expect(panorama!.width / panorama!.height).toBeCloseTo(3, 1);
  },
};

/** Pictures without stored dimensions fit inside squares without cropping. */
export const WithoutStoredSizes: Story = {
  render: () => <SentPictures files={[{ name: "a.png" }, { name: "b.png" }]} />,
  play: async ({ canvasElement }) => {
    for (const { width, height } of tiles(canvasElement)) {
      await expect(width).toBeCloseTo(height, 0);
    }
  },
};
