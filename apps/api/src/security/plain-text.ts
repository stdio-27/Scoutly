export function cleanPlainText(value: string) {
  return Array.from(value, (character) => {
    const cp = character.codePointAt(0)!;
    return (cp < 32 && cp !== 9 && cp !== 10 && cp !== 13) ||
      (cp >= 127 && cp <= 159)
      ? ""
      : character;
  }).join("");
}
