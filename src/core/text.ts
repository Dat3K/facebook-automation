export function composeFinalText(text: string, link: string): string {
  const body = text.trim();
  const url = link.trim();
  if (!url) return body;
  if (!body) return url;
  if (body.includes(url)) return body;
  return `${body}\n\n${url}`;
}
