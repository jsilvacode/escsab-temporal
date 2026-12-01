export function readingImageIds(markdown = "") {
  return new Set(Array.from(markdown.matchAll(/!\[[^\[\]\n]*\]\(cms-imagen:(imagen-[1-9]\d*)\)/g), match => match[1]));
}
