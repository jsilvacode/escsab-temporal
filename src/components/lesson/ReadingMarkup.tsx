import { Fragment } from "react";
import type { ReactNode } from "react";

const inline = /(\[([^\[\]\n]+)\]\((https:\/\/[A-Za-z0-9.-]+(?:[/?#][^\s<>()]*)?)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|(?<!\w)_([^_\n]+)_(?!\w)|_{4,})/g;

export function InlineReading({ text, referenceText }: { text: string; referenceText: (text: string) => ReactNode }) {
  const nodes: ReactNode[] = [];
  let previous = 0;
  for (const match of text.matchAll(inline)) {
    const index = match.index ?? 0;
    if (index > previous) nodes.push(<Fragment key={previous}>{referenceText(text.slice(previous, index))}</Fragment>);
    if (match[2]) {
      nodes.push(<a key={index} href={match[3]} target="_blank" rel="noopener noreferrer">{match[2]}</a>);
    } else if (match[4]) {
      nodes.push(<strong key={index}>{referenceText(match[4])}</strong>);
    } else if (match[5] || match[6]) {
      nodes.push(<em key={index}>{referenceText(match[5] || match[6])}</em>);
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
