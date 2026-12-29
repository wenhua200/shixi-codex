export class HttpError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message, details = undefined) {
  return new HttpError(400, 'bad_request', message, details);
}
export function notFound(message = '未找到') {
  return new HttpError(404, 'not_found', message);
}
export function conflict(message, code = 'conflict', details = undefined) {
  return new HttpError(409, code, message, details);
}
export function payloadTooLarge() {
  return new HttpError(413, 'payload_too_large', '请求体超过大小限制');
}
export function unsupportedMedia() {
  return new HttpError(415, 'unsupported_media_type', '写操作需要 Content-Type: application/json');
}
