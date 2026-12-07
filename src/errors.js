/**
 * Application error with an HTTP status and a stable machine-readable code.
 * The message is always safe to show to end users.
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  badRequest: (code, msg, details) => new AppError(400, code, msg, details),
  unauthorized: (msg = 'Please log in to continue.') => new AppError(401, 'UNAUTHORIZED', msg),
  invalidToken: () =>
    new AppError(401, 'INVALID_ASSISTANT_TOKEN', 'This assistant link is invalid or has been revoked. Please ask the organization for a new link.'),
  notFound: (msg = 'Not found.') => new AppError(404, 'NOT_FOUND', msg),
  conflict: (code, msg) => new AppError(409, code, msg),
  tooLarge: (msg) => new AppError(413, 'FILE_TOO_LARGE', msg),
  unprocessable: (code, msg) => new AppError(422, code, msg),
  upstream: (code, msg) => new AppError(502, code, msg),
};

export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  // multer errors
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'PDF exceeds the 10 MB size limit.' } });
  }
  if (err && err.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_COUNT' ? 'Too many files in one upload (maximum 10).' : 'The upload could not be processed. Please upload PDF files using the "files" field.';
    return res.status(400).json({ error: { code: 'UPLOAD_ERROR', message } });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
  }
  console.error('[unhandled]', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again.' } });
}

/** Wrap async express handlers so rejections reach the error handler. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
