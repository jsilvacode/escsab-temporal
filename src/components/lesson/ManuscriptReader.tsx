import type { ReadingImage } from "@app-types/lesson";
import { useState } from "react";
import { BibleStudyModal } from "@components/bible/BibleStudyModal";
import type { BibleReference } from "@app-types/bible";
import type { ReaderSettings } from "@data/siteConfig";
import { findBibleReferenceMatches } from "@lib/bibleReferenceParser";
import { groupReadingLines } from "@lib/readingMarkdown";
import { InlineReading, ReadingTable } from "./ReadingMarkup";

type Props = {
  text: string;
  images?: ReadingImage[];
  readerSettings?: ReaderSettings;
};

function findReferences(text: string, onOpen: (ref: BibleReference) => void): React.ReactNode[] {
  const matches = findBibleReferenceMatches(text);
  if (matches.length === 0) return [text];

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const { index, length, reference } of matches) {
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(
      <span
        className="bible-inline"
        key={`${reference.display}-${index}`}
        role="button"
        tabIndex={0}
        aria-label={`Abrir ${reference.display}`}
        onClick={() => onOpen(reference)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpen(reference);
          }
        }}
      >
        {text.slice(index, index + length)}
      </span>,
    );
    cursor = index + length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

export function ManuscriptReader({ text, images, readerSettings }: Props) {
  const [activeReference, setActiveReference] = useState<BibleReference | null>(null);
  const render = (value: string) => <InlineReading text={value} images={images} referenceText={part => findReferences(part, setActiveReference)} />;
  return (
    <>
      {groupReadingLines(text.split("\n")).map(group => {
        if (group.kind === "table") return <ReadingTable key={group.index} header={group.header} rows={group.rows} render={render} />;
        if (group.kind === "list") {
          const List = group.ordered ? "ol" : "ul";
          return <List key={group.index}>{group.rows.map((item, index) => <li key={index}>{render(item)}</li>)}</List>;
        }
        const heading = /^(#{1,4})\s+(.+)$/.exec(group.text);
        if (heading) {
          const Heading = heading[1].length <= 2 ? "h3" : "h4";
          return <Heading key={group.index}>{render(heading[2])}</Heading>;
        }
        if (group.text.startsWith("> ")) return <blockquote key={group.index}>{render(group.text.slice(2))}</blockquote>;
        return group.text.trim() && <p key={group.index}>{render(group.text)}</p>;
      })}
      <BibleStudyModal reference={activeReference} onClose={() => setActiveReference(null)} settings={readerSettings} />
    </>
  );
}
