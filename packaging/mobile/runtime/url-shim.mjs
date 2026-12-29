export function fileURLToPath(url) {
  const value = String(url && url.href ? url.href : url || 'file:///shixi/server/src/module.mjs');
  return decodeURIComponent(value.replace(/^file:\/\/(?:\/)?[A-Za-z]:?/i, '/').replace(/^file:\/\//i, '/'));
}

export function pathToFileURL(value) {
  return new URL('file://' + String(value));
}

export default { fileURLToPath, pathToFileURL };
