import { modernFileIconsAssetBase } from "@/components/nido/modern-file-icons-filesystem-icon-provider";
import { NidoLogo } from "@/components/nido/NidoLogo";
// The Web app's own version, which `bun run version:check` keeps equal to every other app's.
import { version } from "../../../package.json";

// Vite copies these notices into the build (see vite.config.ts).
const licenses = `${import.meta.env.BASE_URL}licenses/`;

type Credit = {
  name: string;
  credit: string;
  notices: { label: string; href: string }[];
};

const iconCredits: Credit[] = [
  {
    name: "Solar icons",
    credit:
      "Solar Icons Set by 480 Design, licensed under CC BY 4.0. React package © Hakim Saoudi, MIT License.",
    notices: [
      { label: "CC BY 4.0 notice", href: `${licenses}solar-icons/LICENSE-THIRD-PARTY` },
      { label: "MIT License", href: `${licenses}solar-icons/LICENSE` },
    ],
  },
  {
    name: "Lucide icons",
    credit:
      "© Lucide Icons and Contributors, ISC License; icons from Feather under the MIT License.",
    notices: [{ label: "License", href: `${licenses}lucide/LICENSE` }],
  },
  {
    name: "Hugeicons free icons",
    credit: "© Hugeicons, MIT License.",
    notices: [
      { label: "Icons license", href: `${licenses}hugeicons/core-free-icons/LICENSE.md` },
      { label: "React package license", href: `${licenses}hugeicons/react/LICENSE.md` },
    ],
  },
  {
    name: "Modern File Icons",
    credit: "© The Modern File Icons authors, MIT License, with artwork credited in its notices.",
    notices: [
      { label: "License", href: `${modernFileIconsAssetBase}LICENSE` },
      { label: "Notices", href: `${modernFileIconsAssetBase}NOTICE.md` },
      { label: "Third-party notices", href: `${modernFileIconsAssetBase}THIRD-PARTY-NOTICES.md` },
    ],
  },
];

// The agents' logos are their owners' trademarks, shipped with no license of their own (see
// src/assets/agent-logos/NOTICE.md), so they carry no notice links.
const agentLogoCredits: Credit[] = [
  {
    name: "Claude",
    credit:
      "The Claude logo is a trademark of Anthropic, PBC, used only to identify Claude Agent. It isn't covered by Nido's AGPL license, and Nido isn't affiliated with or endorsed by Anthropic.",
    notices: [],
  },
];

const pdfjsLicenses = `${licenses}pdfjs/`;

const pdfReaderCredits: Credit[] = [
  {
    name: "PDF.js",
    credit: "© Mozilla Foundation and contributors, Apache License 2.0.",
    notices: [{ label: "License", href: `${pdfjsLicenses}LICENSE` }],
  },
  {
    name: "PDF.js image decoders",
    credit:
      "OpenJPEG © Université catholique de Louvain and others, BSD 2-Clause License. JBIG2 decoder © The PDFium Authors, BSD 3-Clause License. qcms © Mozilla Corporation and Marti Maria, MIT License.",
    notices: [
      { label: "OpenJPEG license", href: `${pdfjsLicenses}wasm/LICENSE_OPENJPEG` },
      { label: "JBIG2 license", href: `${pdfjsLicenses}wasm/LICENSE_JBIG2` },
      { label: "qcms license", href: `${pdfjsLicenses}wasm/LICENSE_QCMS` },
      // PDF.js's builds of the three decoders each carry a license of their own.
      { label: "PDF.js OpenJPEG license", href: `${pdfjsLicenses}wasm/LICENSE_PDFJS_OPENJPEG` },
      { label: "PDF.js JBIG2 license", href: `${pdfjsLicenses}wasm/LICENSE_PDFJS_JBIG2` },
      { label: "PDF.js qcms license", href: `${pdfjsLicenses}wasm/LICENSE_PDFJS_QCMS` },
    ],
  },
  {
    name: "Adobe CMaps",
    credit: "© Adobe Systems Incorporated, BSD 3-Clause License.",
    notices: [{ label: "License", href: `${pdfjsLicenses}cmaps/LICENSE` }],
  },
  {
    name: "Standard fonts",
    credit:
      "Foxit fonts © The PDFium Authors, BSD 3-Clause License. Liberation fonts © Red Hat, GNU GPL v2 with the font exception.",
    notices: [
      { label: "Foxit license", href: `${pdfjsLicenses}standard_fonts/LICENSE_FOXIT` },
      { label: "Liberation license", href: `${pdfjsLicenses}standard_fonts/LICENSE_LIBERATION` },
    ],
  },
];

const mediaCredits: Credit[] = [
  {
    name: "Video.js",
    credit: "© 2025-present Video.js contributors, Apache License 2.0.",
    notices: [{ label: "License", href: `${licenses}videojs/LICENSE` }],
  },
  {
    name: "React Compiler runtime",
    credit: "© Meta Platforms, Inc. and affiliates, MIT License.",
    notices: [{ label: "License", href: `${licenses}react-compiler-runtime/LICENSE` }],
  },
];

/** The top of the About page: the Nido lockup, its version, and what Nido is. */
export function AboutIntro() {
  return (
    <header className="space-y-1">
      {/* The artwork holds the brand's clear space around the lockup. */}
      <NidoLogo variant="horizontal" size={56} />
      <p className="nido-settings-description">Version {version}</p>
      <p className="nido-settings-row-title pt-3">Your private context layer and workspace.</p>
      <p className="nido-settings-description">
        Own your context once and use it everywhere, with any AI assistant, agent, or app you trust.
      </p>
    </header>
  );
}

/** A visible credit and the shipped license notices for each of `credits`. */
function CreditList({ credits, labelledBy }: { credits: Credit[]; labelledBy: string }) {
  return (
    <ul aria-labelledby={labelledBy} className="space-y-4 pt-2">
      {credits.map((item) => (
        <li key={item.name}>
          <p className="nido-settings-row-title">{item.name}</p>
          <p className="nido-settings-description mt-1">{item.credit}</p>
          {item.notices.length === 0 ? null : (
            <p className="nido-settings-meta mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {item.notices.map((notice) => (
                <a
                  key={notice.href}
                  href={notice.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link underline-offset-4 hover:underline"
                >
                  {notice.label}
                </a>
              ))}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** About → Credits → Icons: each icon library. */
export function IconCredits({ labelledBy }: { labelledBy: string }) {
  return <CreditList credits={iconCredits} labelledBy={labelledBy} />;
}

/** About → Credits → Agent logos: each agent logo Chats shows, and whose trademark it is. */
export function AgentLogoCredits({ labelledBy }: { labelledBy: string }) {
  return <CreditList credits={agentLogoCredits} labelledBy={labelledBy} />;
}

/** About → Credits → PDF reader: pdf.js and the decoders, maps and fonts it ships with. */
export function PdfReaderCredits({ labelledBy }: { labelledBy: string }) {
  return <CreditList credits={pdfReaderCredits} labelledBy={labelledBy} />;
}

/** About → Credits → Video and audio: the libraries that play video and audio. */
export function MediaCredits({ labelledBy }: { labelledBy: string }) {
  return <CreditList credits={mediaCredits} labelledBy={labelledBy} />;
}
