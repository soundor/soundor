export function pageUrl(path: string): string {
  return new URL(`${path.replace(/\/$/, '')}/`, 'https://soundor.dev').href;
}
