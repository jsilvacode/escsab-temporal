import { useState } from "react";
import { BibleStudyModal } from "@components/bible/BibleStudyModal";
import type { BibleReference } from "@app-types/bible";
import { findBibleReferenceMatches } from "@lib/bibleReferenceParser";

type Props = {
  text: string;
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

function renderInline(text: string, onOpen: (ref: BibleReference) => void): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const emphasis = /(\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = emphasis.exec(text)) !== null) {
    if (match.index > cursor) parts.push(...findReferences(text.slice(cursor, match.index), onOpen));
    const content = match[2] ?? match[3] ?? match[4] ?? "";
    parts.push(match[2]
      ? <strong key={`${match.index}-${content}`}>{findReferences(content, onOpen)}</strong>
      : <em key={`${match.index}-${content}`}>{findReferences(content, onOpen)}</em>);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(...findReferences(text.slice(cursor), onOpen));
  return parts;
}

export function ManuscriptReader({ text }: Props) {
  const [activeReference, setActiveReference] = useState<BibleReference | null>(null);
  const heading = /^(#{1,4})\s+(.+)$/.exec(text);
  const quote = /^>\s?(.*)$/.exec(text);
  const content = heading?.[2] ?? quote?.[1] ?? text;
  const children = renderInline(content, setActiveReference);
  return (
    <>
      {heading ? (
        heading[1].length <= 2 ? <h3>{children}</h3> : <h4>{children}</h4>
      ) : quote ? <blockquote>{children}</blockquote> : <p>{children}</p>}
      <BibleStudyModal reference={activeReference} onClose={() => setActiveReference(null)} />
    </>
  );
}
