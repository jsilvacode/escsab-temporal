import { Fragment } from "react";
import type { ReactNode } from "react";
import type { ReadingImage } from "@app-types/lesson";

const inline = /(?<image>!)?\[(?<label>[^\[\]\n]*)\]\((?:(?<url>https:\/\/[A-Za-z0-9.-]+(?:[/?#][^\s<>()]*)?)|cms-imagen:(?<imageId>imagen-[1-9]\d*))\)|\*\*(?<bold>[^*\n]+)\*\*|\*(?<italic>[^*\n]+)\*|(?<!\w)_(?<emphasis>[^_\n]+)_(?!\w)|_{4,}/g;

export function InlineReading({ text, referenceText, images }: {
  text: string; referenceText: (text: string) => ReactNode; images?: ReadingImage[];
}) {
  const nodes: ReactNode[] = [];
  let previous = 0;
  for (const match of text.matchAll(inline)) {
    const index = match.index ?? 0;
    if (index > previous) nodes.push(<Fragment key={previous}>{referenceText(text.slice(previous, index))}</Fragment>);
    const { image, label, url, imageId, bold, italic, emphasis } = match.groups ?? {};
    if (image) {
      const src = imageId ? images?.find(item => item.id === imageId)?.asset?.url : url;
      if (src) nodes.push(<img key={index} className="reading-inline-image" src={src} alt={label ?? ""} loading="lazy" referrerPolicy="no-referrer" />);
      else if (label) nodes.push(<Fragment key={index}>{label}</Fragment>);
    } else if (url || imageId) {
      if (!url) {
        nodes.push(<Fragment key={index}>{label}</Fragment>);
        previous = index + match[0].length;
        continue;
      }
      nodes.push(<a key={index} href={url} target="_blank" rel="noopener noreferrer">{label || url}</a>);
    } else if (bold) {
      nodes.push(<strong key={index}>{referenceText(bold)}</strong>);
    } else if (italic || emphasis) {
      nodes.push(<em key={index}>{referenceText(italic || emphasis)}</em>);
    } else {
      nodes.push(<span className="answer-space" key={index} aria-label="Espacio de respuesta" />);
    }
    previous = index + match[0].length;
  }
  if (previous < text.length) nodes.push(<Fragment key={previous}>{referenceText(text.slice(previous))}</Fragment>);
  return <>{nodes}</>;
}

export function ReadingTable({ header, rows, render }: { header: string[]; rows: string[][]; render: (text: string) => ReactNode }) {
  return <div className="reading-table-wrap" role="region" aria-label="Tabla de la lectura" tabIndex={0}>
    <table className="reading-table">
      <thead><tr>{header.map((cell, index) => <th key={index} scope="col">{render(cell)}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{render(cell)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
