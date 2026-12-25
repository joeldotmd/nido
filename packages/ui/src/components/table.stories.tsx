import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

function TableExample() {
  return (
    <Table>
      <TableCaption>Representative primitive table.</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Date modified</TableHead>
          <TableHead>Type</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Roadmap</TableCell>
          <TableCell>Today, 10:07 AM</TableCell>
          <TableCell>Nido Page</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>report.pdf</TableCell>
          <TableCell>Oct 3, 2026</TableCell>
          <TableCell>PDF</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

const meta = {
  title: "UI/Table",
  tags: ["autodocs"],
  component: TableExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Reusable semantic Table, Header, Body, Row, Cell and Caption. Use for real rows and column headings. Nido ContentsTable provides the filesystem-specific composition.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="w-[720px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TableExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  render: () => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Date modified</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell colSpan={2} className="text-muted-foreground text-center">
            No matching items
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  ),
};
