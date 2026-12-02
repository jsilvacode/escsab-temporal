import { Fragment, useMemo, useState } from "react";
import { BibleStudyModal } from "@components/bible/BibleStudyModal";
import type { ContentBlock, Lesson, LessonDay } from "@app-types/lesson";
import type { BibleReference } from "@app-types/bible";
import type { Resource } from "@app-types/resource";
import type { ReaderSettings } from "@data/siteConfig";
import { lessonUrl } from "@lib/quarterRoutes";
import { findBibleReferenceMatches } from "@lib/bibleReferenceParser";
import { groupReadingLines } from "@lib/readingMarkdown";
import { InlineReading, ReadingTable } from "./ReadingMarkup";

type Props = {
  lesson: Lesson;
  quarterId: string;
  day: LessonDay;
  previousDay?: LessonDay;
  nextDay?: LessonDay;
  fridayResource?: Resource;
  readerSettings?: ReaderSettings;
};

function findReferences(text: string, knownRefs: BibleReference[], onOpen: (ref: BibleReference) => void): React.ReactNode[] {
  const matches = findBibleReferenceMatches(text, knownRefs);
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

function renderInlineEmphasis(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const emphasis = /(\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = emphasis.exec(text)) !== null) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    const content = match[2] ?? match[3] ?? match[4] ?? "";
    parts.push(
      match[2]
        ? <strong key={`${match.index}-${content}`}>{content}</strong>
        : <em key={`${match.index}-${content}`}>{content}</em>,
    );
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

function renderContentBlock(block: ContentBlock, render: (text: string) => React.ReactNode, onOpen: (ref: BibleReference) => void) {
  const citation = (reference: BibleReference) => <button type="button" className="bible-inline" onClick={() => onOpen(reference)}>
    {reference.display}
  </button>;
  if (block.type === "bible-reference") return <p>{citation(block.reference)}</p>;
  if (block.type === "image") {
    return /^(?:\/images\/|https:\/\/)/.test(block.src) ? <img className="daily-image" src={block.src} alt={block.alt} loading="lazy" referrerPolicy="no-referrer" /> : null;
  }
  if (block.type === "heading") return block.level === 4 ? <h5>{render(block.text)}</h5> : <h4>{render(block.text)}</h4>;
  if (block.type === "quote" || block.type === "callout" && block.variant === "verse") {
    return <blockquote>{render(block.text)}{block.reference && <> {citation(block.reference)}</>}</blockquote>;
  }
  if (block.type === "question" || block.type === "callout" && block.variant === "question") {
    return <p className="reading-prompt"><em>{render(block.text)}</em></p>;
  }
  return <p>{render(block.text)}{block.type === "callout" && block.reference && <> {citation(block.reference)}</>}</p>;
}

export function DailyReading({ lesson, quarterId, day, previousDay, nextDay, fridayResource, readerSettings }: Props) {
  const [activeReference, setActiveReference] = useState<BibleReference | null>(null);
  const references = day.studyReferences ?? [];
  const lines = useMemo(() => day.contentMarkdown?.trim() ? day.contentMarkdown.split("\n").filter(Boolean) : [], [day.contentMarkdown]);
  const groups = useMemo(() => groupReadingLines(lines), [lines]);
  const render = (text: string) => <InlineReading text={text} images={day.readingImages} referenceText={part => findReferences(part, references, setActiveReference)} />;
  const fridayInvitationIndex = useMemo(
    () => day.id !== "viernes" ? -1 : day.fridayReadingAnchor
      ? lines.findIndex(line => line === day.fridayReadingAnchor)
      : lines.findIndex((line) => !line.startsWith("#") && line.trim() !== "---"),
    [day.id, day.fridayReadingAnchor, lines],
  );

  return (
    <>
      <article className="reading-card">
        {day.keyVerse && (
          <div className="verse-block">
            <span aria-hidden="true">☼</span>
            <div>
              <strong>Versículo clave</strong>
              <blockquote>“{day.keyVerse.text}”</blockquote>
              <button type="button" className="bible-inline" onClick={() => setActiveReference(day.keyVerse!.reference)}>{day.keyVerse.reference.display}</button>
            </div>
          </div>
        )}

        <div className="reading-body">
          {!lines.length ? day.contentBlocks?.map((block, index) => (
            <Fragment key={index}>{renderContentBlock(block, render, setActiveReference)}</Fragment>
          )) : groups.map(group => {
            const lineIndex = group.index;
            if (group.kind === "table") return <ReadingTable key={lineIndex} header={group.header} rows={group.rows} render={render} />;
            if (group.kind === "list" && !(fridayResource && lineIndex === fridayInvitationIndex)) {
              const List = group.ordered ? "ol" : "ul";
              return <List key={lineIndex}>{group.rows.map((text, index) => <li key={index}>{render(text)}</li>)}</List>;
            }
            const line = group.kind === "line" ? group.text : lines[lineIndex];
            if (line === "---" || line.trim() === "") return null;
            const heading = /^(#{1,6})\s+(.+)$/.exec(line);
            if (heading) {
              const Heading = heading[1].length >= 4 ? "h5" : "h4";
              return <Heading key={lineIndex}>{render(heading[2])}</Heading>;
            }
            if (line.startsWith("> ")) {
              return (
                <blockquote key={lineIndex}>
                  {render(line.slice(2).trim())}
                </blockquote>
              );
            }

            const promptText = line.startsWith("`") && line.endsWith("`") ? line.slice(1, -1).trim() : line;
            const isPrompt = line.startsWith("`") && line.endsWith("`");

            // Q4 ancla la recomendación final; Q3 conserva su invitación inicial.
            if (lineIndex === fridayInvitationIndex && fridayResource) {
              return (
                <p className={isPrompt ? "reading-prompt" : ""} key={lineIndex}>
                  <button
                    type="button"
                    className="viernes-reading-link"
                    data-article-url={fridayResource.url}
                    data-article-title={fridayResource.title}
                    data-friday-reading-trigger="true"
                    aria-haspopup="dialog"
                  >
                    {isPrompt ? <em>{renderInlineEmphasis(promptText)}</em> : renderInlineEmphasis(promptText)}
                  </button>
                </p>
              );
            }

            if (isPrompt) {
              return (
                <p className="reading-prompt" key={lineIndex}>
                  <em>{render(promptText)}</em>
                </p>
              );
            }
            return <p key={lineIndex}>{render(line)}</p>;
          })}
        </div>

        {references.length > 0 && (
          <div className="reference-row" aria-label="Referencias de estudio">
            {references.map((reference) => (
              <button className="reference-chip" type="button" key={reference.display} onClick={() => setActiveReference(reference)}>
                {reference.display}
              </button>
            ))}
          </div>
        )}

        {day.id === "viernes" && (
          <div className="viernes-complement">
            <div className="section-separator" style={{ margin: "var(--space-4) 0" }}></div>
            {fridayResource ? (
              <button
                type="button"
                className="viernes-complement-link"
                data-article-url={fridayResource.url}
                data-article-title={`Comentario de la semana — Lección ${lesson.number}`}
              >
                <span className="viernes-complement-icon">
                  <img src="/images/covers/article-cover.svg" alt="" width="64" height="80" loading="lazy" />
                </span>
                <div>
                  <strong>Comentario de la semana</strong>
                  <span>Material de estudio complementario</span>
                </div>
                <span className="viernes-complement-arrow">Leer →</span>
              </button>
            ) : (
              <div className="viernes-complement-link viernes-complement-disabled">
                <span className="viernes-complement-icon">
                  <img src="/images/covers/article-cover.svg" alt="" width="64" height="80" loading="lazy" style={{ opacity: 0.35 }} />
                </span>
                <div>
                  <strong>Comentario de la semana</strong>
                  <span>Material de estudio — Próximamente</span>
                </div>
              </div>
            )}
          </div>
        )}

        <nav className="daily-nav" aria-label="Navegación entre días">
          {previousDay ? (
            <a className="ghost-button" href={lessonUrl(quarterId, lesson.id, previousDay.id)}>
              ← {previousDay.dayName}
            </a>
          ) : (
            <span />
          )}
          {nextDay ? (
            <a className="primary-button" href={lessonUrl(quarterId, lesson.id, nextDay.id)}>
              {nextDay.dayName} →
            </a>
          ) : (
            <a className="primary-button" href={lessonUrl(quarterId, lesson.id)}>Volver a la semana</a>
          )}
        </nav>
      </article>

      <BibleStudyModal reference={activeReference} onClose={() => setActiveReference(null)} settings={readerSettings} />
    </>
  );
}
